import type {
  CatchUp,
  CatchUpBanner,
  CatchUpFirst,
  CatchUpItem,
  CatchUpJob,
  CatchUpJobItem,
  CatchUpLevel,
  CatchUpListItem,
  CatchUpResult,
  CatchUpSettings,
  CatchUpSourceSuggestion,
  CatchUpTagSuggestion,
  CatchUpTheme,
  CatchUpThemeRef,
} from '@newsletterapp/shared';
import { CATCH_UP_FIRST, CATCH_UP_SOURCE_DAYS, CATCH_UP_SOURCE_MIN, THEME_TAG_DAYS, THEME_TAG_MORNINGS, tagKey } from '@newsletterapp/shared';
import type { Hono } from 'hono';
import { deviceOf, markRead } from './api';
import { isSavedPages, parseList, storyTitle } from './db';
import { levelSql } from './depth';
import { headlineOnly, oftenReadInFull, sourceHabits, type SourceHabit } from './habits';
import { localHour } from './digest';
import type { AppVariables, Env } from './env';
import { newId, now } from './ids';
import { rankKey } from './key';
import { addTagToItems } from './my-tags';
import { pickStatements } from './picks';
import { loadSettings } from './settings';

// Morning catch-up: a start-of-day review of what came in since the last
// catch-up you finished, for the many items you would only skim and mark read. The hourly cron
// builds one at the morning hour (or after a long break with a big pile): the
// Worker picks the unread items, keeps the likely reads out (followed stories,
// Likely interesting, sources you usually read in full, saved pages), puts
// adverts and Probably not for you in a Probably skip pile, and groups the
// rest by category so the page works straight away. The PC then makes fresh
// themes from the embeddings and tags, names them, and writes one overview
// paragraph from the summaries it already has.
//
// Each item carries the lowest dial level that takes it in (Light 1, Normal 2,
// Deep 3, never 0), so the dial on the page re-cuts the catch-up at once.
// Cleared items are marked read with read_via 'catchup' (or Not interested
// from the Probably skip pile), so Source value counts them as skipped.

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LEASE_MS = 20 * 60_000;
const MAX_ATTEMPTS = 3;
/** Most items one catch-up holds (newest first). */
const MAX_ITEMS = 400;

interface Row {
  id: string;
  built_at: number;
  from_at: number;
  to_at: number;
  pack: string;
  written: string | null;
  status: CatchUp['status'];
  claimed_at: number | null;
  attempts: number;
  error: string | null;
  done_at: number | null;
  cleared: number;
  not_interested: number;
}

interface Pack {
  items: CatchUpItem[];
  /** Grouped by category: shown until the PC's themes arrive, and if it can't make them. */
  fallback: CatchUpTheme[];
  /** Pulled out of their theme with Keep. */
  kept?: string[];
  /** Worth reading first (shown at the top until read or skipped). */
  first?: CatchUpFirst[];
  /** Sources to offer as "always keep in inbox" (worked out when it was built). */
  sourceSuggestions?: CatchUpSourceSuggestion[];
}

interface Written {
  overview?: string;
  themes?: CatchUpTheme[];
  model?: string;
}

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The summary's opening sentence or two, else the preview line. */
function lineOf(summary: string | null, preheader: string | null): string | null {
  const s = (summary ?? '').replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim();
  if (s) {
    const m = /^(.{40,200}?[.!?])(\s|$)/.exec(s);
    return clip(m?.[1] ?? s, 200);
  }
  return preheader ? clip(preheader, 200) : null;
}

// ---------- Your last visit ----------

/**
 * When you last used the app: the latest time anything was marked read. Two
 * index seeks (the inbox and archive keep their own read_at order).
 */
export async function lastVisit(env: Env): Promise<number> {
  const rows = await env.DB.batch([
    env.DB.prepare("SELECT MAX(read_at) AS at FROM items WHERE status = 'inbox'"),
    env.DB.prepare("SELECT MAX(read_at) AS at FROM items WHERE status = 'archived'"),
  ]);
  const at = Math.max(...rows.map((r) => Number((r.results[0] as { at?: number | null } | undefined)?.at ?? 0)));
  return at > 0 ? at : now() - DAY;
}

/** A catch-up never reaches further back than this, so a long gap can't make it read the whole inbox. */
const MAX_BACK_DAYS = 14;
/** Feed posts carry their own published time, often hours before they were fetched: look this much earlier for them. */
const LATE_POSTS = 2 * DAY;

/**
 * Where the next catch-up starts: the end of the last one you finished, so opening one
 * article doesn't move it. One closed by a newer catch-up doesn't count, which rolls it
 * into the next. Your last visit when you have never finished one.
 */
export async function catchUpStart(env: Env, at: number): Promise<number> {
  const last = await env.DB.prepare(
    'SELECT to_at FROM catchups INDEXED BY catchups_recent WHERE done_at IS NOT NULL AND replaced = 0 ORDER BY built_at DESC LIMIT 1',
  ).first<{ to_at: number }>();
  return Math.max(last?.to_at ?? (await lastVisit(env)), at - MAX_BACK_DAYS * DAY);
}

/** What arrived after `from`: by when the app got it, with the published time only bounding the index. */
const ARRIVED = 'items.received_at > ? AND items.created_at > ?';
const arrivedBinds = (from: number) => [from - LATE_POSTS, from];

