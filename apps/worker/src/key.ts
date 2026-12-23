// The Key sort's short list: big stories, likely for you, last chance. Built when the
// sort is opened and kept for an hour as one saved record, so going in and out of
// articles keeps the order and reads almost nothing. Each article that makes the list
// gets a row in item_picks once, so the list can be judged by what you then opened.

import { KEY_MAX, type KeyGroup, type KeySortMark } from '@newsletterapp/shared';
import { readJson, writeJson } from './ai';
import type { Env } from './env';
import { leavingSoon } from './expiry';
import { headlineOnly, oftenReadInFull, sourceHabits, type SourceHabit } from './habits';
import { now } from './ids';
import { pickStatements } from './picks';

const DAY = 86_400_000;
const KEY = 'key_articles';
const KEEP_MS = 3_600_000;
/** Refresh makes a new list, unless this one was only just made. */
const FRESH_MS = 5 * 60_000;
const LIKELY_DAYS = 7;
/** A story counts as big while it's still moving. */
const BIG_DAYS = 3;
const BIG_SOURCES = 3;
/** Stories looked at for the few that make the list. */
const BIG_LOOK = 15;
/** So one busy source can't fill Likely for you. */
const PER_SOURCE = 2;

export interface KeyPick extends KeySortMark {
  id: string;
}

/** What the ranking goes by, for one unread article. */
export interface KeyRow {
  id: string;
  source_id: string | null;
  source_name: string | null;
  source_catchup: string | null;
  received_at: number;
  likely: number | null;
  score: number | null;
  story_id: string | null;
  followed_at: number | null;
  story_sources: number | null;
  story_last_at: number | null;
}

/** The list as it stands: the saved one, or a new one when it's an hour old (or `fresh` is asked for). */
export async function keyArticles(env: Env, fresh = false, at = now()): Promise<KeyPick[]> {
  const saved = await readJson<{ at: number; picks: KeyPick[] }>(env, KEY);
  if (saved && at - saved.at < (fresh ? FRESH_MS : KEEP_MS)) return saved.picks;
  const picks = await buildKey(env, at);
  await writeJson(env, KEY, { at, picks: picks.map(({ id, group, why }) => ({ id, group, why })) });
  const before = new Set(saved?.picks.map((p) => p.id));
  const added = picks.filter((p) => !before.has(p.id)).map((p) => ({ id: p.id, why: p.because }));
  if (added.length) await env.DB.batch(pickStatements(env, 'key', added, at));
  return picks;
}

/** `because` is for the record of picks: the group and the rule that put it there. */
export type RankedPick = KeyPick & { because: string };

async function buildKey(env: Env, at: number): Promise<RankedPick[]> {
  // First, on its own: working the habits out is the one big read, and the rest shares it.
  const habits = await sourceHabits(env, at);
  const [found, leaving] = await Promise.all([
    env.DB.prepare(
      `SELECT items.id, items.source_id, sources.name AS source_name, sources.catchup AS source_catchup, items.received_at, items.likely, items.score, items.story_id,
         stories.followed_at, stories.sources AS story_sources, stories.last_at AS story_last_at
       FROM items INDEXED BY items_status_received LEFT JOIN sources ON sources.id = items.source_id LEFT JOIN stories ON stories.id = items.story_id
       WHERE items.status = 'inbox' AND items.received_at >= ? AND items.read_at IS NULL AND items.saved_at IS NULL
         AND items.likely IS NOT -1 AND items.sponsored IS NOT 2 AND items.kind != 'ai'`,
    )
      .bind(at - LIKELY_DAYS * DAY)
      .all<KeyRow>(),
    leavingSoon(env, 1, at),
  ]);
  // The row itself already says it's in a story you follow, or Likely interesting.
  const out = (await rankKey(env, found.results, habits, at, KEY_MAX)).map((p) => (p.because === 'big:followed' || p.because === 'likely:near' ? { ...p, why: '' } : p));
  // ---- Last chance: news going tonight or tomorrow, closest to what you read.
  const taken = new Set(out.map((p) => p.id));
  for (const f of leaving.filter((f) => !taken.has(f.id) && f.likely !== -1).slice(0, KEY_MAX.last)) out.push({ id: f.id, group: 'last', why: '', because: 'last' });
  return out;
}

