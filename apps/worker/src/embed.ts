import type { Hono } from 'hono';
import { DEPTH_UNREAD_DAYS, type EmbedJob, type EmbedResult, type HelperHeartbeat, type LikelyState } from '@newsletterapp/shared';
import { readJson, writeJson } from './ai';
import { parseList } from './db';
import { levelSql } from './depth';
import type { AppVariables, Env } from './env';
import { now } from './ids';
import { assignStories } from './stories';
import { loadSettings } from './settings';

/**
 * Embeddings for stories (related reading) and Likely interesting. The PC helper turns each item's
 * subject, summary and topics into a vector with a local embedding model, keeps the vectors
 * on the PC, works out the nearest older items itself and sends back only those links. It
 * also scores recent items against the ones marked Interesting and sends back which ones
 * cross the line. The Worker stores the results; no vector maths runs here.
 */

type App = Hono<{ Bindings: Env; Variables: AppVariables }>;

/**
 * Items waiting to be embedded: not yet done, and not about to get a summary or
 * key sentences (both change the text). Waiting for key sentences means a long
 * article is matched into stories once, with its main points in, so nothing
 * already linked is ever moved. After 6 hours it goes anyway (PC off, limits).
 */
const WAITING =
  "items.embedded_at IS NULL AND (items.ai_status IS NULL OR items.ai_status NOT IN ('pending', 'working')) AND (items.ks_status IS NULL OR items.ks_status NOT IN ('pending', 'working') OR items.received_at < (unixepoch() - 21600) * 1000)";
/**
 * Read through the items_embed_ready index (migration 0039), which holds only items
 * not waiting for a summary, so the once-a-minute check doesn't walk the AI backlog.
 */
const FROM_WAITING = 'items INDEXED BY items_embed_ready';
/** Main points and takeaways added to the text, at most this long. */
const POINTS_CHARS = 700;
const MAX_CLAIM = 64;
const TEXT_CHARS = 2000;

const READ_FULL_DAYS = 60;
const READ_FULL_MAX = 500;
const READ_FULL_CACHE_MS = 6 * 3_600_000;

/** Flags the PC still rescores: as far back as the helper looks (its RECENT_MS). Older flags just stay. */
const LIKELY_RECENT_DAYS = 30;

/**
 * Sources you only read by headline (Techmeme-style): 10+ articles rated in the last
 * 21 days and under 5% of them read in full. Same rule as the catch-up's "headline
 * only" (catchup.ts). Their articles aren't flagged Likely interesting, because
 * close in topic to what you read isn't the same as "you'll open this one".
 */
const HEADLINE_ONLY_DAYS = 21;
const HEADLINE_ONLY_RATED = 10;
const HEADLINE_ONLY_FULL = 0.05;
const HEADLINE_ONLY_CACHE_MS = 6 * 3_600_000;

/**
 * One grouped read of three weeks of items, cached 6 hours. When it's worked out
 * afresh it also takes Likely interesting off those sources' unread articles (the
 * read ones keep it, so the flag's track record stays honest).
 */
async function headlineOnlySources(env: Env): Promise<string[]> {
  const cached = await readJson<{ at: number; ids: string[] }>(env, 'likely_headline_only');
  if (cached && now() - cached.at < HEADLINE_ONLY_CACHE_MS) return cached.ids;
  const t = now();
  const rows = await env.DB.prepare(
    `SELECT source_id, COUNT(*) AS rated, SUM(lvl >= 4) AS full_reads
       FROM (SELECT items.source_id, ${levelSql('items', 'ir', t - DEPTH_UNREAD_DAYS * 86_400_000)} AS lvl
             FROM items INDEXED BY items_status_received LEFT JOIN item_reads ir ON ir.item_id = items.id
             WHERE items.status IN ('inbox', 'archived') AND items.received_at >= ? AND items.source_id IS NOT NULL)
     WHERE lvl IS NOT NULL GROUP BY source_id`,
  )
    .bind(t - HEADLINE_ONLY_DAYS * 86_400_000)
    .all<{ source_id: string; rated: number; full_reads: number | null }>();
  const ids = rows.results
    .filter((r) => r.rated >= HEADLINE_ONLY_RATED && (r.full_reads ?? 0) / r.rated < HEADLINE_ONLY_FULL)
    .map((r) => r.source_id)
    .slice(0, 50);
  await writeJson(env, 'likely_headline_only', { at: t, ids });
  if (ids.length) {
    await env.DB.prepare(
      `UPDATE items INDEXED BY items_likely SET likely = NULL
        WHERE likely = 1 AND received_at >= ? AND read_at IS NULL AND source_id IN (${ids.map(() => '?').join(',')})`,
    )
      .bind(t - LIKELY_RECENT_DAYS * 86_400_000, ...ids)
      .run();
  }
  return ids;
}

