// Lean and establishment ratings, the way verity.news does them: the PC's model
// rates each source on two 1-5 scales from the posts it actually published (lean:
// 1 left .. 5 right, the US scale for every outlet; establishment: 1 anti .. 5
// pro), with a reason. Sources that cover no politics or society are "Not
// political" and stay out of everything. Your own say always wins and the PC never
// changes it. Articles about politics and society also get a hint of their own,
// asked for in the same model call as their summary (no extra PC run). Statistics >
// Balance shows whether your reading tilts one way, weighted by how far you read.

import {
  BALANCE_DAYS,
  BALANCE_WEIGHTS,
  BIAS_MIN_POSTS,
  BIAS_RERATE_DAYS,
  BIAS_TILT,
  DEFAULT_BIAS_SETTINGS,
  blindSpot,
  estabSide,
  leanSide,
  type AiBiasOutput,
  type BalanceDays,
  type BalanceStats,
  type BiasMap,
  type BiasSettings,
  type BiasSourceJob,
  type BiasSourceResult,
  type ItemBiasHint,
  type ItemSummary,
  type SourceBiasDetail,
  type SourceBiasInput,
  type Split3,
} from '@newsletterapp/shared';
import type { Hono } from 'hono';
import { readJson, writeJson } from './ai';
import { levelSql, unreadCutoff } from './depth';
import type { AppVariables, Env } from './env';
import { chunks, newId, now } from './ids';

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const SETTINGS_KEY = 'bias_settings';
const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** A claim not answered in this long goes back in the queue. */
const CLAIM_MS = 15 * 60_000;
const MAX_ATTEMPTS = 3;
/** Posts the PC reads to rate a source. */
const POSTS = 20;
/** Blind spots look at stories this recent. */
const BLIND_DAYS = 14;

export async function loadBiasSettings(env: Env): Promise<BiasSettings> {
  const raw = (await readJson<Partial<BiasSettings>>(env, SETTINGS_KEY)) ?? {};
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_BIAS_SETTINGS.enabled,
    articleHints: typeof raw.articleHints === 'boolean' ? raw.articleHints : DEFAULT_BIAS_SETTINGS.articleHints,
    inboxDots: typeof raw.inboxDots === 'boolean' ? raw.inboxDots : DEFAULT_BIAS_SETTINGS.inboxDots,
  };
}

// ---------- What the PC is asked ----------

export const SOURCE_PROMPT = `You rate news outlets the way media bias raters do. You get an outlet's name and its recent headlines with their summaries. Rate it from what it actually published, not only its reputation.

"political": false when the outlet covers no politics, policy, economy, society or public affairs at all (comics, software release notes, hobby how-tos, product deals, service status pages, pure science or tech tips). Then the other scores do not matter.
"lean": 1 = US politically left, 2 = centre-left, 3 = centre or balanced, 4 = centre-right, 5 = US politically right. Use the US left-right scale for every outlet, wherever it is from. Halves are fine (e.g. 3.5).
"establishment": 1 = strongly anti-establishment (generally challenges claims by governments, big business, mainstream institutions and what the big parties agree on), 3 = neither, 5 = strongly pro-establishment (generally accepts and relays those claims). Halves are fine.
"confidence": "high", "medium" or "low" (low when the posts say little about its stance).
"why": one sentence, at most 30 words, on what in the posts led to the scores.

Reply with JSON only: {"political": true, "lean": 3, "establishment": 3.5, "confidence": "medium", "why": "..."}`;

/** Added to the summary prompt when article hints are on. */
export const BIAS_RULES = `

Bias: also fill in "bias" in the JSON as {"political": true or false, "lean": 1-5, "establishment": 1-5, "why": "...", "loaded": [...]}.
"political" is true only when the article is about politics, government, policy, the economy, society, conflict or a public controversy. For anything else (tech how-to, product news, science without a policy angle, comics, sport, lifestyle) set it false, lean and establishment 3, why "" and loaded [].
"lean": how the article itself is framed on the US left-right scale: 1 = from the left, 3 = balanced or straight reporting, 5 = from the right.
"establishment": 1 = challenges official, institutional or mainstream claims, 3 = neither, 5 = relays them uncritically.
Judge the framing, the word choice and whose side gets heard, not the topic.
"why": one short sentence on what the scores rest on.
"loaded": up to 5 emotionally loaded or one-sided words or short phrases copied exactly from the text; [] when none.`;