/** Big stories, then likely for you, out of these unread articles: for the Key sort and the top of the catch-up. */
export async function rankKey(
  env: Env,
  rows: KeyRow[],
  habits: Map<string, SourceHabit>,
  at: number,
  max: { big: number; likely: number },
): Promise<RankedPick[]> {
  const habitOf = (r: KeyRow): SourceHabit | undefined => (r.source_id ? habits.get(r.source_id) : undefined);
  const score = (r: KeyRow) => r.score ?? 0;
  const out: RankedPick[] = [];
  const taken = new Set<string>();
  const add = (r: KeyRow, group: KeyGroup, why: string, because: string) => {
    taken.add(r.id);
    out.push({ id: r.id, group, why, because });
  };

  // ---- Big stories: ones you follow, then the ones most sources ran. One article each.
  const stories = new Map<string, KeyRow[]>();
  for (const r of rows) {
    if (!r.story_id || (!r.followed_at && ((r.story_sources ?? 0) < BIG_SOURCES || (r.story_last_at ?? 0) < at - BIG_DAYS * DAY))) continue;
    if (!r.followed_at && r.received_at < at - BIG_DAYS * DAY) continue;
    stories.set(r.story_id, [...(stories.get(r.story_id) ?? []), r]);
  }
  const size = (list: KeyRow[]) => list[0]?.story_sources ?? 0;
  const biggest = [...stories]
    .sort(([, a], [, b]) => Number(!!b[0]?.followed_at) - Number(!!a[0]?.followed_at) || size(b) - size(a) || score(b[0]!) - score(a[0]!))
    .slice(0, BIG_LOOK);
  // One you've already opened an article from isn't news to you, unless you follow it.
  const known = new Set<string>();
  if (biggest.length) {
    const opened = await env.DB.prepare(
      `SELECT DISTINCT story_id FROM items INDEXED BY items_story WHERE story_id IN (${biggest.map(() => '?').join(',')}) AND read_via = 'reader'`,
    )
      .bind(...biggest.map(([id]) => id))
      .all<{ story_id: string }>();
    for (const r of opened.results) known.add(r.story_id);
  }
  const told = new Set<string>();
  for (const [id, list] of biggest) {
    if (told.size >= max.big) break;
    const followed = !!list[0]?.followed_at;
    if (known.has(id) && !followed) continue;
    // The one to read: from a source you do more than skim, close to what you like, then the Top score.
    const best = [...list].sort(
      (a, b) =>
        Number(headlineOnly(habitOf(a))) - Number(headlineOnly(habitOf(b))) ||
        Number(b.likely === 1) - Number(a.likely === 1) ||
        score(b) - score(a) ||
        b.received_at - a.received_at,
    )[0]!;
    told.add(id);
    add(best, 'big', followed ? 'A story you follow' : `In ${size(list)} sources`, followed ? 'big:followed' : `big:${size(list)} sources`);
  }

  // ---- Likely for you: sources you usually read, and Likely interesting (not from sources you only skim).
  const often = (r: KeyRow) => r.source_catchup === 'keep' || oftenReadInFull(habitOf(r));
  const near = (r: KeyRow) => r.likely === 1 && !headlineOnly(habitOf(r));
  const likely = rows
    .filter((r) => !taken.has(r.id) && !(r.story_id && told.has(r.story_id)) && (often(r) || near(r)))
    .sort((a, b) => Number(often(b)) + Number(near(b)) - Number(often(a)) - Number(near(a)) || score(b) - score(a) || b.received_at - a.received_at);
  const perSource = new Map<string, number>();
  let n = 0;
  for (const r of likely) {
    if (n >= max.likely) break;
    const from = r.source_id ?? r.id;
    if ((perSource.get(from) ?? 0) >= PER_SOURCE) continue;
    perSource.set(from, (perSource.get(from) ?? 0) + 1);
    n++;
    add(r, 'likely', often(r) ? `You usually read ${r.source_name ?? 'these'}` : 'Likely interesting', often(r) ? (near(r) ? 'likely:source+near' : 'likely:source') : 'likely:near');
  }
  return out;
}
