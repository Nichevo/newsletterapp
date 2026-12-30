import {
  DEFAULT_PROMPT,
  HELPER_VERSION,
  type AiOutput,
  type AiStatsRow,
  type AiStatusView,
  type HelperConfig,
  type HelperHeartbeat,
  type HelperJob,
  type HelperLoad,
  type HelperResult,
  type SummaryKind,
  type ModelInfo,
  type ModelMode,
  type ModelRating,
  type ModelRef,
  type PromptInfo,
  type PromptScope,
  type TrialJob,
  type TrialResultInput,
  type TrialView,
} from '@newsletterapp/shared';
import type { Hono } from 'hono';
import { suggestHeartbeat } from './suggest';
import type { AppVariables, Env } from './env';
import { newId, now } from './ids';
import { embedHeartbeat } from './embed';
import { keyHeartbeat, queueAfterSummary } from './keysentences';
import { storyHeartbeat } from './stories';
import { reviewHeartbeat } from './reviews';
import { catchUpHeartbeat } from './catchup';
import { followHeartbeat } from './follow';
import { fetchJobsWaiting } from './feeds';
import { ASK_POLL_IDLE_SECONDS, ASK_POLL_SECONDS, asksWaiting, OWNER_ACTIVE_MS } from './highlights';
import { countSearches, searchAllowance, summarySearches } from './websearch';
import { loadSettings } from './settings';
import { recordHolds } from './pcholds';
import { logHelperEvents } from './problems';
import { jobsThatFit, limitState } from './usage';
import { adverdictStatements, withAdvertRules } from './adverts';
import { cleanLook, newsHeartbeat } from './news';
import { biasHeartbeat, biasStatements, cleanBias, loadBiasSettings, BIAS_RULES } from './bias';
import { cleanNewsKind, labelStatements, newsRules, type LabelItem } from './expiry';
import { ownTagLabels, withMyTagRules, withMyTags } from './my-tags';

// The AI job queue. The PC helper checks in, claims a few items, summarises
// them with a local model and posts the results back. Everything here is
// plain D1 so it fits the free plan; the helper does the heavy lifting.

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const LEASE_MS = 10 * 60_000; // a claimed item goes back in the queue after this
const MAX_ATTEMPTS = 3; // per item, then it is set aside as failed
const PAUSE_AFTER_FAILURES = 5; // in a row, across items
const POLL_SECONDS = 60;
const BATCH_SIZE = 5;

// ---------- Small key/value state kept in the settings table ----------

interface AiState {
  paused: boolean;
  pauseReason: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  /** A pause the app made itself after failures: when to give the models another go (null for one you made). */
  autoRetryAt?: number | null;
  /** Automatic pauses in a row; each waits twice as long before the next try. */
  autoRetries?: number;
}

/** After an automatic pause the app tries again after 30 minutes, then 1 h, 2 h ... at most 6 h apart. */
const AUTO_RETRY_MS = 30 * 60_000;
const AUTO_RETRY_MAX_MS = 6 * 3_600_000;
const retryWait = (retries: number) => Math.min(AUTO_RETRY_MS * 2 ** retries, AUTO_RETRY_MAX_MS);
const clock = (at: number, timezone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));

/**
 * Lifts a pause the app made itself once its retry time has come (the models
 * may have been missing for a while, e.g. Ollama restarting after an update).
 * One more failure pauses again, for twice as long. A pause you made stays.
 */
async function autoResume(env: Env, t: number): Promise<void> {
  const state = await loadState(env);
  if (!state.paused || !state.autoRetryAt || t < state.autoRetryAt) return;
  await writeJson(env, 'ai_state', {
    ...state,
    paused: false,
    pauseReason: null,
    autoRetryAt: null,
    consecutiveFailures: PAUSE_AFTER_FAILURES - 1,
  } satisfies AiState);
}

const NO_STATE: AiState = { paused: false, pauseReason: null, lastError: null, consecutiveFailures: 0 };

export async function readJson<T>(env: Env, key: string): Promise<T | null> {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function writeJson(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    'INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3',
  )
    .bind(key, JSON.stringify(value), now())
    .run();
}

export const loadState = async (env: Env) => ({ ...NO_STATE, ...(await readJson<AiState>(env, 'ai_state')) });

// ---------- Which model does the work ----------

export const loadModelMode = async (env: Env): Promise<ModelMode> => ((await readJson<ModelMode>(env, 'model_mode')) === 'split' ? 'split' : 'first');

/**
 * When the work is split, the switched-on, installed models take a whole day each, in list
 * order, by the reader's local date. One model a day keeps the PC from loading a different
 * model into the GPU every few minutes, and still gives each model its turn.
 */
async function todaysModel(env: Env): Promise<ModelRef | null> {
  const rows = await env.DB.prepare('SELECT provider, name FROM models WHERE enabled = 1 AND installed = 1 ORDER BY position').all<ModelRef>();
  if (!rows.results.length) return null;
  const { timezone } = await loadSettings(env);
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now()));
  const day = Math.floor(Date.parse(`${local}T00:00:00Z`) / 86_400_000);
  const pick = rows.results[day % rows.results.length]!;
  return { provider: pick.provider, name: pick.name };
}

/** Summaries, when the work is split: today's model takes every batch. */
const pickSplitModel = (env: Env) => todaysModel(env);

/** Highlight questions and story summaries, when the work is split: today's model too. */
export async function pickAskModel(env: Env): Promise<ModelRef | null> {
  if ((await loadModelMode(env)) !== 'split') return null;
  return todaysModel(env);
}

// ---------- Prompts ----------

interface PromptRow {
  id: string;
  scope: PromptScope;
  scope_value: string | null;
  version: number;
  body: string;
  updated_at: number;
}

const toPrompt = (r: PromptRow): PromptInfo => ({
  id: r.id,
  scope: r.scope,
  scopeValue: r.scope_value,
  version: r.version,
  body: r.body,
  updatedAt: r.updated_at,
});

