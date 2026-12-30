// Expiring news. The PC's summary step also says whether an article is news or
// information (or that it isn't sure). Unread news leaves the inbox by itself some
// days after it came in and is marked Expired, not Read: archived with no read date,
// and its own list to put anything back from. Information never expires, nor does
// anything you have shown you want (holdOf below), checked again at the moment it
// comes due. In Practice nothing leaves; the app only notes what would have, and
// counts how many of those you went on to open.
//
// Reads and writes stay small: a label is one row, only news gets a clock, and the
// nightly pass reads just the rows that are due through a partial index.

import type { Hono } from 'hono';
import {
  EXPIRY_PUT_BACK_OFFER,
  NEWS_KINDS,
  PICK_RULES,
  type AiOutput,
  type AppSettings,
  type ExpiredList,
  type ExpiringTonight,
  type ExpiryAction,
  type ExpiryHold,
  type ExpiryInfo,
  type ExpiryOverview,
  type ItemSummary,
  type NewsKind,
} from '@newsletterapp/shared';
import { readJson, writeJson } from './ai';
import { isSavedPages } from './db';
import type { AppVariables, Env } from './env';
import { dayKey } from './digest';
import { headlineOnly, oftenReadInFull, sourceHabits, type SourceHabit } from './habits';
import { chunks, now } from './ids';
import { dayStart, shiftDay } from './reading';
import { loadSettings } from './settings';

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** News leaves in the small hours, so nothing goes while you're reading. */
const NIGHT_HOUR = 3;
/** The hours (local) the nightly pass may run in: three tries, in case one fails. */
const NIGHT_HOURS = [3, 4, 5];
const PASS_MAX = 600;
const LIST_PAGE = 50;

// ---------- The label ----------

/** Added to the summary prompt. "unsure" is the safe answer: it never expires. */
const NEWS_RULES = `

News or information: also fill in this field of the JSON.
"news_or_information": judge by the kind of piece it is, not by how recent its subject is.
"information" when it will still be worth reading in a month: a guide or how-to, an explanation, analysis, an essay or opinion with a lasting point, lessons learned or a look back, someone's own account of using or trying something, research findings, a map, chart or data story, an interview, a review, a story or a comic. It stays "information" when it is about something recent or was prompted by an event.
"news" when its main purpose is to report something that has just happened or is about to (an announcement, a launch, a deal, a price or share move, a result, an outage, who said what, a round-up of headlines), so it will be out of date in a week or two.
"unsure" when it has a good part of both, or you can't tell. If in doubt choose "unsure" rather than "news".`;

const CORRECTIONS = 8;

/** The label's rules, with your latest corrections as examples. Read once per batch of summaries. */
export async function newsRules(env: Env): Promise<string> {
  const rows = await env.DB.prepare(
    `SELECT e.you, items.subject FROM item_expiry e INDEXED BY item_expiry_you JOIN items ON items.id = e.item_id
     WHERE e.you IS NOT NULL AND e.you IN ('news', 'information') ORDER BY e.at DESC LIMIT ${CORRECTIONS * 2}`,
  ).all<{ you: string; subject: string | null }>();
  const said = (you: string) =>
    rows.results
      .filter((r) => r.you === you && r.subject)
      .slice(0, CORRECTIONS)
      .map((r) => `"${r.subject!.replace(/\s+/g, ' ').replace(/"/g, "'").trim().slice(0, 120)}"`)
      .join('; ');
  const info = said('information');
  const news = said('news');
  return (
    NEWS_RULES +
    (info ? `\nThe reader has said these headlines were information, not news: ${info}.` : '') +
    (news ? `\nThe reader has said these headlines were news, not information: ${news}.` : '')
  );
}

export const cleanNewsKind = (v: unknown): NewsKind | null => NEWS_KINDS.find((k) => k === (typeof v === 'string' ? v.trim().toLowerCase() : v)) ?? null;

/** The small hours of the next night after `at`, by your clock: when a wait starts and when news leaves. */
export function nextNight(at: number, timezone: string): number {
  const day = dayKey(at, timezone);
  const night = dayStart(day, timezone) + NIGHT_HOUR * HOUR;
  return at < night ? night : dayStart(shiftDay(day, -1), timezone) + NIGHT_HOUR * HOUR;
}

