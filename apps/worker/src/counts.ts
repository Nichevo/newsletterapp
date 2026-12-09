import type { Env } from './env';
import { now } from './ids';

const DAY = 86_400_000;

/**
 * item_counts (migration 0055) is kept up to date by triggers. Once a day the
 * hourly cron counts again from scratch (a few thousand index rows), so a
 * missed change can't leave the badges wrong for long.
 */
export async function recountItemsIfDue(env: Env): Promise<void> {
  const t = now();
  const row = await env.DB.prepare('SELECT recounted_at FROM item_counts WHERE id = 1').first<{ recounted_at: number }>();
  if (row && t - row.recounted_at < DAY) return;
  await env.DB.prepare(
    `INSERT INTO item_counts (id, inbox, unread, saved, interesting, ai_done, marks, recounted_at)
     SELECT 1,
       (SELECT COUNT(*) FROM items INDEXED BY items_inbox_read WHERE status = 'inbox'),
       (SELECT COUNT(*) FROM items INDEXED BY items_inbox_read WHERE status = 'inbox' AND read_at IS NULL),
       (SELECT COUNT(*) FROM items INDEXED BY items_saved WHERE saved_at IS NOT NULL AND status != 'dropped'),
       (SELECT COUNT(*) FROM items INDEXED BY items_interesting WHERE interesting_at IS NOT NULL AND status != 'dropped'),
       (SELECT COUNT(*) FROM items INDEXED BY items_ai_queue WHERE ai_status = 'done'),
       0, ?1
     ON CONFLICT(id) DO UPDATE SET inbox = excluded.inbox, unread = excluded.unread, saved = excluded.saved,
       interesting = excluded.interesting, ai_done = excluded.ai_done, recounted_at = excluded.recounted_at`,
  )
    .bind(t)
    .run();
}