/**
 * Articles you read in full lately (not starred: those come as stars), newest
 * first: a softer "I liked this" for Likely interesting, which otherwise has only
 * the few stars to go on. One grouped read of two months of items, cached 6 hours.
 */
async function readFullIds(env: Env): Promise<string[]> {
  const cached = await readJson<{ at: number; ids: string[] }>(env, 'likely_read_full');
  if (cached && now() - cached.at < READ_FULL_CACHE_MS) return cached.ids;
  const rows = await env.DB.prepare(
    `SELECT id FROM (SELECT items.id, items.received_at, items.interesting_at, items.read_via, ${levelSql('items', 'ir', 0)} AS lvl
       FROM items INDEXED BY items_status_received LEFT JOIN item_reads ir ON ir.item_id = items.id
       WHERE items.status IN ('inbox', 'archived') AND items.received_at >= ?)
     WHERE lvl >= 4 AND interesting_at IS NULL ORDER BY received_at DESC LIMIT ${READ_FULL_MAX}`,
  )
    .bind(now() - READ_FULL_DAYS * 86_400_000)
    .all<{ id: string }>();
  const ids = rows.results.map((r) => r.id);
  await writeJson(env, 'likely_read_full', { at: now(), ids });
  return ids;
}

/** Called from the heartbeat: resets the queue for a new store, and says whether there is work. */
export async function embedHeartbeat(env: Env, hb: HelperHeartbeat, likelyShare = 15): Promise<{ embedWaiting: boolean; interestingKey: string }> {
  if (typeof hb.embedStore === 'string' && hb.embedStore) {
    const known = await readJson<{ store?: string }>(env, 'embed_store');
    if (known?.store !== hb.embedStore) {
      // A different store on the PC (new install, lost file or another model): embed everything again.
      await env.DB.batch([
        env.DB.prepare('UPDATE items SET embedded_at = NULL WHERE embedded_at IS NOT NULL'),
        env.DB.prepare('UPDATE items SET likely = NULL WHERE likely IN (1, -1)'),
      ]);
      await writeJson(env, 'embed_store', { store: hb.embedStore.slice(0, 100), since: now() });
    }
  }
  const [waiting, counts] = await env.DB.batch([
    env.DB.prepare(`SELECT 1 AS w FROM ${FROM_WAITING} WHERE ${WAITING} LIMIT 1`),
    // item_counts.marks (migration 0055) goes up with every star or Not interested change: one row, not every mark.
    env.DB.prepare('SELECT marks FROM item_counts WHERE id = 1'),
  ]);
  const marks = (counts?.results[0] as { marks: number } | undefined)?.marks ?? 0;
  // Changes when a star or a Not interested is added or taken away: the PC then rescores both flags.
  return {
    embedWaiting: (waiting?.results.length ?? 0) > 0,
    interestingKey: `m${marks}:${likelyShare}`,
  };
}