async function unreadSince(env: Env, from: number): Promise<number> {
  const r = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM items INDEXED BY items_status_received WHERE status = 'inbox' AND ${ARRIVED} AND read_at IS NULL AND kind != 'ai'`,
  )
    .bind(...arrivedBinds(from))
    .first<{ n: number }>();
  return r?.n ?? 0;
}

// ---------- Building ----------

interface ItemRow {
  id: string;
  subject: string | null;
  source_id: string | null;
  source_name: string | null;
  source_kind: string | null;
  source_url: string | null;
  source_catchup: string | null;
  received_at: number;
  summary: string | null;
  preheader: string | null;
  category: string | null;
  story_id: string | null;
  story_title: string | null;
  story_tags: string | null;
  followed_at: number | null;
  story_sources: number | null;
  story_last_at: number | null;
  likely: number | null;
  score: number | null;
  sponsored: number | null;
  tags: string | null;
}

/**
 * Sources whose articles you keep pulling out of themes (Keep) or read in full
 * after they were put in a theme, over the last few weeks of catch-ups: offered
 * once as "always keep in inbox". Reads the stored packs (a few dozen rows) and
 * then only the articles that were in themes, by id.
 */
async function sourceSuggestions(env: Env, at: number): Promise<CatchUpSourceSuggestion[]> {
  const packs = await env.DB.prepare('SELECT pack FROM catchups WHERE built_at >= ? ORDER BY built_at DESC LIMIT 60')
    .bind(at - CATCH_UP_SOURCE_DAYS * DAY)
    .all<{ pack: string }>();
  const kept = new Set<string>();
  const inThemes = new Map<string, { sourceId: string; name: string }>();
  for (const row of packs.results) {
    const p = parse<Pack>(row.pack, { items: [], fallback: [] });
    for (const id of p.kept ?? []) kept.add(id);
    for (const it of p.items) {
      if (it.sourceId && it.level !== 0 && !it.skip) inThemes.set(it.id, { sourceId: it.sourceId, name: it.sourceName ?? 'Unknown' });
    }
  }
  if (inThemes.size === 0) return [];
  const ids = [...inThemes.keys()];
  const readFull = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const rows = await env.DB.prepare(
      `SELECT id FROM (SELECT items.id, items.read_via, ${levelSql('items', 'ir', 0)} AS lvl
         FROM items LEFT JOIN item_reads ir ON ir.item_id = items.id WHERE items.id IN (${chunk.map(() => '?').join(',')}))
       WHERE lvl >= 4 AND COALESCE(read_via, '') != 'catchup'`,
    )
      .bind(...chunk)
      .all<{ id: string }>();
    for (const r of rows.results) readFull.add(r.id);
  }
  const bySource = new Map<string, CatchUpSourceSuggestion>();
  for (const [id, src] of inThemes) {
    const k = kept.has(id), r = readFull.has(id);
    if (!k && !r) continue;
    const s = bySource.get(src.sourceId) ?? { sourceId: src.sourceId, name: src.name, kept: 0, read: 0 };
    if (k) s.kept += 1;
    else s.read += 1;
    bySource.set(src.sourceId, s);
  }
  const strong = [...bySource.values()].filter((s) => s.kept + s.read >= CATCH_UP_SOURCE_MIN);
  if (!strong.length) return [];
  // Only sources still left to the catch-up to decide (not already 'keep', not turned down).
  const open = await env.DB.prepare(`SELECT id FROM sources WHERE id IN (${strong.map(() => '?').join(',')}) AND catchup IS NULL`)
    .bind(...strong.map((s) => s.sourceId))
    .all<{ id: string }>();
  const left = new Set(open.results.map((r) => r.id));
  return strong
    .filter((s) => left.has(s.sourceId))
    .sort((a, b) => b.kept + b.read - (a.kept + a.read))
    .slice(0, 3);
}

/** A source you read in full this often goes in on Deep only (more often, and it always stays out: habits.ts). */
const SOURCE_FULL_DEEP = 0.2;

/** Where an item sits on the dial, and why. Exported for tests. */
export function place(r: Pick<ItemRow, 'followed_at' | 'likely' | 'source_kind' | 'source_url' | 'source_catchup' | 'sponsored'>, habit: SourceHabit | undefined): Pick<CatchUpItem, 'level' | 'keep' | 'skip'> {
  // Likely reads: never taken in, shown greyed in their theme.
  if (r.source_catchup === 'keep') return { level: 0, keep: 'always' };
  if (r.followed_at) return { level: 0, keep: 'followed' };
  // Likely interesting from a source you only ever skim the headlines of (Techmeme) is no likely read.
  if (r.likely === 1 && !headlineOnly(habit)) return { level: 0, keep: 'likely' };
  if (r.source_kind && isSavedPages({ kind: r.source_kind, url: r.source_url })) return { level: 0, keep: 'saved' };
  // Probably skip: taken in even at Light.
  if (r.sponsored === 2) return { level: 1, skip: 'advert' };
  if (r.likely === -1) return { level: 1, skip: 'unlikely' };
  if (habit && habit.rated >= 5 && habit.notInterested / habit.rated >= 0.3) return { level: 1, skip: 'not_interested' };
  if (habit && habit.rated >= 4) {
    // A source you usually read in full stays out, even on Deep; one you read in full now and then, on Deep only.
    if (oftenReadInFull(habit)) return { level: 0, keep: 'source' };
    if (habit.full / habit.rated >= SOURCE_FULL_DEEP) return { level: 3, keep: 'source' };
    // One you nearly always skip goes even at Light.
    if (habit.rated >= 5 && habit.skipped / habit.rated >= 0.85) return { level: 1 };
  }
  return { level: 2 };
}

/** What an unknown or new source's keep chance starts from: about how often a new source is read in full. */
const CHANCE_PRIOR = 0.15;
const CHANCE_PRIOR_WEIGHT = 4;

/**
 * How likely an item was to be a keep rather than one to clear (0-100), and why. Mostly the
 * share of the source's articles you read in full or kept (the same figure place() goes by,
 * so 40%+ stays in the inbox and 20%+ is Deep only), eased towards 15% while a source has
 * only a few rated, then moved by the item's own flags. Exported for tests.
 */
export function keepChance(
  r: Pick<ItemRow, 'likely' | 'sponsored'> & { sourceName?: string | null },
  habit: SourceHabit | undefined,
  placed: Pick<CatchUpItem, 'keep' | 'skip'>,
): { keepChance: number; keepWhy: string } {
  const why: string[] = [];
  const name = r.sourceName || 'this source';
  let p: number;
  if (!habit || habit.rated === 0) {
    p = CHANCE_PRIOR;
    why.push(`Nothing from ${name} rated yet`);
  } else {
    p = habit.rated >= CHANCE_PRIOR_WEIGHT ? habit.full / habit.rated : (habit.full + CHANCE_PRIOR * CHANCE_PRIOR_WEIGHT) / (habit.rated + CHANCE_PRIOR_WEIGHT);
    why.push(`You read ${habit.full} of ${habit.rated} from ${name} in full`);
    if (habit.notInterested > 0 && habit.rated >= 5) {
      p *= 1 - Math.min(0.8, habit.notInterested / habit.rated);
      why.push(`${habit.notInterested} marked Not interested`);
    }
  }
  if (placed.keep === 'always') {
    p = Math.max(p, 0.97);
    why.push('a source you always keep');
  } else if (placed.keep === 'followed') {
    p = Math.max(p, 0.9);
    why.push('a story you follow');
  } else if (placed.keep === 'saved') {
    p = Math.max(p, 0.9);
    why.push('a page you saved');
  }
  if (r.likely === 1) {
    if (headlineOnly(habit)) why.push('Likely interesting, but you only skim this source');
    else {
      p += (1 - p) * 0.5;
      why.push('Likely interesting');
    }
  } else if (r.likely === -1) {
    p *= 0.5;
    why.push('Probably not for you');
  }
  if (r.sponsored === 2) {
    p = Math.min(p, 0.03);
    why.push('an advert');
  }
  return { keepChance: Math.max(1, Math.min(99, Math.round(p * 100))), keepWhy: why.join(' · ') };
}

/** Groups by category (your own, else the source's), largest first: the page's first view and the fallback. */
function byCategory(items: CatchUpItem[]): CatchUpTheme[] {
  const groups = new Map<string, string[]>();
  for (const it of items) {
    if (it.skip) continue;
    const name = it.category || 'Other';
    groups.set(name, [...(groups.get(name) ?? []), it.id]);
  }
  return [...groups]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([name, ids]) => ({ id: `cat:${name}`, name, gist: null, fromCategory: true, itemIds: ids }));
}

/**
 * Builds a catch-up and queues it for the PC: what arrived since the last one you finished,
 * or (scope 'all', on demand) everything still unread in the inbox, newest first.
 */
export async function buildCatchUp(env: Env, at = now(), scope: 'since' | 'all' = 'since'): Promise<CatchUp | null> {
  const from = scope === 'all' ? 0 : await catchUpStart(env, at);
  const rows = await env.DB.prepare(
    `SELECT items.id, items.subject, items.source_id, sources.name AS source_name, sources.kind AS source_kind, sources.url AS source_url, sources.catchup AS source_catchup,
            items.received_at, items.summary, items.preheader, COALESCE(items.category, sources.category) AS category,
            items.story_id, stories.title AS story_title, stories.tags AS story_tags, stories.followed_at,
            stories.sources AS story_sources, stories.last_at AS story_last_at, items.score, items.likely, items.sponsored, items.tags
     FROM items INDEXED BY items_status_received
       LEFT JOIN sources ON sources.id = items.source_id
       LEFT JOIN stories ON stories.id = items.story_id
     WHERE items.status = 'inbox' AND ${ARRIVED} AND items.read_at IS NULL AND items.kind != 'ai'
     ORDER BY items.received_at DESC LIMIT ?`,
  )
    .bind(...arrivedBinds(from), MAX_ITEMS)
    .all<ItemRow>();
  if (rows.results.length === 0) return null;
  const habits = await sourceHabits(env, at);
  const items: CatchUpItem[] = rows.results.map((r) => {
    const habit = r.source_id ? habits.get(r.source_id) : undefined;
    const placed = place(r, habit);
    return {
    id: r.id,
    subject: clip(r.subject || '(no subject)', 200),
    sourceId: r.source_id,
    sourceName: r.source_name,
    receivedAt: r.received_at,
    line: lineOf(r.summary, r.preheader),
    category: r.category,
    storyId: r.story_id,
    storyTitle: r.story_id ? storyTitle({ title: r.story_title, tags: r.story_tags }) : null,
    ...placed,
    ...keepChance({ likely: r.likely, sponsored: r.sponsored, sourceName: r.source_name }, habit, placed),
    };
  });
  const first = await rankKey(
    env,
    rows.results.filter((r) => r.likely !== -1 && r.sponsored !== 2),
    habits,
    at,
    CATCH_UP_FIRST,
  );
  const pack: Pack = {
    items,
    fallback: byCategory(items),
    first: first.map(({ id, why }) => ({ id, why })),
    sourceSuggestions: await sourceSuggestions(env, at),
  };
  const id = newId();
  const picked = pickStatements(
    env,
    'catchup',
    first.map((p) => ({ id: p.id, why: p.because })),
    at,
  );
  if (picked.length) await env.DB.batch(picked);
  await env.DB.prepare(
    `INSERT INTO catchups (id, built_at, from_at, to_at, pack, written, status, attempts, cleared, not_interested)
     VALUES (?, ?, ?, ?, ?, NULL, 'waiting', 0, 0, 0)`,
  )
    .bind(id, at, from, at, JSON.stringify(pack))
    .run();
  // An older catch-up nobody finished is covered by this one.
  await env.DB.prepare("UPDATE catchups SET done_at = ?, replaced = 1 WHERE id != ? AND done_at IS NULL").bind(at, id).run();
  return loadCatchUp(env, id);
}

/**
 * Called by the hourly cron: builds one at the morning hour when enough came in
 * since the last one you finished, or after a long break with a big pile.
 */
export async function buildCatchUpIfDue(env: Env): Promise<void> {
  const settings = await loadSettings(env);
  const c = settings.reviews.catchUp;
  if (!c.on) return;
  const at = now();
  const latest = await env.DB.prepare('SELECT built_at FROM catchups ORDER BY built_at DESC LIMIT 1').first<{ built_at: number }>();
  const hour = localHour(at, settings.timezone);
  // The morning one always comes when its hour does. One you didn't finish is rolled into it: the new
  // one covers everything since the last one you finished, and building it closes the old one.
  const morning = hour === c.hour && (!latest || at - latest.built_at >= HOUR);
  // After a break: not overnight (before the morning hour), and not while an unused one still covers the pile.
  const visit = await lastVisit(env);
  const unused = !!latest && latest.built_at > visit;
  const away =
    c.afterBreak > 0 &&
    hour >= c.hour &&
    !unused &&
    at - visit >= c.breakHours * HOUR &&
    (!latest || at - latest.built_at >= c.breakHours * HOUR);
  if (!morning && !away) return;
  const n = await unreadSince(env, await catchUpStart(env, at));
  if ((morning && n >= c.minNew) || (away && n >= c.afterBreak)) await buildCatchUp(env, at);
}

async function rowOf(env: Env, id: string): Promise<Row | null> {
  return env.DB.prepare('SELECT * FROM catchups WHERE id = ?').bind(id).first<Row>();
}

/** The catch-up as the page shows it, with what has been read or moved since. */
async function loadCatchUp(env: Env, id: string, settings?: CatchUpSettings): Promise<CatchUp | null> {
  const row = await rowOf(env, id);
  if (!row) return null;
  const c = settings ?? (await loadSettings(env)).reviews.catchUp;
  const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
  const written = parse<Written>(row.written, {});
  // Built before keep chances were worked out: fill them in from the source habits as they are now.
  if (pack.items.some((i) => i.keepChance === undefined)) {
    const habits = await sourceHabits(env);
    for (const it of pack.items) {
      if (it.keepChance !== undefined) continue;
      const likely = it.keep === 'likely' ? 1 : it.skip === 'unlikely' ? -1 : null;
      Object.assign(it, keepChance({ likely, sponsored: it.skip === 'advert' ? 2 : 0, sourceName: it.sourceName }, it.sourceId ? habits.get(it.sourceId) : undefined, it));
    }
  }
  const ids = pack.items.map((i) => i.id);
  const still = new Set<string>();
  const infoIds: string[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    // With the label as it is now: the PC's may have come after this was built, or you may have changed it.
    const r = await env.DB.prepare(
      `SELECT items.id, COALESCE(e.you, e.kind) AS kind FROM items LEFT JOIN item_expiry e ON e.item_id = items.id
       WHERE items.id IN (${chunk.map(() => '?').join(',')}) AND +items.status = 'inbox' AND items.read_at IS NULL`,
    )
      .bind(...chunk)
      .all<{ id: string; kind: string | null }>();
    for (const x of r.results) {
      still.add(x.id);
      if (x.kind === 'information' || x.kind === 'keep') infoIds.push(x.id);
    }
  }
  return {
    id: row.id,
    builtAt: row.built_at,
    fromAt: row.from_at,
    toAt: row.to_at,
    items: pack.items,
    themes: written.themes?.length ? written.themes : pack.fallback,
    overview: written.overview ?? null,
    model: written.model ?? null,
    status: row.status,
    error: row.error,
    doneAt: row.done_at,
    goneIds: ids.filter((x) => !still.has(x)),
    keptIds: pack.kept ?? [],
    first: pack.first ?? [],
    infoIds,
    cleared: row.cleared,
    notInterested: row.not_interested,
    startLevel: c.startLevel,
    skipPile: c.skipPile,
    tagSuggestions: await tagSuggestions(env),
    sourceSuggestions: await stillOpen(env, pack.sourceSuggestions ?? []),
  };
}

/**
 * Themes the PC named on THEME_TAG_MORNINGS or more mornings in the last
 * THEME_TAG_DAYS, not answered before and not already a tag: offered once each.
 */
/** The suggestions you haven't answered yet (a source's choice may have been made since it was built). */
async function stillOpen(env: Env, list: CatchUpSourceSuggestion[]): Promise<CatchUpSourceSuggestion[]> {
  if (!list.length) return [];
  const open = await env.DB.prepare(`SELECT id FROM sources WHERE id IN (${list.map(() => '?').join(',')}) AND catchup IS NULL`)
    .bind(...list.map((s) => s.sourceId))
    .all<{ id: string }>();
  const left = new Set(open.results.map((r) => r.id));
  return list.filter((s) => left.has(s.sourceId));
}

async function tagSuggestions(env: Env): Promise<CatchUpTagSuggestion[]> {
  const rows = await env.DB.prepare(
    `SELECT key, MAX(name) AS name, COUNT(DISTINCT catchup_id) AS mornings, SUM(items) AS items
     FROM catchup_themes INDEXED BY catchup_themes_recent
     WHERE built_at >= ? AND key NOT IN (SELECT key FROM theme_tag_choices)
     GROUP BY key HAVING mornings >= ? ORDER BY mornings DESC, items DESC LIMIT 6`,
  )
    .bind(now() - THEME_TAG_DAYS * DAY, THEME_TAG_MORNINGS)
    .all<{ key: string; name: string; mornings: number; items: number }>();
  if (!rows.results.length) return [];
  const tags = rows.results.map((r) => tagKey(r.name));
  const have = await env.DB.prepare(`SELECT tag FROM tag_counts WHERE tag IN (${tags.map(() => '?').join(',')})`)
    .bind(...tags)
    .all<{ tag: string }>();
  const exists = new Set(have.results.map((r) => r.tag));
  return rows.results
    .filter((r) => !exists.has(tagKey(r.name)))
    .slice(0, 2)
    .map((r) => ({ key: r.key, name: r.name, tag: r.name.toLowerCase(), mornings: r.mornings, items: r.items }));
}

/** For /api/me: the inbox banner, when a catch-up is ready and not done. Reads one row. */
export async function catchUpBanner(env: Env, c: CatchUpSettings): Promise<CatchUpBanner | null> {
  if (!c.on || !c.banner) return null;
  const row = await env.DB.prepare(
    'SELECT id, pack, cleared, not_interested FROM catchups WHERE done_at IS NULL AND built_at > ? ORDER BY built_at DESC LIMIT 1',
  )
    .bind(now() - DAY)
    .first<{ id: string; pack: string; cleared: number; not_interested: number }>();
  if (!row) return null;
  const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
  const kept = new Set(pack.kept ?? []);
  const toSkim = pack.items.filter((i) => i.level !== 0 && i.level <= c.startLevel && !kept.has(i.id)).length - row.cleared - row.not_interested;
  if (toSkim <= 0) return null;
  return { id: row.id, toSkim, kept: pack.items.length - toSkim - row.cleared - row.not_interested };
}

// ---------- The PC's job ----------

const PROMPT = `You help one reader skim the pile of newsletters, feeds and posts that arrived while they were away. These are the items they would mostly mark read without opening. The items have already been grouped into themes on their PC; each group lists its items as "[number] headline (source): summary".

Reply with JSON only:
{"overview": "...", "themes": [{"group": 1, "name": "...", "gist": "..."}]}
- "overview": 3 or 4 plain sentences on what the pile holds: which stories took up the most items and what happened in them, and what the rest is. Say plainly when nothing in it looks important. Use the numbers of items where it helps ("Nvidia's results filled 14 items").
- "themes": one entry per group, in the order given. "name": 2 to 5 words naming what the group is about, specific to its items (not just "Technology"); for a group marked [category], keep the category name unless a more specific name fits all its items. "gist": one sentence (at most 25 words) on what happened in this group, the main news first.
- Write plainly, like a well-read friend. No greetings, no lists inside strings, no markdown.`;

async function claimJob(env: Env): Promise<CatchUpJob | null> {
  const t = now();
  await env.DB.prepare(
    `UPDATE catchups SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'waiting' END,
       error = CASE WHEN attempts >= ? THEN COALESCE(error, 'Timed out on the PC') ELSE error END
     WHERE status = 'working' AND claimed_at < ?`,
  )
    .bind(MAX_ATTEMPTS, MAX_ATTEMPTS, t - LEASE_MS)
    .run();
  const row = await env.DB.prepare("SELECT * FROM catchups WHERE status = 'waiting' AND done_at IS NULL ORDER BY built_at DESC LIMIT 1").first<Row>();
  if (!row) return null;
  const claimed = await env.DB.prepare("UPDATE catchups SET status = 'working', claimed_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'waiting'")
    .bind(t, row.id)
    .run();
  if (!claimed.meta.changes) return null;
  const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
  const grouped = pack.items.filter((i) => !i.skip);
  // Tags and summaries for the PC (the pack keeps only the opening line).
  const extra = new Map<string, { tags: string[]; summary: string | null }>();
  for (let i = 0; i < grouped.length; i += 90) {
    const chunk = grouped.slice(i, i + 90).map((x) => x.id);
    const r = await env.DB.prepare(`SELECT id, tags, summary, preheader FROM items WHERE id IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all<{ id: string; tags: string | null; summary: string | null; preheader: string | null }>();
    for (const x of r.results) extra.set(x.id, { tags: parseList(x.tags).slice(0, 8), summary: x.summary ?? x.preheader });
  }
  const items: CatchUpJobItem[] = grouped.map((it, n) => ({
    n: n + 1,
    id: it.id,
    text: `${clip(it.subject, 140)} (${it.sourceName ?? 'unknown'}): ${clip(extra.get(it.id)?.summary ?? it.line, 300)}`,
    tags: extra.get(it.id)?.tags ?? [],
    category: it.category,
    storyId: it.storyId,
  }));
  const settings = await loadSettings(env);
  const recent = await env.DB.prepare(
    'SELECT MAX(name) AS name FROM catchup_themes INDEXED BY catchup_themes_recent WHERE built_at >= ? GROUP BY key ORDER BY MAX(built_at) DESC LIMIT 40',
  )
    .bind(now() - THEME_TAG_DAYS * DAY)
    .all<{ name: string }>();
  const recentThemes = recent.results.map((r) => r.name);
  const prompt = recentThemes.length
    ? `${PROMPT}\n- Themes from earlier mornings: ${recentThemes.map((n) => `"${n.replace(/"/g, "'")}"`).join(', ')}. When a group is about the same thing as one of these, use that exact name, so a theme that keeps coming back keeps its name.`
    : PROMPT;
  return { catchUpId: row.id, prompt, items, categories: settings.categories, recentThemes };
}