/** When an article's wait starts: the night after it came in, but never so long ago that it would leave without a day's notice. */
function clockFor(arrived: number, settings: AppSettings, at: number): number {
  return Math.max(nextNight(arrived, settings.timezone), nextNight(at, settings.timezone) - (settings.expiry.days - 1) * DAY);
}

export interface LabelItem {
  id: string;
  kind: string;
  status: string;
  received_at: number;
  created_at: number;
  read_at: number | null;
}

/** Records the PC's label with a finished summary, in the same batch. Your own say, and one already dealt with, stay as they are. */
export function labelStatements(env: Env, item: LabelItem, output: AiOutput, settings: AppSettings, at = now()): D1PreparedStatement[] {
  const kind = cleanNewsKind(output.news_or_information);
  if (!kind || item.kind === 'ai') return [];
  const waits = kind === 'news' && item.status === 'inbox' && item.read_at === null && !(output.advert && settings.adverts === 'move');
  const clock = waits ? clockFor(Math.max(item.received_at, item.created_at), settings, at) : null;
  return [
    env.DB.prepare(
      `INSERT INTO item_expiry (item_id, kind, rule, at, clock_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(item_id) DO UPDATE SET kind = ?2, rule = ?3, at = ?4,
         clock_at = CASE WHEN you IS NOT NULL OR outcome IS NOT NULL THEN clock_at ELSE ?5 END`,
    ).bind(item.id, kind, PICK_RULES.news, at, clock),
  ];
}

// ---------- What never expires ----------

interface ExpiryRow {
  item_id: string;
  kind: string | null;
  you: string | null;
  clock_at: number | null;
  outcome: string | null;
  why: string | null;
  gone_at: number | null;
}

interface Facts {
  id: string;
  status: string;
  read_at: number | null;
  saved_at: number | null;
  interesting_at: number | null;
  highlight_count: number | null;
  likely: number | null;
  score: number | null;
  source_id: string | null;
  source_kind: string | null;
  source_url: string | null;
  source_catchup: string | null;
  source_expires: string | null;
  followed_at: number | null;
  tagged: number;
  returns: number;
}

/** What the protections go by, for these articles (a handful of rows each, all by key). */
async function loadFacts(env: Env, ids: string[]): Promise<Map<string, Facts>> {
  const out = new Map<string, Facts>();
  for (const part of chunks(ids)) {
    const rows = await env.DB.prepare(
      `SELECT items.id, items.status, items.read_at, items.saved_at, items.interesting_at, items.highlight_count, items.likely, items.score, items.source_id,
         sources.kind AS source_kind, sources.url AS source_url, sources.catchup AS source_catchup, sources.expires AS source_expires, stories.followed_at,
         EXISTS (SELECT 1 FROM tag_edits WHERE tag_edits.item_id = items.id AND tag_edits.action = 'add') AS tagged,
         EXISTS (SELECT 1 FROM item_returns WHERE item_returns.item_id = items.id AND item_returns.due_at IS NOT NULL) AS returns
       FROM items LEFT JOIN sources ON sources.id = items.source_id LEFT JOIN stories ON stories.id = items.story_id
       WHERE items.id IN (${part.map(() => '?').join(',')})`,
    )
      .bind(...part)
      .all<Facts>();
    for (const r of rows.results) out.set(r.id, r);
  }
  return out;
}

/** The one place that says what stays: anything you marked, follow, usually read, or are likely to. */
export function holdOf(f: Facts, habit: SourceHabit | undefined): ExpiryHold | null {
  if (f.saved_at) return 'saved';
  if (f.interesting_at) return 'starred';
  if (f.highlight_count) return 'highlighted';
  if (f.tagged) return 'tagged';
  if (f.returns) return 'returns';
  if (f.source_kind && isSavedPages({ kind: f.source_kind, url: f.source_url })) return 'added';
  if (f.source_expires === 'never') return 'source_never';
  if (f.source_catchup === 'keep') return 'source_keep';
  if (f.followed_at) return 'story';
  // From a source you only ever skim (Techmeme) a Likely flag doesn't mean you'll read it: it can expire,
  // but leads the last-day line.
  if (f.likely === 1 && !headlineOnly(habit)) return 'likely';
  if (oftenReadInFull(habit)) return 'source_read';
  return null;
}

