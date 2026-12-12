import type { Hono } from 'hono';
import type { BackAgainEntry, BringBack, ItemSummary } from '@newsletterapp/shared';
import type { AppVariables, Env } from './env';
import { loadSettings } from './settings';

/**
 * Bring saved and starred articles back later. Saving or starring sets a date from
 * Settings > Reading > Bring back later (unless off); any article can have its own date.
 * When it is due it shows in the inbox's Back again strip until you open it, tap Done,
 * or put it off with Again later. Rows live in item_returns (migration 0056).
 */

const DAY = 86_400_000;

interface ReturnRow {
  item_id: string;
  kind: string;
  set_at: number;
  due_at: number | null;
  done_at: number | null;
}

function toBringBack(r: ReturnRow): BringBack {
  return {
    kind: r.kind === 'starred' || r.kind === 'picked' ? r.kind : 'saved',
    dueAt: r.due_at,
    setAt: r.set_at,
    doneAt: r.done_at,
  };
}

/** After a save or a star: a date from the settings, unless off or the article already has one. */
export async function startReturn(env: Env, itemId: string, kind: 'saved' | 'starred', at: number): Promise<void> {
  const settings = await loadSettings(env);
  const days = kind === 'saved' ? settings.bringBack.savedDays : settings.bringBack.starredDays;
  if (!days) return;
  await env.DB.prepare('INSERT INTO item_returns (item_id, kind, set_at, due_at) VALUES (?, ?, ?, ?) ON CONFLICT(item_id) DO NOTHING')
    .bind(itemId, kind, at, at + days * DAY)
    .run();
}

/**
 * After taking off a save or a star: once it is neither saved nor starred, its date
 * goes too (a date picked by hand on an article that was neither stays).
 */
export async function stopReturn(env: Env, itemId: string): Promise<void> {
  await env.DB.prepare(
    `DELETE FROM item_returns WHERE item_id = ?1 AND kind != 'picked'
       AND NOT EXISTS (SELECT 1 FROM items WHERE id = ?1 AND (saved_at IS NOT NULL OR interesting_at IS NOT NULL))`,
  )
    .bind(itemId)
    .run();
}

/** Fills in bringBack on the given items (one read per item with a date). */
export async function attachReturns(env: Env, items: ItemSummary[]): Promise<void> {
  if (!items.length) return;
  const byId = new Map<string, ReturnRow>();
  for (let i = 0; i < items.length; i += 90) {
    const ids = items.slice(i, i + 90).map((x) => x.id);
    const rows = await env.DB.prepare(`SELECT * FROM item_returns WHERE item_id IN (${ids.map(() => '?').join(',')})`)
      .bind(...ids)
      .all<ReturnRow>();
    for (const r of rows.results) byId.set(r.item_id, r);
  }
  for (const it of items) {
    const r = byId.get(it.id);
    it.bringBack = r ? toBringBack(r) : null;
  }
}

/** Articles due now and not yet dealt with, soonest due first. */
export async function dueReturns(env: Env, at: number, limit = 30): Promise<ReturnRow[]> {
  const rows = await env.DB.prepare(
    'SELECT * FROM item_returns INDEXED BY item_returns_due WHERE done_at IS NULL AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at LIMIT ?',
  )
    .bind(at, limit)
    .all<ReturnRow>();
  return rows.results;
}

/** Validates a date from the app: a time in ms within ten years, or null for "don't bring it back". */
function parseDue(v: unknown, at: number): number | null | undefined {
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < at - DAY || n > at + 3650 * DAY) return undefined;
  return Math.round(n);
}