async function saveResult(env: Env, r: CatchUpResult): Promise<void> {
  const row = await rowOf(env, String(r.catchUpId));
  if (!row) return;
  if (!r.ok) {
    const failed = row.attempts >= MAX_ATTEMPTS;
    await env.DB.prepare('UPDATE catchups SET status = ?, error = ?, claimed_at = NULL WHERE id = ?')
      .bind(failed ? 'failed' : 'waiting', clip(r.error ?? 'The PC could not make the themes', 300), row.id)
      .run();
    return;
  }
  const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
  const known = new Set(pack.items.filter((i) => !i.skip).map((i) => i.id));
  const used = new Set<string>();
  const themes: CatchUpTheme[] = [];
  for (const t of Array.isArray(r.themes) ? r.themes : []) {
    const ids = (Array.isArray(t?.itemIds) ? t.itemIds : []).map(String).filter((id) => known.has(id) && !used.has(id));
    if (!ids.length) continue;
    ids.forEach((id) => used.add(id));
    themes.push({ id: `t${themes.length + 1}`, name: clip(t.name, 60) || 'Other', gist: clip(t.gist, 300) || null, fromCategory: t.fromCategory === true, itemIds: ids });
  }
  // Anything the PC left out goes under its category, so nothing goes missing.
  const left = pack.items.filter((i) => known.has(i.id) && !used.has(i.id));
  for (const g of byCategory(left)) {
    const same = themes.find((t) => t.fromCategory && t.name.toLowerCase() === g.name.toLowerCase());
    if (same) same.itemIds.push(...g.itemIds);
    else themes.push(g);
  }
  const written: Written = { overview: clip(r.overview, 1200) || undefined, themes, model: `${r.model} via ${r.provider}` };
  await env.DB.prepare("UPDATE catchups SET written = ?, status = 'done', error = NULL, claimed_at = NULL, seconds = ? WHERE id = ?")
    .bind(JSON.stringify(written), Number(r.seconds) || null, row.id)
    .run();
  await storeThemes(env, row, themes.filter((t) => !t.fromCategory));
}