const HOLDS = new Set<string>(['saved', 'starred', 'highlighted', 'tagged', 'returns', 'added', 'source_never', 'source_keep', 'story', 'likely', 'source_read']);

function infoOf(row: ExpiryRow, f: Facts | undefined, habit: SourceHabit | undefined, settings: AppSettings): ExpiryInfo {
  const yours = row.you === 'news' || row.you === 'information' ? row.you : null;
  const kind = yours ?? cleanNewsKind(row.kind) ?? 'unsure';
  const hold: ExpiryHold | null =
    row.you === 'keep' ? 'you' : kind !== 'news' ? kind : row.outcome === 'held' && row.why && HOLDS.has(row.why) ? (row.why as ExpiryHold) : f ? holdOf(f, habit) : null;
  const { mode, days } = settings.expiry;
  return {
    kind,
    by: yours ? 'you' : 'pc',
    leavesAt: hold || row.clock_at === null || mode === 'off' ? null : row.clock_at + days * DAY,
    hold,
    goneAt: row.gone_at,
    outcome: row.outcome === 'expired' || row.outcome === 'practice' || row.outcome === 'back' ? row.outcome : null,
    practice: mode === 'practice',
  };
}

const ROW_COLUMNS = 'item_id, kind, you, clock_at, outcome, why, gone_at';
/** Inbox rows say so only this long before (their own clock decides between tonight and tomorrow). */
const TAG_WINDOW = 54 * HOUR;

/**
 * Fills in each article's news label and dates. On lists only unread news in its last
 * two days gets one (one read a row, a few more for those); `single` always does.
 */
export async function attachExpiry(env: Env, items: ItemSummary[], single = false): Promise<void> {
  const settings = await loadSettings(env);
  const at = now();
  const wanted = single ? items : settings.expiry.mode === 'off' ? [] : items.filter((i) => !i.readAt && i.status === 'inbox');
  if (!wanted.length) return;
  const rows = new Map<string, ExpiryRow>();
  for (const part of chunks(wanted.map((i) => i.id))) {
    const r = await env.DB.prepare(`SELECT ${ROW_COLUMNS} FROM item_expiry WHERE item_id IN (${part.map(() => '?').join(',')})`)
      .bind(...part)
      .all<ExpiryRow>();
    for (const row of r.results) if (single || (row.clock_at !== null && row.clock_at + settings.expiry.days * DAY <= at + TAG_WINDOW)) rows.set(row.item_id, row);
  }
  if (!rows.size) return;
  const waiting = [...rows.values()].filter((r) => r.clock_at !== null).map((r) => r.item_id);
  const [facts, habits] = waiting.length ? await Promise.all([loadFacts(env, waiting), sourceHabits(env)]) : [new Map<string, Facts>(), new Map<string, SourceHabit>()];
  for (const item of wanted) {
    const row = rows.get(item.id);
    if (!row) continue;
    const info = infoOf(row, facts.get(item.id), item.sourceId ? habits.get(item.sourceId) : undefined, settings);
    if (single || info.leavesAt !== null) item.expiry = info;
  }
}

/** Unread news going tonight (`nights` 0) or by tomorrow night (1), closest to what you read first: Likely interesting, then the Top score. */
export async function leavingSoon(env: Env, nights: 0 | 1, at = now()): Promise<Facts[]> {
  const settings = await loadSettings(env);
  const { mode, days } = settings.expiry;
  if (mode === 'off') return [];
  const due = await env.DB.prepare('SELECT item_id FROM item_expiry INDEXED BY item_expiry_clock WHERE clock_at IS NOT NULL AND clock_at <= ? LIMIT 500')
    .bind(nextNight(at, settings.timezone) + nights * DAY + HOUR - days * DAY)
    .all<{ item_id: string }>();
  if (!due.results.length) return [];
  const [facts, habits] = await Promise.all([
    loadFacts(
      env,
      due.results.map((r) => r.item_id),
    ),
    sourceHabits(env, at),
  ]);
  return [...facts.values()]
    .filter((f) => f.status === 'inbox' && f.read_at === null && !holdOf(f, f.source_id ? habits.get(f.source_id) : undefined))
    .sort((a, b) => Number(b.likely === 1) - Number(a.likely === 1) || (b.score ?? 0) - (a.score ?? 0));
}