const score = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n * 2) / 2 : null;
};

/** The hint part of a summary, checked; undefined when it isn't usable. */
export function cleanBias(v: unknown): AiBiasOutput | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.political !== 'boolean') return undefined;
  const lean = score(r.lean);
  const establishment = score(r.establishment);
  if (r.political && (lean === null || establishment === null)) return undefined;
  return {
    political: r.political,
    lean: lean ?? 3,
    establishment: establishment ?? 3,
    why: typeof r.why === 'string' ? r.why.trim().slice(0, 300) : '',
    loaded: Array.isArray(r.loaded)
      ? r.loaded
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 80))
          .filter((x) => x.length >= 3)
          .slice(0, 5)
      : [],
  };
}

/** Statements that keep an article's hint with its finished summary (same batch). */
export function biasStatements(env: Env, itemId: string, sourceId: string | null, bias: AiBiasOutput | undefined, model: string): D1PreparedStatement[] {
  if (!bias) return [];
  if (!bias.political) return [env.DB.prepare('DELETE FROM item_bias WHERE item_id = ? AND wrong = 0').bind(itemId)];
  return [
    env.DB.prepare(
      `INSERT INTO item_bias (item_id, source_id, lean, estab, why, loaded, model, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
       ON CONFLICT(item_id) DO UPDATE SET source_id = ?2, lean = ?3, estab = ?4, why = ?5, loaded = ?6, model = ?7, at = ?8`,
    ).bind(itemId, sourceId, bias.lean, bias.establishment, bias.why || null, JSON.stringify(bias.loaded), model.slice(0, 120), now()),
  ];
}

// ---------- Which sources wait for the PC ----------

/**
 * Hourly: sources with a few summarised posts and no rating yet join the queue, and
 * ratings older than BIAS_RERATE_DAYS are done again (not ones you called Not political).
 */