/** Keeps the PC's themes (not the category fallbacks) for the reader's theme chip and the tag suggestions. */
async function storeThemes(env: Env, row: Row, themes: CatchUpTheme[]): Promise<void> {
  const stmts = [env.DB.prepare('DELETE FROM catchup_themes WHERE catchup_id = ?').bind(row.id)];
  for (const t of themes) {
    stmts.push(
      env.DB.prepare('INSERT INTO catchup_themes (catchup_id, theme_id, name, key, built_at, items) VALUES (?, ?, ?, ?, ?, ?)').bind(
        row.id,
        t.id,
        t.name,
        t.name.toLowerCase().replace(/\s+/g, ' ').trim(),
        row.built_at,
        t.itemIds.length,
      ),
    );
    for (let i = 0; i < t.itemIds.length; i += 30) {
      const chunk = t.itemIds.slice(i, i + 30);
      stmts.push(
        env.DB.prepare(
          `INSERT INTO catchup_item_themes (item_id, catchup_id, theme_id) VALUES ${chunk.map(() => '(?, ?, ?)').join(', ')}
           ON CONFLICT(item_id) DO UPDATE SET catchup_id = excluded.catchup_id, theme_id = excluded.theme_id`,
        ).bind(...chunk.flatMap((id) => [id, row.id, t.id])),
      );
    }
  }
  await env.DB.batch(stmts);
}