/** The text an item is embedded from: what it is about, without the full body. */
function embedText(r: {
  subject: string;
  summary: string | null;
  key_points: string | null;
  tags: string | null;
  preheader: string | null;
  snippet: string | null;
  source_name: string | null;
  ks_marks: string | null;
}) {
  const points = parseList(r.key_points);
  const tags = parseList(r.tags);
  return [
    r.subject,
    r.summary ?? r.preheader ?? r.snippet ?? '',
    mainPoints(r.ks_marks),
    points.length ? points.join('; ') : '',
    tags.length ? `Topics: ${tags.join(', ')}` : '',
    r.source_name ? `From: ${r.source_name}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, TEXT_CHARS);
}

/** The article's own main-point and takeaway sentences (key sentences), in order, for what it's about. */
export function mainPoints(raw: string | null): string {
  if (!raw) return '';
  let marks: { kind?: string; quote?: string; fix?: string; textOffset?: number }[];
  try {
    marks = JSON.parse(raw) as typeof marks;
  } catch {
    return '';
  }
  if (!Array.isArray(marks)) return '';
  const text = marks
    .filter((m) => (m.kind === 'main' || m.kind === 'takeaway') && m.fix !== 'removed' && typeof m.quote === 'string')
    .sort((a, b) => (a.textOffset ?? 0) - (b.textOffset ?? 0))
    .map((m) => m.quote)
    .join(' ');
  return text ? `Main points: ${text}`.slice(0, POINTS_CHARS) : '';
}

export function registerEmbed(app: App) {
  /** The next items to embed, oldest first, so each one's older neighbours are already in the store. */
  app.post('/api/helper/embed/claim', async (c) => {
    const input = (await c.req.json().catch(() => ({}))) as { max?: number };
    const max = Math.min(Math.max(Number(input.max) || 32, 1), MAX_CLAIM);
    const rows = await c.env.DB.prepare(
      `SELECT items.id, items.subject, items.summary, items.key_points, items.tags, items.preheader, items.snippet, items.received_at,
         sources.name AS source_name,
         CASE WHEN items.ks_status = 'done' THEN (SELECT marks FROM key_sentences WHERE key_sentences.item_id = items.id) END AS ks_marks
       FROM ${FROM_WAITING} LEFT JOIN sources ON sources.id = items.source_id
       WHERE ${WAITING} ORDER BY items.received_at ASC LIMIT ?`,
    )
      .bind(max)
      .all<{
        id: string;
        subject: string;
        summary: string | null;
        key_points: string | null;
        tags: string | null;
        preheader: string | null;
        snippet: string | null;
        received_at: number;
        source_name: string | null;
        ks_marks: string | null;
      }>();
    const jobs: EmbedJob[] = rows.results.map((r) => ({ itemId: r.id, receivedAt: r.received_at, text: embedText(r) }));
    return c.json({ jobs });
  });

  /** Nearest older items for each embedded one. */
  app.post('/api/helper/embed/result', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { results?: EmbedResult[] } | null;
    const results = Array.isArray(input?.results) ? input.results.slice(0, MAX_CLAIM) : [];
    const t = now();
    const stmts = results
      .filter((r) => typeof r?.itemId === 'string')
      .map((r) => {
        const neighbours = (Array.isArray(r.neighbours) ? r.neighbours : [])
          .filter((n) => Array.isArray(n) && typeof n[0] === 'string' && Number.isFinite(n[1]))
          .slice(0, 20)
          .map(([id, sim]) => [id.slice(0, 64), Math.round(sim * 1000) / 1000]);
        return c.env.DB.prepare('UPDATE items SET embedded_at = ?, neighbours = ? WHERE id = ?').bind(t, JSON.stringify(neighbours), r.itemId);
      });
    if (stmts.length) await c.env.DB.batch(stmts);
    // Match the new items into stories straight away (oldest waiting first).
    if (stmts.length) await assignStories(c.env, stmts.length + 8).catch((err: unknown) => console.error('story matching failed', err));
    return c.json({ ok: true, saved: stmts.length });
  });

  /** Which items are marked Interesting, and which are flagged Likely interesting now. */
  app.get('/api/helper/likely', async (c) => {
    const settings = await loadSettings(c.env);
    const [stars, likely, notInterested, unlikely] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT id FROM items WHERE interesting_at IS NOT NULL ORDER BY interesting_at DESC LIMIT 500'),
      // Only flags recent enough for the PC to rescore, so this read doesn't grow now that flags stay after reading.
      c.env.DB.prepare('SELECT id FROM items INDEXED BY items_likely WHERE likely = 1 AND received_at >= ? ORDER BY received_at DESC LIMIT 2000').bind(
        now() - LIKELY_RECENT_DAYS * 86_400_000,
      ),
      c.env.DB.prepare("SELECT id, story_id FROM items INDEXED BY items_not_interested WHERE read_via = 'not_interested' ORDER BY read_at DESC LIMIT 500"),
      c.env.DB.prepare('SELECT id FROM items INDEXED BY items_unlikely WHERE likely = -1 AND received_at >= ? ORDER BY received_at DESC LIMIT 2000').bind(
        now() - LIKELY_RECENT_DAYS * 86_400_000,
      ),
    ]);
    const ids = (r: D1Result | undefined) => ((r?.results ?? []) as { id: string }[]).map((x) => x.id);
    // One news story you keep marking Not interested counts as one mark, so a long saga doesn't drown out the rest.
    const seenStory = new Set<string>();
    const marks: string[] = [];
    for (const r of (notInterested?.results ?? []) as { id: string; story_id: string | null }[]) {
      if (r.story_id) {
        if (seenStory.has(r.story_id)) continue;
        seenStory.add(r.story_id);
      }
      marks.push(r.id);
    }
    return c.json({
      interesting: ids(stars),
      likely: ids(likely),
      share: settings.tuning.likelyShare,
      notInterested: ids(notInterested),
      notInterestedMarks: marks,
      readFull: await readFullIds(c.env),
      unlikely: ids(unlikely),
    } satisfies LikelyState);
  });

  /** Flags changes only, so a rescore writes a handful of rows rather than every recent item. */
  app.post('/api/helper/likely', async (c) => {
    const input = (await c.req.json().catch(() => null)) as { set?: string[]; unset?: string[]; flag?: number } | null;
    // flag -1 = "Probably not for you"; anything else is Likely interesting (older helpers send no flag).
    const flag = input?.flag === -1 ? -1 : 1;
    let set = (Array.isArray(input?.set) ? input.set : []).filter((x) => typeof x === 'string').slice(0, 500);
    // Not Likely interesting from sources you only read by headline: refused, and the PC stops offering them.
    const refused: string[] = [];
    if (flag === 1 && set.length) {
      const sources = await headlineOnlySources(c.env);
      if (sources.length) {
        for (let i = 0; i < set.length; i += 40) {
          const chunk = set.slice(i, i + 40);
          // +source_id: look the few ids up by key, not by walking a big source.
          const rows = await c.env.DB.prepare(
            `SELECT id FROM items WHERE id IN (${chunk.map(() => '?').join(',')}) AND +source_id IN (${sources.map(() => '?').join(',')})`,
          )
            .bind(...chunk, ...sources)
            .all<{ id: string }>();
          for (const r of rows.results) refused.push(r.id);
        }
        const no = new Set(refused);
        set = set.filter((id) => !no.has(id));
      }
    }
    const unset = (Array.isArray(input?.unset) ? input.unset : []).filter((x) => typeof x === 'string').slice(0, 2000);
    const stmts = [
      // Likely interesting wins over Probably not for you; an "unset" only clears its own kind.
      ...set.map((id) =>
        flag === 1
          ? c.env.DB.prepare('UPDATE items SET likely = 1 WHERE id = ?').bind(id)
          : c.env.DB.prepare('UPDATE items SET likely = -1 WHERE id = ? AND likely IS NOT 1').bind(id),
      ),
      ...unset.map((id) => c.env.DB.prepare('UPDATE items SET likely = NULL WHERE id = ?1 AND likely = ?2').bind(id, flag)),
    ];
    for (let i = 0; i < stmts.length; i += 100) await c.env.DB.batch(stmts.slice(i, i + 100));
    return c.json({ ok: true, refused });
  });
}