// ---------- The nightly pass ----------

const list = (ids: string[]) => ids.map(() => '?').join(',');

/** Moves unread articles to Expired. The row only says so where the item really left, in case you opened one meanwhile. */
async function expire(env: Env, ids: string[], at: number, why: 'you' | null = null): Promise<void> {
  for (const part of chunks(ids)) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE items SET status = 'archived', archived_at = ? WHERE id IN (${list(part)}) AND status = 'inbox' AND read_at IS NULL AND saved_at IS NULL AND interesting_at IS NULL`,
      ).bind(at, ...part),
      env.DB.prepare(
        `UPDATE item_expiry SET outcome = 'expired', why = ?, gone_at = ?, clock_at = NULL
         WHERE item_id IN (${list(part)}) AND EXISTS (SELECT 1 FROM items WHERE items.id = item_expiry.item_id AND items.status = 'archived' AND items.archived_at = ?)`,
      ).bind(why, at, ...part, at),
    ]);
  }
}

interface State {
  practiceSince: number;
}
const STATE = 'expiry_state';

/** Runs hourly but works only in the small hours: deals with the news that has come due. */
export async function runExpiry(env: Env, at = now()): Promise<{ expired: number; practice: number; held: number; done: number } | null> {
  const settings = await loadSettings(env);
  const { mode, days } = settings.expiry;
  if (mode === 'off') return null;
  const hour = Math.floor((at - dayStart(dayKey(at, settings.timezone), settings.timezone)) / HOUR);
  if (!NIGHT_HOURS.includes(hour)) return null;
  if (mode === 'practice' && !(await readJson<State>(env, STATE))) await writeJson(env, STATE, { practiceSince: at } satisfies State);
  const due = await env.DB.prepare('SELECT item_id FROM item_expiry INDEXED BY item_expiry_clock WHERE clock_at IS NOT NULL AND clock_at <= ? ORDER BY clock_at LIMIT ?')
    .bind(at - days * DAY, PASS_MAX)
    .all<{ item_id: string }>();
  const out = { expired: 0, practice: 0, held: 0, done: 0 };
  if (!due.results.length) return out;
  const ids = due.results.map((r) => r.item_id);
  const [facts, habits] = await Promise.all([loadFacts(env, ids), sourceHabits(env, at)]);
  const done: string[] = [];
  const go: string[] = [];
  const held = new Map<ExpiryHold, string[]>();
  for (const id of ids) {
    const f = facts.get(id);
    if (!f || f.status !== 'inbox' || f.read_at !== null) {
      done.push(id);
      continue;
    }
    const hold = holdOf(f, f.source_id ? habits.get(f.source_id) : undefined);
    if (hold) held.set(hold, [...(held.get(hold) ?? []), id]);
    else go.push(id);
  }
  const stmts: D1PreparedStatement[] = [];
  const settle = (rows: string[], outcome: string, why: string | null, gone: number | null) => {
    for (const part of chunks(rows))
      stmts.push(env.DB.prepare(`UPDATE item_expiry SET outcome = ?, why = ?, gone_at = ?, clock_at = NULL WHERE item_id IN (${list(part)})`).bind(outcome, why, gone, ...part));
  };
  settle(done, 'done', null, null);
  for (const [why, rows] of held) settle(rows, 'held', why, null);
  if (mode === 'practice') settle(go, 'practice', null, at);
  if (stmts.length) await env.DB.batch(stmts);
  if (mode === 'on') await expire(env, go, at);
  return { expired: mode === 'on' ? go.length : 0, practice: mode === 'practice' ? go.length : 0, held: ids.length - done.length - go.length, done: done.length };
}

/** After Settings are saved: a practice run starts afresh, and news that came due while it was off isn't swept out in one go. */
export async function expirySettingsChanged(env: Env, before: AppSettings, after: AppSettings): Promise<void> {
  const was = before.expiry.mode;
  const is = after.expiry.mode;
  if (was === is) return;
  if (is === 'practice') await writeJson(env, STATE, { practiceSince: now() } satisfies State);
  if (was === 'off')
    await env.DB.prepare("UPDATE item_expiry SET outcome = 'off', clock_at = NULL WHERE clock_at IS NOT NULL AND clock_at <= ?")
      .bind(now() - after.expiry.days * DAY)
      .run();
}

// ---------- Your say ----------

/** Out of Expired and back in the inbox, for good. */
export async function putBack(env: Env, id: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE items SET status = 'inbox', archived_at = NULL WHERE id = ?1 AND status = 'archived'
         AND EXISTS (SELECT 1 FROM item_expiry WHERE item_id = ?1 AND outcome = 'expired')`,
    ).bind(id),
    env.DB.prepare("UPDATE item_expiry SET outcome = 'back', clock_at = NULL WHERE item_id = ? AND outcome = 'expired'").bind(id),
  ]);
}