/** All prompts, creating the default one from the built-in draft the first time. */
async function loadPrompts(env: Env): Promise<PromptRow[]> {
  const rows = await env.DB.prepare('SELECT * FROM prompts').all<PromptRow>();
  if (rows.results.some((r) => r.scope === 'default')) return rows.results;
  const t = now();
  const id = newId();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO prompts (id, scope, scope_value, version, body, updated_at) VALUES (?, 'default', NULL, 1, ?, ?)").bind(
      id,
      DEFAULT_PROMPT,
      t,
    ),
    env.DB.prepare('INSERT INTO prompt_versions (prompt_id, version, body, created_at) VALUES (?, 1, ?, ?)').bind(id, DEFAULT_PROMPT, t),
  ]);
  return [...rows.results, { id, scope: 'default', scope_value: null, version: 1, body: DEFAULT_PROMPT, updated_at: t }];
}

/** Most specific prompt wins: this source, then the item's rules-based category, then the default. */
function pickPrompt(prompts: PromptRow[], sourceId: string | null, category: string | null): PromptRow {
  return (
    (sourceId && prompts.find((p) => p.scope === 'source' && p.scope_value === sourceId)) ||
    (category && prompts.find((p) => p.scope === 'category' && p.scope_value === category)) ||
    prompts.find((p) => p.scope === 'default')!
  );
}

function fillPrompt(body: string, categories: string[], interests: string): string {
  return body.replaceAll('{categories}', categories.join(', ')).replaceAll('{interests}', interests || 'general news');
}

// ---------- Validating model output ----------

const strList = (v: unknown, max: number, len = 200) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim().slice(0, len))
        .filter(Boolean)
        .slice(0, max)
    : [];

/** Checks the helper's parsed output; returns null when it isn't usable. */
export function cleanOutput(o: unknown, categories: string[]): AiOutput | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const summary = typeof r.summary === 'string' ? r.summary.trim().slice(0, 1000) : '';
  if (!summary) return null;
  const lower = new Map(categories.map((c) => [c.toLowerCase(), c]));
  return {
    summary,
    key_points: strList(r.key_points, 6, 300),
    why_it_matters: typeof r.why_it_matters === 'string' ? r.why_it_matters.trim().slice(0, 400) : '',
    // Only categories from the reader's list; anything else the model invents is dropped.
    category: strList(r.category, 2, 40)
      .map((c) => lower.get(c.toLowerCase()))
      .filter((c): c is string => Boolean(c)),
    topics: strList(r.topics, 3, 40),
    thin_content: r.thin_content === true,
    ...(typeof r.background === 'string' && r.background.trim() ? { background: r.background.trim().slice(0, 500) } : {}),
    ...(Array.isArray(r.coverage)
      ? {
          coverage: (r.coverage as unknown[])
            .filter((x): x is { title?: unknown; url: string } => Boolean(x) && typeof (x as { url?: unknown }).url === 'string')
            .filter((x) => /^https?:\/\//i.test(x.url))
            .slice(0, 5)
            .map((x) => ({ title: typeof x.title === 'string' ? x.title.trim().slice(0, 200) : x.url, url: x.url.slice(0, 1000) })),
        }
      : {}),
    ...(r.advert === true ? { advert: true } : {}),
    ...(typeof r.ad_starts_at === 'string' && r.ad_starts_at.trim() ? { ad_starts_at: r.ad_starts_at.trim().slice(0, 300) } : {}),
    ...(cleanNewsKind(r.news_or_information) ? { news_or_information: cleanNewsKind(r.news_or_information)! } : {}),
    ...(cleanBias(r.bias) ? { bias: cleanBias(r.bias) } : {}),
  };
}

// ---------- Which items may go to the AI ----------

const sqlText = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * SQL condition for the AI switches: per source, falling back to the per-kind
 * default, minus categories switched off (the item's own category, else its source's).
 */
export function eligibleSql(aiByKind: Record<SummaryKind, boolean>, offCategories: string[] = []): string {
  const kinds = (Object.keys(aiByKind) as SummaryKind[]).filter((k) => aiByKind[k]);
  let byKind = kinds.length ? `items.kind IN (${kinds.map((k) => `'${k}'`).join(', ')})` : '0';
  if (kinds.length && offCategories.length) {
    byKind += ` AND COALESCE(items.category, sources.category, '') NOT IN (${offCategories.map(sqlText).join(', ')})`;
  }
  // Items from before the source's cut-off (set when AI was switched on) stay out.
  return `((sources.ai_mode = 'on' OR (COALESCE(sources.ai_mode, 'default') = 'default' AND ${byKind}))
    AND MAX(items.created_at, items.received_at) >= COALESCE(sources.ai_since, 0))`;
}

const IN_QUEUE = "items.status = 'inbox' AND items.ai_status IN ('pending', 'working')";

/**
 * Ids of queued items that could pass the AI switches, read through small
 * queue-only indexes (migration 0010). Feed and website items go in as
 * 'pending' even with AI off, so filtering on eligibility alone meant every
 * helper check walked the whole inbox; that blew the free D1 read allowance.
 * The caller still applies eligibleSql for the per-source details.
 */
export function queueCandidatesSql(aiByKind: Record<SummaryKind, boolean>): string {
  const kinds = (Object.keys(aiByKind) as SummaryKind[]).filter((k) => aiByKind[k]);
  const list = kinds.map((k) => `'${k}'`).join(', ');
  const parts: string[] = [];
  if (kinds.length) parts.push(`SELECT items.id FROM items INDEXED BY items_ai_queue_kind WHERE ${IN_QUEUE} AND items.kind IN (${list})`);
  // Sources switched on by hand, for the kinds that are off by default.
  parts.push(
    `SELECT items.id FROM sources INDEXED BY sources_ai_mode JOIN items INDEXED BY items_ai_queue_source ON items.source_id = sources.id
     WHERE sources.ai_mode = 'on' AND ${IN_QUEUE}${kinds.length ? ` AND items.kind NOT IN (${list})` : ''}`,
  );
  return parts.join(' UNION ALL ');
}