export async function queueBiasRatings(env: Env): Promise<void> {
  if (!(await loadBiasSettings(env)).enabled) return;
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO source_bias (source_id, due_at)
       SELECT s.id, ?1 FROM sources s
       WHERE s.kind != 'ai' AND NOT (s.kind = 'site' AND s.url IS NULL)
         AND NOT EXISTS (SELECT 1 FROM source_bias b WHERE b.source_id = s.id)
         AND (SELECT COUNT(*) FROM (SELECT 1 FROM items INDEXED BY items_source WHERE items.source_id = s.id AND items.ai_status = 'done' LIMIT ${BIAS_MIN_POSTS})) >= ${BIAS_MIN_POSTS}`,
    ).bind(t),
    env.DB.prepare(
      `UPDATE source_bias SET due_at = ?1, attempts = 0
       WHERE due_at IS NULL AND rated_at IS NOT NULL AND rated_at < ?2 AND political_you IS NOT 0`,
    ).bind(t, t - BIAS_RERATE_DAYS * DAY),
  ]);
}

export async function biasHeartbeat(env: Env, paused: boolean): Promise<{ biasWaiting?: boolean }> {
  if (paused || !(await loadBiasSettings(env)).enabled) return {};
  const row = await env.DB.prepare(
    'SELECT 1 AS x FROM source_bias INDEXED BY source_bias_due WHERE due_at IS NOT NULL AND (claimed_at IS NULL OR claimed_at < ?) LIMIT 1',
  )
    .bind(now() - CLAIM_MS)
    .first();
  return row ? { biasWaiting: true } : {};
}

// ---------- Reading what's stored ----------

interface BiasRow {
  source_id: string;
  political: number | null;
  lean: number | null;
  estab: number | null;
  conf: string | null;
  why: string | null;
  model: string | null;
  posts: number | null;
  rated_at: number | null;
  political_you: number | null;
  lean_you: number | null;
  estab_you: number | null;
  ref_lean: number | null;
  ref_name: string | null;
  due_at: number | null;
  attempts: number;
  error: string | null;
}

/** The rating in use: yours, else the PC's. null when not political or not known. */
function inUse(r: Pick<BiasRow, 'political' | 'lean' | 'estab' | 'political_you' | 'lean_you' | 'estab_you'>): [number, number] | null {
  const political = r.political_you ?? r.political;
  const lean = r.lean_you ?? r.lean;
  const estab = r.estab_you ?? r.estab;
  return political === 1 && lean !== null && estab !== null ? [lean, estab] : null;
}

/** Every rated political source's [lean, estab]; one small read of source_bias. */
export async function biasRatings(env: Env): Promise<Map<string, [number, number]>> {
  const rows = await env.DB.prepare('SELECT source_id, political, lean, estab, political_you, lean_you, estab_you FROM source_bias').all<BiasRow>();
  const out = new Map<string, [number, number]>();
  for (const r of rows.results) {
    const v = inUse(r);
    if (v) out.set(r.source_id, v);
  }
  return out;
}

/** Which "Not political" sources there are (yours, else the PC's say). */
async function notPolitical(env: Env): Promise<Set<string>> {
  const rows = await env.DB.prepare('SELECT source_id FROM source_bias WHERE COALESCE(political_you, political) = 0').all<{ source_id: string }>();
  return new Set(rows.results.map((r) => r.source_id));
}

// ---------- Inbox lists ----------

const LEAN_SQL = 'COALESCE(lean_you, lean)';
const ESTAB_SQL = 'COALESCE(estab_you, estab)';
const SIDE_SQL: Record<string, string> = {
  left: `${LEAN_SQL} <= 2.4`,
  centre: `${LEAN_SQL} > 2.4 AND ${LEAN_SQL} < 3.6`,
  right: `${LEAN_SQL} >= 3.6`,
  anti: `${ESTAB_SQL} <= 2.4`,
  middle: `${ESTAB_SQL} > 2.4 AND ${ESTAB_SQL} < 3.6`,
  pro: `${ESTAB_SQL} >= 3.6`,
};

/** Inbox filter by the source's lean ("left|centre") and/or establishment ("pro"). */
export function biasWhere(lean: string | undefined, estab: string | undefined): string[] {
  const out: string[] = [];
  for (const [value, allowed] of [
    [lean, ['left', 'centre', 'right']],
    [estab, ['anti', 'middle', 'pro']],
  ] as const) {
    if (!value) continue;
    const sides = value.split('|').filter((v) => (allowed as readonly string[]).includes(v));
    if (!sides.length) continue;
    out.push(
      `items.source_id IN (SELECT source_id FROM source_bias WHERE COALESCE(political_you, political) = 1 AND (${sides.map((s) => `(${SIDE_SQL[s]})`).join(' OR ')}))`,
    );
  }
  return out;
}

/** Marks rows whose article tilts further than its source (two small reads per page, only with hints on). */
export async function attachTilts(env: Env, items: ItemSummary[]): Promise<void> {
  const withSource = items.filter((i) => i.sourceId);
  if (!withSource.length) return;
  const s = await loadBiasSettings(env);
  if (!s.enabled || !s.articleHints) return;
  const ids = withSource.map((i) => i.id);
  const hints = (
    await Promise.all(
      chunks(ids).map((part) =>
        env.DB.prepare(`SELECT item_id, lean, estab FROM item_bias WHERE wrong = 0 AND item_id IN (${part.map(() => '?').join(',')})`)
          .bind(...part)
          .all<{ item_id: string; lean: number; estab: number }>(),
      ),
    )
  ).flatMap((r) => r.results);
  if (!hints.length) return;
  const sources = [...new Set(withSource.map((i) => i.sourceId!))];
  const rated = (
    await Promise.all(
      chunks(sources).map((part) =>
        env.DB.prepare(
          `SELECT source_id, political, lean, estab, political_you, lean_you, estab_you FROM source_bias WHERE source_id IN (${part.map(() => '?').join(',')})`,
        )
          .bind(...part)
          .all<BiasRow>(),
      ),
    )
  ).flatMap((r) => r.results);
  const bySource = new Map(rated.map((r) => [r.source_id, inUse(r)]));
  const byItem = new Map(hints.map((h) => [h.item_id, h]));
  for (const item of withSource) {
    const h = byItem.get(item.id);
    const src = bySource.get(item.sourceId!);
    if (!h || !src) continue;
    const dl = h.lean - src[0];
    const de = h.estab - src[1];
    if (Math.abs(dl) >= BIAS_TILT && Math.abs(dl) >= Math.abs(de)) item.biasTilt = dl < 0 ? 'left' : 'right';
    else if (Math.abs(de) >= BIAS_TILT) item.biasTilt = de < 0 ? 'anti' : 'pro';
  }
}

// ---------- Statistics > Balance ----------

const add3 = (a: Split3, i: number, v: number) => {
  a[i] = (a[i] ?? 0) + v;
};
const round3 = (a: Split3): Split3 => [Math.round(a[0] * 10) / 10, Math.round(a[1] * 10) / 10, Math.round(a[2] * 10) / 10];
const LEAN_I = { left: 0, centre: 1, right: 2 } as const;
const ESTAB_I = { anti: 0, middle: 1, pro: 2 } as const;

async function balanceStats(env: Env, days: BalanceDays): Promise<BalanceStats> {
  const t = now();
  const since = t - Math.max(days * DAY, 12 * WEEK);
  const periodStart = t - days * DAY;
  const [ratings, off, rows, names] = await Promise.all([
    biasRatings(env),
    notPolitical(env),
    // One grouped pass over the last 12 weeks of items: source, week, category and how far you read.
    env.DB.prepare(
      `SELECT sid, wk, cat, lvl, COUNT(*) AS n, SUM(at >= ?3) AS inPeriod FROM (
         SELECT items.source_id AS sid, CAST((?2 - items.received_at) / ${WEEK} AS INTEGER) AS wk, items.received_at AS at,
           COALESCE(items.category, sources.category, json_extract(items.ai_category, '$[0]'), 'Other') AS cat,
           ${levelSql('items', 'ir', unreadCutoff(t))} AS lvl
         FROM items LEFT JOIN item_reads ir ON ir.item_id = items.id LEFT JOIN sources ON sources.id = items.source_id
         WHERE items.status IN ('inbox', 'archived') AND items.received_at >= ?1 AND items.source_id IS NOT NULL)
       GROUP BY sid, wk, cat, lvl`,
    )
      .bind(since, t, periodStart)
      .all<{ sid: string; wk: number; cat: string; lvl: number | null; n: number; inPeriod: number }>(),
    env.DB.prepare('SELECT id, name FROM sources').all<{ id: string; name: string }>(),
  ]);
  const nameOf = new Map(names.results.map((r) => [r.id, r.name]));

  const out: BalanceStats = {
    days,
    arrived: 0,
    read: 0,
    notRated: 0,
    notPolitical: 0,
    lean: { arrived: [0, 0, 0], read: [0, 0, 0] },
    estab: { arrived: [0, 0, 0], read: [0, 0, 0] },
    centre: { arrived: null, read: null },
    cloud: [],
    weeks: [],
    pulls: [],
    categories: [],
    blindSpots: [],
  };
  const weeks = Array.from({ length: 12 }, (_, i) => ({ start: t - (i + 1) * WEEK, lean: [0, 0, 0] as Split3, estab: [0, 0, 0] as Split3 }));
  const cloud = new Map<string, { lean: number; estab: number; arrived: number; read: number }>();
  const cats = new Map<string, { lean: Split3; estab: Split3 }>();
  const bySource = new Map<string, number>();
  let sumA = [0, 0, 0];
  let sumR = [0, 0, 0];
  for (const r of rows.results) {
    const rating = ratings.get(r.sid);
    const inPeriod = Number(r.inPeriod ?? 0);
    if (!rating) {
      if (off.has(r.sid)) out.notPolitical += inPeriod;
      else out.notRated += inPeriod;
      continue;
    }
    const [l, e] = rating;
    const li = LEAN_I[leanSide(l)];
    const ei = ESTAB_I[estabSide(e)];
    const w = r.lvl === null ? 0 : (BALANCE_WEIGHTS[r.lvl] ?? 0);
    // The 12-week trend counts every row; the rest only the chosen period.
    const wk = weeks[r.wk];
    if (wk && w > 0) {
      add3(wk.lean, li, w * r.n);
      add3(wk.estab, ei, w * r.n);
    }
    if (!inPeriod) continue;
    const readW = w * inPeriod;
    out.arrived += inPeriod;
    out.read += readW;
    add3(out.lean.arrived, li, inPeriod);
    add3(out.lean.read, li, readW);
    add3(out.estab.arrived, ei, inPeriod);
    add3(out.estab.read, ei, readW);
    sumA = [sumA[0]! + l * inPeriod, sumA[1]! + e * inPeriod, sumA[2]! + inPeriod];
    sumR = [sumR[0]! + l * readW, sumR[1]! + e * readW, sumR[2]! + readW];
    const key = `${Math.round(l * 2) / 2}:${Math.round(e * 2) / 2}`;
    const pt = cloud.get(key) ?? { lean: Math.round(l * 2) / 2, estab: Math.round(e * 2) / 2, arrived: 0, read: 0 };
    pt.arrived += inPeriod;
    pt.read += readW;
    cloud.set(key, pt);
    const cat = cats.get(r.cat) ?? { lean: [0, 0, 0] as Split3, estab: [0, 0, 0] as Split3 };
    add3(cat.lean, li, readW);
    add3(cat.estab, ei, readW);
    cats.set(r.cat, cat);
    bySource.set(r.sid, (bySource.get(r.sid) ?? 0) + readW);
  }
  out.read = Math.round(out.read * 10) / 10;
  out.lean = { arrived: round3(out.lean.arrived), read: round3(out.lean.read) };
  out.estab = { arrived: round3(out.estab.arrived), read: round3(out.estab.read) };
  const avg = (s: number[]) => (s[2]! > 0 ? { lean: Math.round((s[0]! / s[2]!) * 100) / 100, estab: Math.round((s[1]! / s[2]!) * 100) / 100 } : null);
  out.centre = { arrived: avg(sumA), read: avg(sumR) };
  out.cloud = [...cloud.values()].map((p) => ({ ...p, read: Math.round(p.read * 10) / 10 }));
  out.weeks = weeks.reverse().map((w) => ({ start: w.start, lean: round3(w.lean), estab: round3(w.estab) }));
  out.categories = [...cats.entries()]
    .map(([name, v]) => ({ name, lean: round3(v.lean), estab: round3(v.estab) }))
    .filter((c) => c.lean[0] + c.lean[1] + c.lean[2] >= 1)
    .sort((a, b) => b.lean[0] + b.lean[1] + b.lean[2] - (a.lean[0] + a.lean[1] + a.lean[2]))
    .slice(0, 8);

  // Which sources make up most of each side of your reading.
  const sideTotal = new Map<string, number>();
  const sideOf = (id: string) => {
    const [l, e] = ratings.get(id)!;
    return [leanSide(l), estabSide(e)] as const;
  };
  for (const [id, w] of bySource) for (const side of sideOf(id)) sideTotal.set(side, (sideTotal.get(side) ?? 0) + w);
  for (const side of ['left', 'right', 'anti', 'pro'] as const) {
    const total = sideTotal.get(side) ?? 0;
    if (total < 1) continue;
    const top = [...bySource.entries()]
      .filter(([id, w]) => w > 0 && (sideOf(id) as readonly string[]).includes(side))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 1);
    for (const [id, w] of top) {
      const share = Math.round((w / total) * 100);
      if (share < 15) continue;
      const [l, e] = ratings.get(id)!;
      out.pulls.push({ sourceId: id, name: nameOf.get(id) ?? 'A source', lean: l, estab: e, side, share });
    }
  }

  out.blindSpots = await blindSpots(env, ratings);
  return out;
}

/** Recent stories that only one side has covered. */
async function blindSpots(env: Env, ratings: Map<string, [number, number]>): Promise<BalanceStats['blindSpots']> {
  const stories = await env.DB.prepare(
    `SELECT id, title, last_at FROM stories WHERE last_at >= ? AND sources >= ${3} ORDER BY last_at DESC LIMIT 100`,
  )
    .bind(now() - BLIND_DAYS * DAY)
    .all<{ id: string; title: string | null; last_at: number }>();
  if (!stories.results.length) return [];
  const ids = stories.results.map((s) => s.id);
  const items = await env.DB.prepare(
    `SELECT story_id, source_id, subject FROM items INDEXED BY items_story WHERE story_id IN (${ids.map(() => '?').join(',')}) ORDER BY received_at`,
  )
    .bind(...ids)
    .all<{ story_id: string; source_id: string | null; subject: string }>();
  const byStory = new Map<string, { sources: Set<string>; first: string }>();
  for (const r of items.results) {
    const s = byStory.get(r.story_id) ?? { sources: new Set<string>(), first: r.subject };
    if (r.source_id) s.sources.add(r.source_id);
    byStory.set(r.story_id, s);
  }
  const out: BalanceStats['blindSpots'] = [];
  for (const st of stories.results) {
    const s = byStory.get(st.id);
    if (!s) continue;
    const rated = [...s.sources].map((id) => ratings.get(id)).filter((v): v is [number, number] => Boolean(v));
    const missing = blindSpot(rated);
    if (missing) out.push({ storyId: st.id, title: st.title || s.first, lastAt: st.last_at, missing, sources: rated.length });
    if (out.length >= 10) break;
  }
  return out;
}

// ---------- Routes ----------

const toBool = (v: number | null) => (v === null ? null : v === 1);

export function registerBias(app: App) {
  app.get('/api/bias/settings', async (c) => c.json(await loadBiasSettings(c.env)));

  app.put('/api/bias/settings', async (c) => {
    const input = (await c.req.json().catch(() => null)) as Partial<BiasSettings> | null;
    if (!input || typeof input !== 'object') return c.json({ error: 'bad settings' }, 400);
    const cur = await loadBiasSettings(c.env);
    const next: BiasSettings = {
      enabled: typeof input.enabled === 'boolean' ? input.enabled : cur.enabled,
      articleHints: typeof input.articleHints === 'boolean' ? input.articleHints : cur.articleHints,
      inboxDots: typeof input.inboxDots === 'boolean' ? input.inboxDots : cur.inboxDots,
    };
    await writeJson(c.env, SETTINGS_KEY, next);
    // Switched on: start rating straight away rather than at the next hour.
    if (next.enabled && !cur.enabled) await queueBiasRatings(c.env).catch(() => undefined);
    return c.json(next);
  });

  /** Every rated source, for the dots on inbox rows and the story splits. */
  app.get('/api/bias/sources', async (c) => {
    const settings = await loadBiasSettings(c.env);
    const body: BiasMap = { settings, sources: settings.enabled ? Object.fromEntries(await biasRatings(c.env)) : {} };
    return c.json(body);
  });

  app.get('/api/sources/:id/bias', async (c) => {
    const id = c.req.param('id');
    const [settings, row, arts] = await Promise.all([
      loadBiasSettings(c.env),
      c.env.DB.prepare('SELECT * FROM source_bias WHERE source_id = ?').bind(id).first<BiasRow>(),
      c.env.DB.prepare('SELECT COUNT(*) AS n, AVG(lean) AS lean, AVG(estab) AS estab FROM item_bias WHERE source_id = ? AND wrong = 0')
        .bind(id)
        .first<{ n: number; lean: number | null; estab: number | null }>(),
    ]);
    const use = row ? inUse(row) : null;
    const political = row ? toBool(row.political_you ?? row.political) : null;
    const r2 = (v: number | null | undefined) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
    const body: SourceBiasDetail = {
      settings,
      status: !row ? 'not_rated' : row.due_at !== null ? 'waiting' : row.rated_at !== null ? 'rated' : row.error ? 'failed' : 'not_rated',
      political,
      lean: use?.[0] ?? null,
      estab: use?.[1] ?? null,
      ai:
        row && row.rated_at !== null
          ? {
              political: row.political === 1,
              lean: row.lean,
              estab: row.estab,
              conf: row.conf,
              why: row.why,
              model: row.model,
              posts: row.posts,
              ratedAt: row.rated_at,
            }
          : null,
      you: { political: row ? toBool(row.political_you) : null, lean: row?.lean_you ?? null, estab: row?.estab_you ?? null },
      ref: row?.ref_lean !== null && row?.ref_lean !== undefined ? { lean: row.ref_lean, name: row.ref_name ?? 'AllSides' } : null,
      articles: { n: arts?.n ?? 0, lean: r2(arts?.lean), estab: r2(arts?.estab) },
      error: row?.error ?? null,
    };
    return c.json(body);
  });

  /** Your say on a source. Only the parts sent change; null clears a part back to the PC's. */
  app.put('/api/sources/:id/bias', async (c) => {
    const id = c.req.param('id');
    const input = (await c.req.json().catch(() => null)) as SourceBiasInput | null;
    if (!input || typeof input !== 'object') return c.json({ error: 'bad input' }, 400);
    const sets: string[] = [];
    const binds: unknown[] = [];
    if ('political' in input) {
      sets.push('political_you = ?');
      binds.push(input.political === null || input.political === undefined ? null : input.political ? 1 : 0);
    }
    for (const [key, col] of [
      ['lean', 'lean_you'],
      ['estab', 'estab_you'],
    ] as const) {
      if (!(key in input)) continue;
      const v = input[key];
      if (v !== null && score(v) === null) return c.json({ error: `${key}: 1 to 5, or null` }, 400);
      sets.push(`${col} = ?`);
      binds.push(v === null || v === undefined ? null : score(v));
    }
    if (!sets.length) return c.json({ error: 'nothing to change' }, 400);
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT OR IGNORE INTO source_bias (source_id) VALUES (?)').bind(id),
      c.env.DB.prepare(`UPDATE source_bias SET ${sets.join(', ')} WHERE source_id = ?`).bind(...binds, id),
    ]);
    return c.json({ ok: true });
  });

  /** "Rate again now": back in the PC's queue. */
  app.post('/api/sources/:id/bias/rate', async (c) => {
    const id = c.req.param('id');
    await c.env.DB.prepare(
      `INSERT INTO source_bias (source_id, due_at) VALUES (?1, ?2)
       ON CONFLICT(source_id) DO UPDATE SET due_at = ?2, claimed_at = NULL, attempts = 0, error = NULL`,
    )
      .bind(id, now())
      .run();
    return c.json({ ok: true });
  });

  app.get('/api/items/:id/bias', async (c) => {
    const id = c.req.param('id');
    const s = await loadBiasSettings(c.env);
    if (!s.enabled || !s.articleHints) return c.json(null);
    const row = await c.env.DB.prepare(
      `SELECT ib.lean, ib.estab, ib.why, ib.loaded, ib.model, ib.wrong, sb.political, sb.lean AS s_lean, sb.estab AS s_estab,
         sb.political_you, sb.lean_you, sb.estab_you
       FROM item_bias ib LEFT JOIN source_bias sb ON sb.source_id = ib.source_id WHERE ib.item_id = ?`,
    )
      .bind(id)
      .first<{
        lean: number;
        estab: number;
        why: string | null;
        loaded: string | null;
        model: string | null;
        wrong: number;
        political: number | null;
        s_lean: number | null;
        s_estab: number | null;
        political_you: number | null;
        lean_you: number | null;
        estab_you: number | null;
      }>();
    if (!row) return c.json(null);
    const src = inUse({ political: row.political, lean: row.s_lean, estab: row.s_estab, political_you: row.political_you, lean_you: row.lean_you, estab_you: row.estab_you });
    let loaded: string[] = [];
    try {
      loaded = JSON.parse(row.loaded ?? '[]') as string[];
    } catch {
      // Unreadable: none.
    }
    const body: ItemBiasHint = {
      lean: row.lean,
      estab: row.estab,
      why: row.why,
      loaded: Array.isArray(loaded) ? loaded.filter((x) => typeof x === 'string') : [],
      tilt: src ? { lean: row.lean - src[0], estab: row.estab - src[1] } : { lean: null, estab: null },
      wrong: row.wrong === 1,
      model: row.model,
    };
    return c.json(body);
  });

  /** "Not right": the hint stays hidden (and out of the source's article average). */
  app.post('/api/items/:id/bias/wrong', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { wrong?: unknown } | null;
    if (typeof input?.wrong !== 'boolean') return c.json({ error: 'wrong: true or false' }, 400);
    await c.env.DB.prepare('UPDATE item_bias SET wrong = ? WHERE item_id = ?').bind(input.wrong ? 1 : 0, c.req.param('id')).run();
    return c.json({ ok: true });
  });

  app.get('/api/stats/balance', async (c) => {
    const d = Number(c.req.query('days') ?? 30) as BalanceDays;
    const days = BALANCE_DAYS.includes(d) ? d : 30;
    return c.json(await balanceStats(c.env, days));
  });

  // ---------- The PC ----------

  app.post('/api/helper/bias/claim', async (c) => {
    const input = (await c.req.json().catch(() => ({}))) as { max?: number };
    const max = Math.min(Math.max(Number(input.max) || 2, 1), 5);
    if (!(await loadBiasSettings(c.env)).enabled) return c.json({ jobs: [] });
    const t = now();
    const due = await c.env.DB.prepare(
      `SELECT source_id FROM source_bias INDEXED BY source_bias_due WHERE due_at IS NOT NULL AND (claimed_at IS NULL OR claimed_at < ?)
       ORDER BY due_at LIMIT ?`,
    )
      .bind(t - CLAIM_MS, max)
      .all<{ source_id: string }>();
    const jobs: BiasSourceJob[] = [];
    for (const { source_id } of due.results) {
      await c.env.DB.prepare('UPDATE source_bias SET claimed_at = ?, attempts = attempts + 1 WHERE source_id = ?').bind(t, source_id).run();
      const [src, posts] = await Promise.all([
        c.env.DB.prepare('SELECT name, url, feed_url FROM sources WHERE id = ?').bind(source_id).first<{ name: string; url: string | null; feed_url: string | null }>(),
        c.env.DB.prepare(
          `SELECT subject, summary FROM items INDEXED BY items_source WHERE source_id = ? AND status != 'dropped' AND ai_status = 'done'
           ORDER BY received_at DESC LIMIT ${POSTS}`,
        )
          .bind(source_id)
          .all<{ subject: string; summary: string | null }>(),
      ]);
      if (!src) {
        await c.env.DB.prepare('DELETE FROM source_bias WHERE source_id = ?').bind(source_id).run();
        continue;
      }
      jobs.push({
        sourceId: source_id,
        name: src.name,
        url: src.url ?? src.feed_url,
        prompt: SOURCE_PROMPT,
        posts: posts.results.map((p) => ({ subject: p.subject.slice(0, 200), summary: p.summary ? p.summary.slice(0, 400) : null })),
      });
    }
    return c.json({ jobs });
  });

  app.post('/api/helper/bias/result', async (c) => {
    const r = (await c.req.json().catch(() => null)) as BiasSourceResult | null;
    if (!r?.sourceId || !r.model || !r.provider) return c.json({ error: 'bad result' }, 400);
    const t = now();
    const lean = score(r.lean);
    const estab = score(r.estab);
    const ok = r.ok && typeof r.political === 'boolean' && (!r.political || (lean !== null && estab !== null));
    const error = ok ? null : String(r.error || 'The model returned an unusable answer').slice(0, 300);
    const seconds = Number.isFinite(r.seconds) ? Math.round(r.seconds * 10) / 10 : null;
    const watts = Number.isFinite(r.watts) && r.watts! > 0 ? Math.round(r.watts!) : null;
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO bias_runs (id, source_id, provider, model, seconds, watts, ok, error, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(
        newId(),
        r.sourceId,
        String(r.provider).slice(0, 40),
        String(r.model).slice(0, 120),
        seconds,
        watts,
        ok ? 1 : 0,
        error,
        t,
      ),
      ok
        ? c.env.DB.prepare(
            `UPDATE source_bias SET political = ?, lean = ?, estab = ?, conf = ?, why = ?, model = ?, posts = ?, rated_at = ?,
               due_at = NULL, claimed_at = NULL, attempts = 0, error = NULL WHERE source_id = ?`,
          ).bind(
            r.political ? 1 : 0,
            r.political ? lean : null,
            r.political ? estab : null,
            ['high', 'medium', 'low'].includes(String(r.conf)) ? r.conf : null,
            typeof r.why === 'string' ? r.why.trim().slice(0, 300) : null,
            String(r.model).slice(0, 120),
            Number.isFinite(r.posts) ? r.posts : null,
            t,
            r.sourceId,
          )
        : c.env.DB.prepare(
            `UPDATE source_bias SET claimed_at = NULL, error = ?, due_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN NULL ELSE due_at END WHERE source_id = ?`,
          ).bind(error, r.sourceId),
    ]);
    return c.json({ ok });
  });
}