/** Opened, saved, starred or kept after it left, or would have: one the rules got wrong. */
const WANTED = `(e.you IN ('keep', 'information') OR (items.read_via = 'reader' AND items.read_at > e.gone_at) OR COALESCE(items.saved_at, 0) > e.gone_at OR COALESCE(items.interesting_at, 0) > e.gone_at)`;

const setYou = (env: Env, id: string, you: 'keep' | 'information' | 'news', clock: number | null, at: number) =>
  env.DB.prepare(
    `INSERT INTO item_expiry (item_id, kind, rule, you, at, clock_at) VALUES (?1, NULL, ?2, ?3, ?4, ?5)
     ON CONFLICT(item_id) DO UPDATE SET you = ?3, at = ?4, clock_at = ?5, why = NULL,
       gone_at = CASE WHEN outcome = 'practice' AND ?3 != 'news' THEN gone_at END, outcome = CASE WHEN outcome = 'practice' AND ?3 != 'news' THEN outcome END`,
  ).bind(id, PICK_RULES.news, you, at, clock);

const ACTIONS: ExpiryAction[] = ['keep', 'information', 'news', 'go', 'back', 'undo'];

export function registerExpiry(app: App, loadItem: (env: Env, id: string) => Promise<ItemSummary | null>, loadItems: (env: Env, ids: string[]) => Promise<ItemSummary[]>) {
  /** The choices on an article's tag. Putting one back also says when it's time to offer never expiring its source. */
  app.post('/api/items/:id/expiry', async (c) => {
    const id = c.req.param('id');
    const input = (await c.req.json().catch(() => null)) as { action?: unknown } | null;
    const action = ACTIONS.find((a) => a === input?.action);
    if (!action) return c.json({ error: `action: ${ACTIONS.join(', ')}` }, 400);
    const [item, settings] = await Promise.all([
      c.env.DB.prepare('SELECT id, kind, status, received_at, created_at, read_at, source_id FROM items WHERE id = ?').bind(id).first<LabelItem & { source_id: string | null }>(),
      loadSettings(c.env),
    ]);
    if (!item) return c.json({ error: 'not found' }, 404);
    const at = now();
    const clock = clockFor(Math.max(item.received_at, item.created_at), settings, at);
    const unread = c.env.DB.prepare('UPDATE items SET read_at = NULL, read_via = NULL, read_device = NULL WHERE id = ? AND read_at IS NOT NULL').bind(id);
    let offer: { sourceId: string; name: string; count: number } | null = null;
    if (action === 'keep') await c.env.DB.batch([setYou(c.env, id, 'keep', null, at), unread]);
    else if (action === 'information') await setYou(c.env, id, 'information', null, at).run();
    else if (action === 'news') await setYou(c.env, id, 'news', clock, at).run();
    else if (action === 'go') {
      // From the reader it was marked read by opening it: letting it go unread is the point, so that goes.
      await c.env.DB.batch([
        c.env.DB.prepare(
          "UPDATE items SET status = 'archived', archived_at = ?, read_at = NULL, read_via = NULL, read_device = NULL WHERE id = ? AND status IN ('inbox', 'archived')",
        ).bind(at, id),
        c.env.DB.prepare(
          `INSERT INTO item_expiry (item_id, kind, rule, at, outcome, why, gone_at) VALUES (?1, NULL, ?2, ?3, 'expired', 'you', ?3)
           ON CONFLICT(item_id) DO UPDATE SET outcome = 'expired', why = 'you', gone_at = ?3, clock_at = NULL`,
        ).bind(id, PICK_RULES.news, at),
      ]);
    } else if (action === 'back') {
      await putBack(c.env, id);
      if (item.source_id) {
        const n = await c.env.DB.prepare(
          `SELECT COUNT(*) AS n, MAX(sources.name) AS name, MAX(sources.expires) AS expires
           FROM item_expiry e INDEXED BY item_expiry_back CROSS JOIN items ON items.id = e.item_id CROSS JOIN sources ON sources.id = items.source_id
           WHERE e.outcome = 'back' AND items.source_id = ?`,
        )
          .bind(item.source_id)
          .first<{ n: number; name: string | null; expires: string | null }>();
        if (n?.n && n.n % EXPIRY_PUT_BACK_OFFER === 0 && n.expires !== 'never') offer = { sourceId: item.source_id, name: n.name ?? 'this source', count: n.n };
      }
    } else {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `UPDATE items SET status = 'inbox', archived_at = NULL WHERE id = ?1 AND status = 'archived' AND EXISTS (SELECT 1 FROM item_expiry WHERE item_id = ?1 AND outcome = 'expired')`,
        ).bind(id),
        c.env.DB.prepare(
          `UPDATE item_expiry SET you = NULL, outcome = NULL, why = NULL, gone_at = NULL, clock_at = CASE WHEN kind = 'news' THEN ? END WHERE item_id = ?`,
        ).bind(clock, id),
      ]);
    }
    const fresh = await loadItem(c.env, id);
    if (fresh) await attachExpiry(c.env, [fresh], true);
    return c.json({ item: fresh, offer });
  });

  // ---------- The inbox's last-day line, the Expired list and Settings ----------

  app.get('/api/expiry/tonight', async (c) => {
    const settings = await loadSettings(c.env);
    const { mode, headsUp } = settings.expiry;
    const none: ExpiringTonight = { count: 0, practice: mode === 'practice', top: [] };
    if (mode === 'off' || !headsUp) return c.json(none);
    const leaving = await leavingSoon(c.env, 0);
    if (!leaving.length) return c.json(none);
    const ids = leaving.slice(0, 5).map((f) => f.id);
    const items = await loadItems(c.env, ids);
    const byId = new Map(items.map((i) => [i.id, i]));
    return c.json({ ...none, count: leaving.length, top: ids.map((id) => byId.get(id)).filter((i): i is ItemSummary => !!i) } satisfies ExpiringTonight);
  });

  /** ?what=expired (left the inbox) or misses (would have left, or did, but you wanted it). */
  app.get('/api/expiry/list', async (c) => {
    const misses = c.req.query('what') === 'misses';
    const offset = Math.min(Math.max(Number(c.req.query('offset') ?? 0) || 0, 0), 5000);
    const rows = await c.env.DB.prepare(
      `SELECT e.item_id, e.gone_at, ${WANTED} AS wanted FROM item_expiry e INDEXED BY item_expiry_gone JOIN items ON items.id = e.item_id
       WHERE e.gone_at IS NOT NULL AND items.status != 'dropped' AND ${misses ? `(e.outcome = 'back' OR ${WANTED})` : "e.outcome = 'expired'"}
       ORDER BY e.gone_at DESC, e.item_id LIMIT ? OFFSET ?`,
    )
      .bind(LIST_PAGE + 1, offset)
      .all<{ item_id: string; gone_at: number; wanted: number }>();
    const page = rows.results.slice(0, LIST_PAGE);
    const items = await loadItems(
      c.env,
      page.map((r) => r.item_id),
    );
    const byId = new Map(items.map((i) => [i.id, i]));
    return c.json({
      entries: page.flatMap((r) => {
        const item = byId.get(r.item_id);
        return item ? [{ item, goneAt: r.gone_at, wanted: r.wanted === 1 }] : [];
      }),
      next: rows.results.length > LIST_PAGE ? offset + LIST_PAGE : null,
    } satisfies ExpiredList);
  });

  app.get('/api/expiry', async (c) => {
    const at = now();
    const week = at - 7 * DAY;
    const [settings, state] = await Promise.all([loadSettings(c.env), readJson<State>(c.env, STATE)]);
    const since = Math.max(state?.practiceSince ?? at, at - 60 * DAY);
    const [gone, labels, old, never] = await c.env.DB.batch([
      c.env.DB.prepare(
        `SELECT SUM(e.outcome = 'practice' AND e.gone_at >= ?1) AS gone, SUM(e.outcome = 'practice' AND e.gone_at >= ?1 AND ${WANTED}) AS wanted,
           SUM(e.outcome = 'practice' AND items.status = 'inbox' AND items.read_at IS NULL) AS still,
           SUM(e.outcome IN ('expired', 'back') AND e.gone_at >= ?2) AS expired, SUM(e.outcome = 'back' AND e.gone_at >= ?2) AS back
         FROM item_expiry e INDEXED BY item_expiry_gone JOIN items ON items.id = e.item_id WHERE e.gone_at IS NOT NULL AND e.gone_at >= ?3`,
      ).bind(since, week, Math.min(since, week)),
      c.env.DB.prepare('SELECT kind, COUNT(*) AS n FROM item_expiry INDEXED BY item_expiry_at WHERE at >= ? AND kind IS NOT NULL GROUP BY kind').bind(week),
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n FROM items INDEXED BY items_inbox_read WHERE status = 'inbox' AND read_at IS NULL AND ai_status = 'done' AND kind != 'ai'
           AND NOT EXISTS (SELECT 1 FROM item_expiry WHERE item_expiry.item_id = items.id)`,
      ),
      c.env.DB.prepare("SELECT id, name FROM sources WHERE expires = 'never' ORDER BY name"),
    ]);
    const g = ((gone?.results ?? [])[0] ?? {}) as Record<string, number | null>;
    const byKind = new Map(((labels?.results ?? []) as { kind: string; n: number }[]).map((r) => [r.kind, r.n]));
    return c.json({
      settings: settings.expiry,
      practiceSince: state?.practiceSince ?? null,
      practice: { gone: g.gone ?? 0, wanted: g.wanted ?? 0, stillUnread: g.still ?? 0 },
      week: { expired: g.expired ?? 0, back: g.back ?? 0 },
      labels: { news: byKind.get('news') ?? 0, information: byKind.get('information') ?? 0, unsure: byKind.get('unsure') ?? 0 },
      unlabelled: ((old?.results ?? [])[0] as { n?: number } | undefined)?.n ?? 0,
      neverSources: (never?.results ?? []) as { id: string; name: string }[],
    } satisfies ExpiryOverview);
  });

  /** After switching it on: what the practice run would have let go, and is still unread, goes too (protections checked again). */
  app.post('/api/expiry/let-go', async (c) => {
    const settings = await loadSettings(c.env);
    if (settings.expiry.mode !== 'on') return c.json({ error: 'Switch expiring news on first' }, 400);
    const at = now();
    const rows = await c.env.DB.prepare(
      `SELECT e.item_id FROM item_expiry e INDEXED BY item_expiry_gone JOIN items ON items.id = e.item_id
       WHERE e.gone_at IS NOT NULL AND e.gone_at >= ? AND e.outcome = 'practice' AND COALESCE(e.you, 'news') = 'news' AND items.status = 'inbox' AND items.read_at IS NULL LIMIT ${PASS_MAX}`,
    )
      .bind(at - 60 * DAY)
      .all<{ item_id: string }>();
    const [facts, habits] = await Promise.all([
      loadFacts(
        c.env,
        rows.results.map((r) => r.item_id),
      ),
      sourceHabits(c.env),
    ]);
    const go = [...facts.values()].filter((f) => !holdOf(f, f.source_id ? habits.get(f.source_id) : undefined)).map((f) => f.id);
    await expire(c.env, go, at);
    return c.json({ expired: go.length });
  });

  /** Unread articles summarised before labels existed go back to the PC once, so their news can expire too. */
  app.post('/api/expiry/label-old', async (c) => {
    const r = await c.env.DB.prepare(
      `UPDATE items SET ai_status = 'pending', ai_attempts = 0, ai_error = NULL, ai_queued_at = ?
       WHERE id IN (SELECT id FROM items INDEXED BY items_inbox_read WHERE status = 'inbox' AND read_at IS NULL AND ai_status = 'done' AND kind != 'ai'
         AND NOT EXISTS (SELECT 1 FROM item_expiry WHERE item_expiry.item_id = items.id))`,
    )
      .bind(now())
      .run();
    return c.json({ queued: r.meta.changes ?? 0 });
  });
}