async function bodiesFor(env: Env, row: { html_key: string | null; text_key: string | null }) {
  const [html, text] = await Promise.all([
    row.html_key ? env.RAW.get(row.html_key).then((o) => o?.text() ?? null) : null,
    row.text_key ? env.RAW.get(row.text_key).then((o) => o?.text() ?? null) : null,
  ]);
  return { html, text };
}

interface JobRow {
  id: string;
  subject: string;
  from_name: string | null;
  received_at: number;
  html_key: string | null;
  text_key: string | null;
  source_id: string | null;
  source_name: string | null;
  rules_category: string | null;
}

const JOB_SELECT = `SELECT items.id, items.subject, items.from_name, items.received_at, items.html_key, items.text_key,
    items.source_id, sources.name AS source_name, COALESCE(items.category, sources.category) AS rules_category
  FROM items LEFT JOIN sources ON sources.id = items.source_id`;

// ---------- Routes ----------

export function registerAi(app: App) {
  // ----- Helper side (service token only; see the auth middleware) -----

  app.post('/api/helper/heartbeat', async (c) => {
    const hb = (await c.req.json().catch(() => null)) as HelperHeartbeat | null;
    if (!hb || !Array.isArray(hb.models)) return c.json({ error: 'bad heartbeat' }, 400);
    const t = now();
    await autoResume(c.env, t);
    const [before, settings] = await Promise.all([
      readJson<{ models?: unknown; modelsSyncedAt?: number; resting?: unknown; holdsReportedAt?: number }>(c.env, 'helper'),
      loadSettings(c.env),
    ]);
    // Fetches the PC held back or slowed down since its last heartbeat (helpers from 0.3.10).
    const holds = Array.isArray(hb.holds) ? hb.holds : [];
    if (holds.length) await recordHolds(c.env, holds, settings.timezone);
    // Warnings and errors since the last heartbeat (helpers from 0.12.0): the app's log, behind System status.
    if (Array.isArray(hb.events) && hb.events.length) await logHelperEvents(c.env, hb.events);
    // The model list rarely changes, so only rewrite it when it does (or hourly, to keep last seen fresh).
    const sameModels = JSON.stringify(before?.models ?? null) === JSON.stringify(hb.models.slice(0, 100));
    const syncModels = !sameModels || t - (before?.modelsSyncedAt ?? 0) >= 3_600_000;
    await writeJson(c.env, 'helper', {
      version: String(hb.version ?? '').slice(0, 40),
      hostname: String(hb.hostname ?? '').slice(0, 100),
      models: hb.models.slice(0, 100),
      providerErrors: Array.isArray(hb.providerErrors) ? hb.providerErrors.slice(0, 10) : [],
      load: hb.load ?? {},
      // Only helpers from 0.2.4 say whether they have a search key; older ones leave it out.
      ...('webSearch' in hb ? { webSearch: hb.webSearch === 'brave' ? 'brave' : null } : {}),
      // Sites the PC is leaving alone after a bot check, as of this heartbeat.
      ...(Array.isArray(hb.resting)
        ? {
            resting: hb.resting
              .slice(0, 50)
              .map((r) => ({
                site: String(r.site).slice(0, 120),
                until: Number(r.until) || 0,
                ms: Number(r.ms) || 0,
                ...(typeof r.why === 'string' ? { why: r.why.slice(0, 120) } : {}),
              })),
          }
        : { resting: before?.resting ?? [] }),
      // Another program on the PC has the GPU (helpers from 0.19.0).
      gpuPause:
        hb.gpuPause && typeof hb.gpuPause === 'object'
          ? {
              by: String(hb.gpuPause.by ?? '').slice(0, 40) || 'another program',
              reason: typeof hb.gpuPause.reason === 'string' ? hb.gpuPause.reason.slice(0, 200) : null,
              since: Number(hb.gpuPause.since) || t,
              until: Number(hb.gpuPause.until) || null,
            }
          : null,
      // Newsdesk's last answer, for the News tab: rides on this row, so it costs no write of its own.
      news: cleanLook(hb.news),
      holdsReportedAt: holds.length ? t : (before?.holdsReportedAt ?? null),
      lastSeenAt: t,
      modelsSyncedAt: syncModels ? t : (before?.modelsSyncedAt ?? 0),
    });

    // Keep the model list in step with what is installed. New models go to the end, switched on.
    if (syncModels) {
      const reachable = new Set(hb.models.map((m) => m.provider));
      const max = await c.env.DB.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM models').first<{ p: number }>();
      let position = max?.p ?? 0;
      const stmts = [];
      for (const provider of reachable) {
        stmts.push(c.env.DB.prepare('UPDATE models SET installed = 0 WHERE provider = ?').bind(provider));
      }
      for (const m of hb.models) {
        position += 1;
        stmts.push(
          c.env.DB.prepare(
            `INSERT INTO models (provider, name, enabled, position, installed, size_bytes, first_seen_at, last_seen_at)
             VALUES (?1, ?2, 1, ?3, 1, ?4, ?5, ?5)
             ON CONFLICT(provider, name) DO UPDATE SET installed = 1, size_bytes = ?4, last_seen_at = ?5`,
          ).bind(String(m.provider).slice(0, 40), String(m.name).slice(0, 120), position, m.sizeBytes ?? null, t),
        );
      }
      if (stmts.length) await c.env.DB.batch(stmts);
    }

    const [state, models, trial, fetchWaiting, usage, ownerSeen] = await Promise.all([
      loadState(c.env),
      c.env.DB.prepare('SELECT provider, name FROM models WHERE enabled = 1 AND installed = 1 ORDER BY position').all<ModelRef>(),
      c.env.DB.prepare("SELECT id FROM trials WHERE status != 'done' ORDER BY created_at LIMIT 1").first<{ id: string }>(),
      fetchJobsWaiting(c.env),
      limitState(c.env, now(), true),
      readJson<number>(c.env, 'owner_seen'),
    ]);
    const config: HelperConfig = {
      paused: state.paused,
      latestHelperVersion: HELPER_VERSION,
      models: models.results,
      pollSeconds: POLL_SECONDS,
      batchSize: BATCH_SIZE,
      trialId: trial?.id ?? null,
      fetchWaiting,
      limited: usage.limited,
      asksWaiting: await asksWaiting(c.env, state.paused),
      // Every 10 s while you're using the app (a question may be on its way), once a minute otherwise.
      askPollSeconds: t - (Number(ownerSeen) || 0) < OWNER_ACTIVE_MS ? ASK_POLL_SECONDS : ASK_POLL_IDLE_SECONDS,
      skipSites: settings.pcSkipSites,
      aiMaxChars: settings.tuning.aiMaxChars,
      pdfMaxPages: settings.tuning.pdfMaxPages,
      ...(await embedHeartbeat(c.env, hb, settings.tuning.likelyShare)),
      ...(await storyHeartbeat(c.env, state.paused)),
      ...(await keyHeartbeat(c.env, state.paused)),
      ...(state.paused ? {} : await suggestHeartbeat(c.env)),
      ...(await reviewHeartbeat(c.env, state.paused)),
      ...(await catchUpHeartbeat(c.env, state.paused)),
      ...(await followHeartbeat(c.env, state.paused)),
      ...(await biasHeartbeat(c.env, state.paused)),
      ...(await newsHeartbeat(c.env, settings)),
    };
    return c.json(config);
  });

  app.post('/api/helper/claim', async (c) => {
    const state = await loadState(c.env);
    if (state.paused) return c.json({ jobs: [], paused: true });
    // Usage caps hold work back here too, so an older helper that doesn't know about them still stops.
    const usage = await limitState(c.env, now(), true);
    if (usage.limited) return c.json({ jobs: [], limited: usage.limited });
    const input = (await c.req.json().catch(() => ({}))) as { max?: number };
    const max = await jobsThatFit(c.env, usage.remainingSeconds, Math.min(Math.max(Number(input.max) || BATCH_SIZE, 1), 10));
    const settings = await loadSettings(c.env);
    const t = now();
    const stale = t - LEASE_MS;

    // Items whose lease ran out too often are set aside rather than retried forever.
    await c.env.DB.prepare(
      `UPDATE items SET ai_status = 'failed', ai_error = COALESCE(ai_error, 'Timed out on the PC')
       WHERE ai_status = 'working' AND ai_claimed_at < ? AND ai_attempts >= ?`,
    )
      .bind(stale, MAX_ATTEMPTS)
      .run();

    const claimed = await c.env.DB.prepare(
      `UPDATE items SET ai_status = 'working', ai_claimed_at = ?1, ai_attempts = ai_attempts + 1
       WHERE id IN (
         SELECT items.id FROM items LEFT JOIN sources ON sources.id = items.source_id
         WHERE items.id IN (${queueCandidatesSql(settings.aiByKind)})
           -- The + keeps SQLite from reading every 'pending' item through items_ai_queue (old ones
           -- outside the inbox too) instead of looking up the few queue candidates by id.
           AND (+items.ai_status = 'pending' OR (+items.ai_status = 'working' AND items.ai_claimed_at < ?2))
           AND ${eligibleSql(settings.aiByKind, settings.aiOffCategories)}
         ORDER BY items.received_at DESC LIMIT ?3
       )
       RETURNING id`,
    )
      .bind(t, stale, max)
      .all<{ id: string }>();
    if (claimed.results.length === 0) return c.json({ jobs: [] });

    const ids = claimed.results.map((r) => r.id);
    const rows = await c.env.DB.prepare(`${JOB_SELECT} WHERE items.id IN (${ids.map(() => '?').join(', ')})`)
      .bind(...ids)
      .all<JobRow>();
    const prompts = await loadPrompts(c.env);
    // Read only when there is work to hand out, and only with the switch on.
    const myTags = settings.myTagsToAi ? await ownTagLabels(c.env, settings.myTagMeanings) : null;
    const model = (await loadModelMode(c.env)) === 'split' ? await pickSplitModel(c.env) : null;
    const allowance = await searchAllowance(c.env);
    let searchesLeft = allowance.summaries;
    // Lean and establishment hints come with the summary when they're on (bias.ts).
    const biasOn = await loadBiasSettings(c.env).then((b) => b.enabled && b.articleHints);
    // News or information comes with it too, so unread news can expire (expiry.ts).
    const news = await newsRules(c.env);
    const jobs: HelperJob[] = await Promise.all(
      rows.results.map(async (r) => {
        const prompt = pickPrompt(prompts, r.source_id, r.rules_category);
        // Web search only where it's switched on for the source or category, while the month's budget lasts.
        const search = searchesLeft > 0 && summarySearches(allowance.settings, r.source_id, r.rules_category);
        if (search) searchesLeft -= 1;
        return {
          itemId: r.id,
          subject: r.subject,
          sourceName: r.source_name,
          fromName: r.from_name,
          receivedAt: r.received_at,
          ...(await bodiesFor(c.env, r)),
          prompt: withMyTagRules(withAdvertRules(fillPrompt(prompt.body, settings.categories, settings.interests), settings.adverts), myTags) + news + (biasOn ? BIAS_RULES : ''),
          promptId: prompt.id,
          promptVersion: prompt.version,
          categories: settings.categories,
          ...(model ? { model } : {}),
          ...(search ? { search: true } : {}),
          ...(biasOn ? { bias: true } : {}),
          newsLabel: true,
        };
      }),
    );
    return c.json({ jobs });
  });

  app.post('/api/helper/result', async (c) => {
    const r = (await c.req.json().catch(() => null)) as HelperResult | null;
    if (!r?.itemId || !r.model || !r.provider) return c.json({ error: 'bad result' }, 400);
    const item = await c.env.DB.prepare('SELECT id, source_id, kind, status, received_at, created_at, read_at, ai_attempts, COALESCE(ai_queued_at, created_at) AS queued_at FROM items WHERE id = ?')
      .bind(r.itemId)
      .first<LabelItem & { source_id: string | null; ai_attempts: number; queued_at: number }>();
    if (!item) return c.json({ error: 'not found' }, 404);

    const settings = await loadSettings(c.env);
    const output = r.ok ? cleanOutput(r.output, settings.categories) : null;
    const ok = output !== null;
    await countSearches(c.env, 'summaries', r.searches);
    const error = ok ? null : String(r.error || (r.ok ? 'The model returned an unusable answer' : 'Unknown error')).slice(0, 500);
    const t = now();
    const runId = newId();
    const seconds = Number.isFinite(r.seconds) ? Math.round(r.seconds * 10) / 10 : null;
    const watts = Number.isFinite(r.watts) && r.watts! > 0 ? Math.round(r.watts!) : null;

    const stmts = [
      c.env.DB.prepare(
        `INSERT INTO ai_runs (id, item_id, source_id, provider, model, prompt_id, prompt_version, seconds, watts, ok, error, at, wait_seconds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        runId,
        item.id,
        item.source_id,
        String(r.provider).slice(0, 40),
        String(r.model).slice(0, 120),
        r.promptId ?? null,
        Number.isFinite(r.promptVersion) ? r.promptVersion : null,
        seconds,
        watts,
        ok ? 1 : 0,
        error,
        t,
        // How long the item waited for its summary: the "is the PC keeping up" figure.
        ok ? Math.max(0, (t - item.queued_at) / 1000) : null,
      ),
    ];
    if (output) {
      // Tags you added stay, tags you took off stay off.
      const tags = await withMyTags(c.env, item.id, output.topics);
      stmts.push(
        c.env.DB.prepare(
          `UPDATE items SET ai_status = 'done', ai_error = NULL, ai_run_id = ?, summary = ?, key_points = ?,
             why_it_matters = ?, ai_category = ?, tags = ?, thin_content = ?, background = ?, coverage = ?, embedded_at = NULL WHERE id = ?`,
        ).bind(
          runId,
          output.summary,
          JSON.stringify(output.key_points),
          output.why_it_matters || null,
          JSON.stringify(output.category),
          JSON.stringify(tags),
          output.thin_content ? 1 : 0,
          output.background || null,
          output.coverage?.length ? JSON.stringify(output.coverage) : null,
          item.id,
        ),
        ...(await adverdictStatements(c.env, item.id, output, settings.adverts)),
        ...biasStatements(c.env, item.id, item.source_id, output.bias, String(r.model)),
        ...labelStatements(c.env, item, output, settings, t),
      );
    } else {
      stmts.push(
        c.env.DB.prepare('UPDATE items SET ai_status = ?, ai_error = ?, ai_claimed_at = NULL WHERE id = ?').bind(
          item.ai_attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          error,
          item.id,
        ),
      );
    }
    await c.env.DB.batch(stmts);
    // With its text final, a long article can have its key sentences found.
    if (output) await queueAfterSummary(c.env, item.id).catch((err: unknown) => console.error('queueing key sentences failed', err));

    // Pause everything after several failures in a row, so a broken model or prompt
    // doesn't chew through the whole queue. Quick summaries carry on regardless.
    const state = await loadState(c.env);
    const next: AiState = ok
      ? { ...state, consecutiveFailures: 0, autoRetries: 0 }
      : { ...state, consecutiveFailures: state.consecutiveFailures + 1, lastError: `${r.model}: ${error}` };
    if (!ok && next.consecutiveFailures >= PAUSE_AFTER_FAILURES && !state.paused) {
      // Paused by the app itself: it gives the models another go later, waiting longer each time.
      const retries = state.autoRetries ?? 0;
      const at = t + retryWait(retries);
      next.paused = true;
      next.autoRetryAt = at;
      next.autoRetries = retries + 1;
      next.pauseReason = `${next.consecutiveFailures} items failed in a row; trying again at ${clock(at, settings.timezone)}`;
    }
    if (
      next.consecutiveFailures !== state.consecutiveFailures ||
      next.paused !== state.paused ||
      (next.autoRetries ?? 0) !== (state.autoRetries ?? 0)
    )
      await writeJson(c.env, 'ai_state', next);
    const usage = await limitState(c.env, t, true);
    return c.json({ ok, paused: next.paused, limited: usage.limited });
  });

  app.get('/api/helper/trials/:id', async (c) => {
    const trial = await c.env.DB.prepare('SELECT * FROM trials WHERE id = ?')
      .bind(c.req.param('id'))
      .first<{ id: string; prompt_body: string; models: string; item_ids: string }>();
    if (!trial) return c.json({ error: 'not found' }, 404);
    await c.env.DB.prepare("UPDATE trials SET status = 'running' WHERE id = ? AND status = 'pending'").bind(trial.id).run();
    const ids = JSON.parse(trial.item_ids) as string[];
    const settings = await loadSettings(c.env);
    const rows = ids.length
      ? await c.env.DB.prepare(`${JOB_SELECT} WHERE items.id IN (${ids.map(() => '?').join(', ')})`)
          .bind(...ids)
          .all<JobRow>()
      : { results: [] as JobRow[] };
    const prompt = withMyTagRules(
      withAdvertRules(fillPrompt(trial.prompt_body, settings.categories, settings.interests), settings.adverts),
      settings.myTagsToAi ? await ownTagLabels(c.env, settings.myTagMeanings) : null,
    );
    const job: TrialJob = {
      trialId: trial.id,
      models: JSON.parse(trial.models) as ModelRef[],
      items: await Promise.all(
        rows.results.map(async (r) => ({
          itemId: r.id,
          subject: r.subject,
          sourceName: r.source_name,
          fromName: r.from_name,
          receivedAt: r.received_at,
          ...(await bodiesFor(c.env, r)),
          prompt,
          categories: settings.categories,
        })),
      ),
    };
    return c.json(job);
  });

  app.post('/api/helper/trials/:id/results', async (c) => {
    const id = c.req.param('id');
    const results = (await c.req.json().catch(() => null)) as TrialResultInput[] | null;
    if (!Array.isArray(results)) return c.json({ error: 'array required' }, 400);
    const settings = await loadSettings(c.env);
    const t = now();
    const stmts = results.slice(0, 200).map((r) => {
      const output = cleanOutput(r.output, settings.categories);
      return c.env.DB.prepare(
        `INSERT OR REPLACE INTO trial_results (trial_id, item_id, provider, model, output, error, seconds, watts, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        id,
        r.itemId,
        String(r.provider).slice(0, 40),
        String(r.model).slice(0, 120),
        output ? JSON.stringify(output) : null,
        output ? null : String(r.error || 'Unusable answer').slice(0, 500),
        Number.isFinite(r.seconds) ? r.seconds : null,
        Number.isFinite(r.watts) && r.watts! > 0 ? Math.round(r.watts!) : null,
        t,
      );
    });
    if (stmts.length) await c.env.DB.batch(stmts);
    return c.json({ ok: true });
  });

  app.post('/api/helper/trials/:id/done', async (c) => {
    await c.env.DB.prepare("UPDATE trials SET status = 'done', finished_at = ? WHERE id = ?").bind(now(), c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // ----- Reader side -----

  app.get('/api/ai/status', async (c) => {
    const day = now() - 86_400_000;
    const settings = await loadSettings(c.env);
    const [helper, state, queue, runs] = await Promise.all([
      readJson<HelperHeartbeat & { lastSeenAt: number; load: HelperLoad }>(c.env, 'helper'),
      loadState(c.env),
      // Only items the AI switches let through count as waiting (feeds are off by default).
      // Each count reads only its own slice of the queue indexes, not the whole items table.
      c.env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM items LEFT JOIN sources ON sources.id = items.source_id
              WHERE items.id IN (${queueCandidatesSql(settings.aiByKind)}) AND items.ai_status = 'pending' AND ${eligibleSql(settings.aiByKind, settings.aiOffCategories)}) AS waiting,
           (SELECT COUNT(*) FROM items INDEXED BY items_ai_queue WHERE items.ai_status = 'working' AND items.status = 'inbox') AS working,
           (SELECT COUNT(*) FROM items INDEXED BY items_ai_queue WHERE items.ai_status = 'failed' AND items.status = 'inbox') AS failed,
           (SELECT ai_done FROM item_counts WHERE id = 1) AS done`,
      ).first<{ waiting: number | null; working: number | null; failed: number | null; done: number | null }>(),
      c.env.DB.prepare('SELECT COUNT(*) AS runs, SUM(ok = 0) AS failures, AVG(CASE WHEN ok = 1 THEN seconds END) AS avg FROM ai_runs WHERE at > ?')
        .bind(day)
        .first<{ runs: number; failures: number | null; avg: number | null }>(),
    ]);
    const view: AiStatusView = {
      helper,
      paused: state.paused,
      pauseReason: state.pauseReason,
      lastError: state.lastError,
      consecutiveFailures: state.consecutiveFailures,
      queue: {
        waiting: queue?.waiting ?? 0,
        working: queue?.working ?? 0,
        failed: queue?.failed ?? 0,
        done: queue?.done ?? 0,
      },
      last24h: { runs: runs?.runs ?? 0, failures: runs?.failures ?? 0, avgSeconds: runs?.avg ?? null },
    };
    return c.json(view);
  });

  app.post('/api/ai/pause', async (c) => {
    await writeJson(c.env, 'ai_state', { ...(await loadState(c.env)), paused: true, pauseReason: 'Paused by you', autoRetryAt: null });
    return c.json({ ok: true });
  });

  app.post('/api/ai/resume', async (c) => {
    await writeJson(c.env, 'ai_state', {
      ...(await loadState(c.env)),
      paused: false,
      pauseReason: null,
      consecutiveFailures: 0,
      autoRetryAt: null,
      autoRetries: 0,
    });
    return c.json({ ok: true });
  });

  /** Puts failed items back in the queue (after fixing whatever made them fail). */
  app.post('/api/ai/retry-failed', async (c) => {
    const res = await c.env.DB.prepare(
      "UPDATE items SET ai_status = 'pending', ai_attempts = 0, ai_error = NULL, ai_queued_at = ? WHERE ai_status = 'failed' AND status = 'inbox'",
    )
      .bind(now())
      .run();
    return c.json({ requeued: res.meta.changes ?? 0 });
  });

  app.get('/api/ai/models', async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT models.*,
         (SELECT AVG(rating) FROM ai_runs WHERE ai_runs.provider = models.provider AND ai_runs.model = models.name AND rating IS NOT NULL) AS avg_rating,
         (SELECT COUNT(rating) FROM ai_runs WHERE ai_runs.provider = models.provider AND ai_runs.model = models.name AND rating IS NOT NULL) AS rated_count
       FROM models ORDER BY position`,
    ).all<{
      provider: string;
      name: string;
      enabled: number;
      position: number;
      installed: number;
      size_bytes: number | null;
      last_seen_at: number;
      avg_rating: number | null;
      rated_count: number;
    }>();
    const models: ModelInfo[] = rows.results.map((r) => ({
      provider: r.provider,
      name: r.name,
      enabled: r.enabled === 1,
      position: r.position,
      installed: r.installed === 1,
      sizeBytes: r.size_bytes,
      lastSeenAt: r.last_seen_at,
      avgRating: r.avg_rating,
      ratedCount: r.rated_count,
    }));
    if ((await loadModelMode(c.env)) === 'split') {
      const today = await todaysModel(c.env);
      for (const m of models) if (today && m.provider === today.provider && m.name === today.name) m.today = true;
    }
    return c.json(models);
  });

  /** Saves the order and on/off switches: the body is the full list in the new order. */
  app.put('/api/ai/models', async (c) => {
    const list = (await c.req.json().catch(() => null)) as (ModelRef & { enabled: boolean })[] | null;
    if (!Array.isArray(list)) return c.json({ error: 'array required' }, 400);
    const stmts = list.slice(0, 200).map((m, i) =>
      c.env.DB.prepare('UPDATE models SET position = ?, enabled = ? WHERE provider = ? AND name = ?').bind(
        i + 1,
        m.enabled ? 1 : 0,
        m.provider,
        m.name,
      ),
    );
    if (stmts.length) await c.env.DB.batch(stmts);
    return c.json({ ok: true });
  });

  /** Re-summarises everything a model wrote, e.g. after switching it off. */
  app.post('/api/ai/redo', async (c) => {
    const input = (await c.req.json().catch(() => null)) as ModelRef | null;
    if (!input?.provider || !input?.name) return c.json({ error: 'provider and name required' }, 400);
    const res = await c.env.DB.prepare(
      `UPDATE items SET ai_status = 'pending', ai_attempts = 0, ai_error = NULL, ai_queued_at = ?
       WHERE status = 'inbox' AND ai_run_id IN (SELECT id FROM ai_runs WHERE provider = ? AND model = ?)`,
    )
      .bind(now(), input.provider, input.name)
      .run();
    return c.json({ requeued: res.meta.changes ?? 0 });
  });

  app.get('/api/ai/prompts', async (c) => c.json((await loadPrompts(c.env)).map(toPrompt)));

  /** Creates or updates the prompt for a scope; every save is a new version. */
  app.put('/api/ai/prompts', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { scope?: PromptScope; scopeValue?: string | null; body?: string } | null;
    const scope = input?.scope;
    const body = input?.body?.trim();
    if (!scope || !['default', 'category', 'source'].includes(scope) || !body) return c.json({ error: 'scope and body required' }, 400);
    const scopeValue = scope === 'default' ? null : input?.scopeValue?.trim() || null;
    if (scope !== 'default' && !scopeValue) return c.json({ error: 'scopeValue required' }, 400);
    await loadPrompts(c.env);
    const t = now();
    const existing = await c.env.DB.prepare('SELECT * FROM prompts WHERE scope = ? AND scope_value IS ?')
      .bind(scope, scopeValue)
      .first<PromptRow>();
    if (existing?.body === body) return c.json(toPrompt(existing));
    const id = existing?.id ?? newId();
    const version = (existing?.version ?? 0) + 1;
    await c.env.DB.batch([
      existing
        ? c.env.DB.prepare('UPDATE prompts SET version = ?, body = ?, updated_at = ? WHERE id = ?').bind(version, body, t, id)
        : c.env.DB.prepare('INSERT INTO prompts (id, scope, scope_value, version, body, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
            id,
            scope,
            scopeValue,
            version,
            body,
            t,
          ),
      c.env.DB.prepare('INSERT INTO prompt_versions (prompt_id, version, body, created_at) VALUES (?, ?, ?, ?)').bind(id, version, body, t),
    ]);
    return c.json(toPrompt({ id, scope, scope_value: scopeValue, version, body, updated_at: t }));
  });

  app.delete('/api/ai/prompts/:id', async (c) => {
    await c.env.DB.prepare("DELETE FROM prompts WHERE id = ? AND scope != 'default'").bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  /**
   * Monthly history of summary value, grouped by model, source or prompt version.
   * "Summary enough" = no open event for the item after the summary was written.
   */
  app.get('/api/ai/stats', async (c) => {
    const by = c.req.query('by') ?? 'model';
    const months = Math.min(Number(c.req.query('months') ?? 6) || 6, 24);
    const keyExpr =
      by === 'source'
        ? "COALESCE(sources.name, 'Unknown')"
        : by === 'prompt'
          ? "'v' || COALESCE(ai_runs.prompt_version, 0)"
          : 'ai_runs.model';
    const since = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (months - 1), 1);
    const rows = await c.env.DB.prepare(
      `SELECT strftime('%Y-%m', ai_runs.at / 1000, 'unixepoch') AS month, ${keyExpr} AS key,
         COUNT(*) AS runs, SUM(ai_runs.ok = 0) AS failures,
         SUM(ai_runs.rating = 1) AS up, SUM(ai_runs.rating = -1) AS down,
         SUM(ai_runs.ok = 1 AND NOT EXISTS (
           SELECT 1 FROM events WHERE events.item_id = ai_runs.item_id AND events.type = 'open' AND events.at > ai_runs.at
         )) AS summary_enough,
         AVG(CASE WHEN ai_runs.ok = 1 THEN ai_runs.seconds END) AS avg_seconds
       FROM ai_runs LEFT JOIN sources ON sources.id = ai_runs.source_id
       WHERE ai_runs.at >= ?
       GROUP BY month, key ORDER BY month DESC, runs DESC`,
    )
      .bind(since)
      .all<{
        month: string;
        key: string;
        runs: number;
        failures: number | null;
        up: number | null;
        down: number | null;
        summary_enough: number | null;
        avg_seconds: number | null;
      }>();
    const out: AiStatsRow[] = rows.results.map((r) => ({
      month: r.month,
      key: r.key,
      runs: r.runs,
      failures: r.failures ?? 0,
      up: r.up ?? 0,
      down: r.down ?? 0,
      summaryEnough: r.summary_enough ?? 0,
      avgSeconds: r.avg_seconds,
    }));
    return c.json(out);
  });

  app.post('/api/ai/trials', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { models?: ModelRef[]; count?: number; promptBody?: string } | null;
    const models = (input?.models ?? []).filter((m) => m?.provider && m?.name).slice(0, 4);
    if (models.length === 0) return c.json({ error: 'pick at least one model' }, 400);
    const count = Math.min(Math.max(Number(input?.count) || 20, 1), 30);
    const prompts = await loadPrompts(c.env);
    const body = input?.promptBody?.trim() || prompts.find((p) => p.scope === 'default')!.body;
    const items = await c.env.DB.prepare(
      "SELECT id FROM items WHERE kind = 'newsletter' AND status IN ('inbox', 'archived') ORDER BY received_at DESC LIMIT ?",
    )
      .bind(count)
      .all<{ id: string }>();
    const id = newId();
    await c.env.DB.prepare('INSERT INTO trials (id, prompt_body, models, item_ids, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, body, JSON.stringify(models), JSON.stringify(items.results.map((r) => r.id)), now())
      .run();
    return c.json({ id }, 201);
  });

  /** Hides a finished test run from Settings > AI. Its timings and thumbs stay, for AI usage and the thumbs-by-model charts. */
  app.post('/api/ai/trials/:id/clear', async (c) => {
    const trial = await c.env.DB.prepare('SELECT status FROM trials WHERE id = ?').bind(c.req.param('id')).first<{ status: string }>();
    if (!trial) return c.json({ error: 'not found' }, 404);
    if (trial.status !== 'done') return c.json({ error: 'Only a finished test run can be cleared' }, 409);
    await writeJson(c.env, 'trial_cleared', c.req.param('id'));
    return c.json({ ok: true });
  });

  app.get('/api/ai/trials/latest', async (c) => {
    const trial = await c.env.DB.prepare('SELECT * FROM trials ORDER BY created_at DESC LIMIT 1').first<{
      id: string;
      status: TrialView['status'];
      created_at: number;
      models: string;
      item_ids: string;
    }>();
    // A finished run you cleared stays out of sight until the next one starts.
    if (!trial || trial.id === (await readJson<string>(c.env, 'trial_cleared'))) return c.json(null);
    const ids = JSON.parse(trial.item_ids) as string[];
    const [items, results] = await Promise.all([
      ids.length
        ? c.env.DB.prepare(
            `SELECT items.id, items.subject, sources.name AS source_name FROM items LEFT JOIN sources ON sources.id = items.source_id
             WHERE items.id IN (${ids.map(() => '?').join(', ')}) ORDER BY items.received_at DESC`,
          )
            .bind(...ids)
            .all<{ id: string; subject: string; source_name: string | null }>()
        : { results: [] },
      c.env.DB.prepare('SELECT * FROM trial_results WHERE trial_id = ?')
        .bind(trial.id)
        .all<{
          item_id: string;
          provider: string;
          model: string;
          output: string | null;
          error: string | null;
          seconds: number | null;
          rating: number | null;
        }>(),
    ]);
    const view: TrialView = {
      id: trial.id,
      status: trial.status,
      createdAt: trial.created_at,
      models: JSON.parse(trial.models) as ModelRef[],
      items: items.results.map((i) => ({ id: i.id, subject: i.subject, sourceName: i.source_name })),
      results: results.results.map((r) => ({
        itemId: r.item_id,
        provider: r.provider,
        model: r.model,
        seconds: r.seconds ?? 0,
        output: r.output ? (JSON.parse(r.output) as AiOutput) : null,
        error: r.error,
        rating: r.rating === 1 || r.rating === -1 ? r.rating : null,
      })),
    };
    return c.json(view);
  });

  /** Thumbs up or down on one model's answer for one item in a test run; anything else clears it. */
  app.post('/api/ai/trials/:id/rate', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { itemId?: string; provider?: string; model?: string; rating?: number } | null;
    if (!input?.itemId || !input.provider || !input.model) return c.json({ error: 'itemId, provider and model required' }, 400);
    const rating = input.rating === 1 || input.rating === -1 ? input.rating : null;
    await c.env.DB.prepare(
      'UPDATE trial_results SET rating = ?, rated_at = ? WHERE trial_id = ? AND item_id = ? AND provider = ? AND model = ?',
    )
      .bind(rating, rating === null ? null : now(), c.req.param('id'), input.itemId, input.provider, input.model)
      .run();
    return c.json({ ok: true, rating });
  });

  app.get('/api/ai/model-mode', async (c) => c.json({ mode: await loadModelMode(c.env) }));

  app.put('/api/ai/model-mode', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { mode?: string } | null;
    const mode: ModelMode = input?.mode === 'split' ? 'split' : 'first';
    await writeJson(c.env, 'model_mode', mode);
    return c.json({ mode });
  });

  /** Every thumbs up or down in the last few months, from everyday summaries and test runs, for the charts. */
  app.get('/api/ai/ratings', async (c) => {
    const days = Math.min(Math.max(Number(c.req.query('days')) || 182, 1), 400);
    const since = now() - days * 86_400_000;
    const rows = await c.env.DB.prepare(
      `SELECT provider, model, rating, COALESCE(rated_at, at) AS at, 'reading' AS src FROM ai_runs
         WHERE rating IS NOT NULL AND COALESCE(rated_at, at) >= ?1
       UNION ALL
       SELECT provider, model, rating, COALESCE(rated_at, at) AS at, 'test' AS src FROM trial_results
         WHERE rating IS NOT NULL AND COALESCE(rated_at, at) >= ?1
       ORDER BY at`,
    )
      .bind(since)
      .all<{ provider: string; model: string; rating: number; at: number; src: 'reading' | 'test' }>();
    const out: ModelRating[] = rows.results.map((r) => ({
      provider: r.provider,
      model: r.model,
      rating: r.rating === 1 ? 1 : -1,
      at: r.at,
      from: r.src,
    }));
    return c.json(out);
  });

  // ----- Per item -----

  app.post('/api/items/:id/rate', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { rating?: number } | null;
    const rating = input?.rating === 1 || input?.rating === -1 ? input.rating : null;
    await c.env.DB.prepare('UPDATE ai_runs SET rating = ?, rated_at = ? WHERE id = (SELECT ai_run_id FROM items WHERE id = ?)')
      .bind(rating, rating === null ? null : now(), c.req.param('id'))
      .run();
    return c.json({ ok: true, rating });
  });

  app.post('/api/items/:id/redo', async (c) => {
    await c.env.DB.prepare("UPDATE items SET ai_status = 'pending', ai_attempts = 0, ai_error = NULL, ai_queued_at = ? WHERE id = ?")
      .bind(now(), c.req.param('id'))
      .run();
    return c.json({ ok: true });
  });

  /**
   * True when the last few rated summaries from this item's source were all
   * thumbs down: the reader suggests switching AI off for it.
   */
  app.get('/api/items/:id/ai-advice', async (c) => {
    const rows = await c.env.DB.prepare(
      `SELECT rating FROM ai_runs WHERE source_id = (SELECT source_id FROM items WHERE id = ?) AND rating IS NOT NULL
       ORDER BY at DESC LIMIT 3`,
    )
      .bind(c.req.param('id'))
      .all<{ rating: number }>();
    const suggestOff = rows.results.length === 3 && rows.results.every((r) => r.rating === -1);
    return c.json({ suggestOff });
  });
}