/** For the helper's check-in: whether a catch-up is waiting for its themes. */
export async function catchUpHeartbeat(env: Env, paused: boolean): Promise<{ catchUpWaiting?: boolean }> {
  if (paused) return {};
  const row = await env.DB.prepare(
    "SELECT 1 AS x FROM catchups WHERE done_at IS NULL AND (status = 'waiting' OR (status = 'working' AND claimed_at < ?)) LIMIT 1",
  )
    .bind(now() - LEASE_MS)
    .first();
  return row ? { catchUpWaiting: true } : {};
}

// ---------- Routes ----------

const idList = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))].slice(0, MAX_ITEMS) : []);

export function registerCatchUp(app: App) {
  /** The latest catch-up (or null), and the ones before it. */
  app.get('/api/catchup', async (c) => {
    const rows = await c.env.DB.prepare(
      "SELECT id, built_at, done_at, cleared + not_interested AS cleared, json_array_length(pack, '$.items') AS total FROM catchups ORDER BY built_at DESC LIMIT 8",
    ).all<{ id: string; built_at: number; done_at: number | null; cleared: number; total: number }>();
    const list: CatchUpListItem[] = rows.results.map((r) => ({ id: r.id, builtAt: r.built_at, total: r.total, cleared: r.cleared, doneAt: r.done_at }));
    const first = rows.results[0];
    const latest = first ? await loadCatchUp(c.env, first.id) : null;
    return c.json({ latest, list });
  });

  /** The inbox banner: a catch-up that is ready and not done. */
  app.get('/api/catchup/banner', async (c) => c.json({ banner: await catchUpBanner(c.env, (await loadSettings(c.env)).reviews.catchUp) }));

  /** The reader's theme chip: the catch-up theme this article was last grouped under. */
  app.get('/api/items/:id/catchup-theme', async (c) => {
    const r = await c.env.DB.prepare(
      `SELECT t.catchup_id, t.theme_id, t.name, t.built_at FROM catchup_item_themes it
       JOIN catchup_themes t ON t.catchup_id = it.catchup_id AND t.theme_id = it.theme_id WHERE it.item_id = ?`,
    )
      .bind(c.req.param('id'))
      .first<{ catchup_id: string; theme_id: string; name: string; built_at: number }>();
    const ref: CatchUpThemeRef | null = r ? { catchUpId: r.catchup_id, themeId: r.theme_id, name: r.name, builtAt: r.built_at } : null;
    return c.json({ theme: ref });
  });

  /** Answers "make this theme a tag?": tag puts it on every article grouped under it; no stops asking. */
  app.post('/api/catchup/theme-tag', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { key?: unknown; tag?: unknown; action?: unknown };
    const key = typeof body.key === 'string' ? body.key.slice(0, 120) : '';
    if (!key) return c.json({ error: 'no theme' }, 400);
    const t = now();
    if (body.action !== 'tag') {
      await c.env.DB.prepare("INSERT INTO theme_tag_choices (key, choice, tag, at) VALUES (?, 'no', NULL, ?) ON CONFLICT(key) DO UPDATE SET choice = 'no', at = ?")
        .bind(key, t, t)
        .run();
      return c.json({ tagged: 0 });
    }
    const label = typeof body.tag === 'string' ? body.tag : '';
    if (!tagKey(label)) return c.json({ error: 'Type a tag first' }, 400);
    const ids = await c.env.DB.prepare(
      `SELECT DISTINCT it.item_id FROM catchup_themes t INDEXED BY catchup_themes_key
       JOIN catchup_item_themes it ON it.catchup_id = t.catchup_id AND it.theme_id = t.theme_id WHERE t.key = ? LIMIT 1000`,
    )
      .bind(key)
      .all<{ item_id: string }>();
    const tagged = await addTagToItems(c.env, ids.results.map((r) => r.item_id), label);
    await c.env.DB.prepare("INSERT INTO theme_tag_choices (key, choice, tag, at) VALUES (?, 'tag', ?, ?) ON CONFLICT(key) DO UPDATE SET choice = 'tag', tag = ?, at = ?")
      .bind(key, label, t, label, t)
      .run();
    return c.json({ tagged });
  });

  app.get('/api/catchup/:id', async (c) => {
    const r = await loadCatchUp(c.env, c.req.param('id'));
    return r ? c.json(r) : c.json({ error: 'not found' }, 404);
  });

  /** Builds one now: since the last one you finished, or { scope: 'all' } for everything unread in the inbox. */
  app.post('/api/catchup/build', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { scope?: unknown };
    const scope = body.scope === 'all' ? 'all' : 'since';
    const r = await buildCatchUp(c.env, now(), scope);
    return r ? c.json(r) : c.json({ error: scope === 'all' ? 'Nothing unread in your inbox' : 'Nothing has come in since your last catch-up' }, 409);
  });

  /** Clears items: marked read as "cleared in catch-up", or Not interested (the Probably skip pile). */
  app.post('/api/catchup/:id/clear', async (c) => {
    const row = await rowOf(c.env, c.req.param('id'));
    if (!row) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown; notInterested?: unknown; device?: unknown };
    const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
    const inPack = new Set(pack.items.map((i) => i.id));
    const kept = new Set(pack.kept ?? []);
    const ids = idList(body.ids).filter((id) => inPack.has(id) && !kept.has(id));
    const ni = body.notInterested === true;
    const n = await markRead(c.env, ids, ni ? 'not_interested' : 'catchup', deviceOf(c, body.device));
    await c.env.DB.prepare(`UPDATE catchups SET ${ni ? 'not_interested = not_interested' : 'cleared = cleared'} + ? WHERE id = ?`)
      .bind(n, row.id)
      .run();
    return c.json({ cleared: n });
  });

  /** Keep: pulls one article out of its theme so Clear skips it (it stays unread in the inbox), or puts it back. */
  /** { sourceId, keep }: answers a source suggestion. Keep moves its articles out of this catch-up's themes too. */
  app.post('/api/catchup/:id/source', async (c) => {
    const row = await rowOf(c.env, c.req.param('id'));
    if (!row) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { sourceId?: unknown; keep?: unknown };
    const sourceId = typeof body.sourceId === 'string' ? body.sourceId : '';
    const keep = body.keep === true;
    const r = await c.env.DB.prepare('UPDATE sources SET catchup = ? WHERE id = ?').bind(keep ? 'keep' : 'no', sourceId).run();
    if (!r.meta.changes) return c.json({ error: 'source not found' }, 404);
    if (keep) {
      const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
      for (const it of pack.items) {
        if (it.sourceId !== sourceId) continue;
        it.level = 0;
        it.keep = 'always';
        delete it.skip;
      }
      await c.env.DB.prepare('UPDATE catchups SET pack = ? WHERE id = ?').bind(JSON.stringify(pack), row.id).run();
    }
    return c.json({ catchUp: await loadCatchUp(c.env, row.id) });
  });

  app.post('/api/catchup/:id/keep', async (c) => {
    const row = await rowOf(c.env, c.req.param('id'));
    if (!row) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { itemId?: unknown; keep?: unknown };
    const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
    const itemId = typeof body.itemId === 'string' ? body.itemId : '';
    if (!pack.items.some((i) => i.id === itemId)) return c.json({ error: 'not in this catch-up' }, 404);
    const kept = new Set(pack.kept ?? []);
    if (body.keep === false) kept.delete(itemId);
    else kept.add(itemId);
    pack.kept = [...kept];
    await c.env.DB.prepare('UPDATE catchups SET pack = ? WHERE id = ?').bind(JSON.stringify(pack), row.id).run();
    return c.json({ keptIds: pack.kept });
  });

  /** Skip on one picked out at the top: it goes back to its theme, where Clear takes it. */
  app.post('/api/catchup/:id/skip-first', async (c) => {
    const row = await rowOf(c.env, c.req.param('id'));
    if (!row) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { itemId?: unknown };
    const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
    const first = (pack.first ?? []).filter((f) => f.id !== body.itemId);
    if (first.length !== (pack.first ?? []).length) await c.env.DB.prepare('UPDATE catchups SET pack = ? WHERE id = ?').bind(JSON.stringify({ ...pack, first }), row.id).run();
    return c.json({ first });
  });

  /** Undo: puts back items this catch-up cleared (only those it marked read). */
  app.post('/api/catchup/:id/unclear', async (c) => {
    const row = await rowOf(c.env, c.req.param('id'));
    if (!row) return c.json({ error: 'not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
    const pack = parse<Pack>(row.pack, { items: [], fallback: [] });
    const inPack = new Set(pack.items.map((i) => i.id));
    const ids = idList(body.ids).filter((id) => inPack.has(id));
    let cleared = 0;
    let ni = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50);
      const marks = chunk.map(() => '?').join(',');
      const counts = await c.env.DB.prepare(
        `SELECT SUM(read_via = 'catchup') AS c, SUM(read_via = 'not_interested') AS n FROM items WHERE id IN (${marks}) AND read_at >= ?`,
      )
        .bind(...chunk, row.built_at)
        .first<{ c: number | null; n: number | null }>();
      cleared += counts?.c ?? 0;
      ni += counts?.n ?? 0;
      await c.env.DB.prepare(
        `UPDATE items SET read_at = NULL, read_via = NULL, read_device = NULL WHERE id IN (${marks}) AND read_via IN ('catchup', 'not_interested') AND read_at >= ?`,
      )
        .bind(...chunk, row.built_at)
        .run();
    }
    await c.env.DB.prepare('UPDATE catchups SET cleared = MAX(0, cleared - ?), not_interested = MAX(0, not_interested - ?), done_at = NULL, replaced = 0 WHERE id = ?')
      .bind(cleared, ni, row.id)
      .run();
    return c.json({ restored: cleared + ni });
  });

  app.post('/api/catchup/:id/done', async (c) => {
    const t = now();
    await c.env.DB.prepare('UPDATE catchups SET done_at = COALESCE(done_at, ?) WHERE id = ?').bind(t, c.req.param('id')).run();
    return c.json({ doneAt: t });
  });

  /** Undo for Done: the catch-up shows again. */
  app.post('/api/catchup/:id/undone', async (c) => {
    await c.env.DB.prepare('UPDATE catchups SET done_at = NULL, replaced = 0 WHERE id = ?').bind(c.req.param('id')).run();
    return c.json({ doneAt: null });
  });

  app.post('/api/catchup/:id/retry', async (c) => {
    await c.env.DB.prepare("UPDATE catchups SET written = NULL, status = 'waiting', attempts = 0, error = NULL, claimed_at = NULL WHERE id = ?")
      .bind(c.req.param('id'))
      .run();
    return c.json({ status: 'waiting' });
  });

  // ----- Helper side -----

  app.post('/api/helper/catchup/claim', async (c) => c.json({ job: await claimJob(c.env) }));

  app.post('/api/helper/catchup/result', async (c) => {
    const r = (await c.req.json().catch(() => null)) as CatchUpResult | null;
    if (!r || typeof r.catchUpId !== 'string') return c.json({ error: 'bad result' }, 400);
    await saveResult(c.env, r);
    return c.json({ ok: true });
  });
}