export function registerReturns(
  app: Hono<{ Bindings: Env; Variables: AppVariables }>,
  loadItems: (env: Env, ids: string[]) => Promise<ItemSummary[]>,
): void {
  /** Set or change an article's date ({ dueAt: ms } or { dueAt: null } for "don't bring it back"). */
  app.put('/api/items/:id/bring-back', async (c) => {
    const id = c.req.param('id');
    const at = Date.now();
    const input = (await c.req.json().catch(() => null)) as { dueAt?: unknown } | null;
    const due = parseDue(input?.dueAt, at);
    if (due === undefined) return c.json({ error: 'dueAt must be a time or null' }, 400);
    const item = await c.env.DB.prepare('SELECT saved_at, interesting_at FROM items WHERE id = ?')
      .bind(id)
      .first<{ saved_at: number | null; interesting_at: number | null }>();
    if (!item) return c.json({ error: 'not found' }, 404);
    const kind = item.saved_at ? 'saved' : item.interesting_at ? 'starred' : 'picked';
    // A new date starts it afresh: it can come back again even if it was Done before.
    const row = await c.env.DB.prepare(
      `INSERT INTO item_returns (item_id, kind, set_at, due_at) VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(item_id) DO UPDATE SET set_at = ?3, due_at = ?4, done_at = NULL, kind = CASE WHEN ?2 = 'picked' THEN 'picked' ELSE item_returns.kind END
       RETURNING *`,
    )
      .bind(id, kind, at, due)
      .first<ReturnRow>();
    return c.json({ bringBack: row ? toBringBack(row) : null });
  });

  /** The inbox's Back again strip. */
  app.get('/api/back-again', async (c) => {
    const rows = await dueReturns(c.env, Date.now());
    if (!rows.length) return c.json({ entries: [] });
    const items = await loadItems(
      c.env,
      rows.map((r) => r.item_id),
    );
    const byId = new Map(items.map((i) => [i.id, i]));
    const entries: BackAgainEntry[] = [];
    for (const r of rows) {
      const item = byId.get(r.item_id);
      // Deleted or blocked since: no longer worth bringing back.
      if (!item || item.status === 'dropped') continue;
      entries.push({ item, bringBack: toBringBack(r) });
    }
    return c.json({ entries });
  });

  /**
   * Back again actions: done (opened it, or Done), undo (Undo of either), later (the same gap
   * again from now, or { dueAt } for a date you picked).
   */
  app.post('/api/back-again/:id/:action', async (c) => {
    const id = c.req.param('id');
    const action = c.req.param('action');
    const at = Date.now();
    let row: ReturnRow | null = null;
    if (action === 'done') {
      row = await c.env.DB.prepare('UPDATE item_returns SET done_at = COALESCE(done_at, ?) WHERE item_id = ? RETURNING *').bind(at, id).first<ReturnRow>();
    } else if (action === 'undo') {
      // Undo of Done or Again later: back to the date and gap it had ({ dueAt, setAt } as before).
      const input = (await c.req.json().catch(() => null)) as { dueAt?: unknown; setAt?: unknown } | null;
      const due = parseDue(input?.dueAt, at - 3650 * DAY);
      const setAt = Number(input?.setAt);
      if (!due || !Number.isFinite(setAt) || setAt > at) return c.json({ error: 'dueAt and setAt required' }, 400);
      row = await c.env.DB.prepare('UPDATE item_returns SET done_at = NULL, due_at = ?, set_at = ?, times = MAX(times - 1, 0) WHERE item_id = ? RETURNING *')
        .bind(due, Math.round(setAt), id)
        .first<ReturnRow>();
    } else if (action === 'later') {
      const input = (await c.req.json().catch(() => null)) as { dueAt?: unknown } | null;
      const picked = input?.dueAt === undefined ? undefined : parseDue(input.dueAt, at);
      if (input?.dueAt !== undefined && !picked) return c.json({ error: 'dueAt must be a time' }, 400);
      // Same gap again: as long as it waited last time (at least a day).
      row = await c.env.DB.prepare(
        `UPDATE item_returns SET due_at = COALESCE(?2, ?1 + MAX(COALESCE(due_at, ?1) - set_at, ${DAY})), set_at = ?1, done_at = NULL, times = times + 1
         WHERE item_id = ?3 RETURNING *`,
      )
        .bind(at, picked ?? null, id)
        .first<ReturnRow>();
    } else {
      return c.json({ error: 'unknown action' }, 404);
    }
    if (!row) return c.json({ error: 'not found' }, 404);
    return c.json({ bringBack: toBringBack(row) });
  });
}
