-- Everyday D1 reads, cut again (free plan: 5M rows read a day).
--
-- 1. Badge counts kept up to date by triggers instead of counted on every load.
--    /api/counts read every inbox row (~4k) each time; the helper's check-in read
--    every Not interested mark; Settings > AI read every summarised item for "done".
--    Now each is one row. The hourly cron recounts once a day in case anything drifts.
--    The WHEN clauses keep the triggers quiet unless a counted value really changes,
--    so the extra writes are one small row per change.
CREATE TABLE IF NOT EXISTS item_counts (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  inbox INTEGER NOT NULL DEFAULT 0,
  unread INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0,
  interesting INTEGER NOT NULL DEFAULT 0,
  ai_done INTEGER NOT NULL DEFAULT 0,
  -- Goes up whenever a star or a Not interested mark is added, moved or taken away
  -- (the PC rescores Likely interesting / Probably not for you when it changes).
  marks INTEGER NOT NULL DEFAULT 0,
  recounted_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR REPLACE INTO item_counts (id, inbox, unread, saved, interesting, ai_done, marks, recounted_at)
SELECT 1,
  (SELECT COUNT(*) FROM items INDEXED BY items_inbox_read WHERE status = 'inbox'),
  (SELECT COUNT(*) FROM items INDEXED BY items_inbox_read WHERE status = 'inbox' AND read_at IS NULL),
  (SELECT COUNT(*) FROM items INDEXED BY items_saved WHERE saved_at IS NOT NULL AND status != 'dropped'),
  (SELECT COUNT(*) FROM items INDEXED BY items_interesting WHERE interesting_at IS NOT NULL AND status != 'dropped'),
  (SELECT COUNT(*) FROM items INDEXED BY items_ai_queue WHERE ai_status = 'done'),
  0,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000;

CREATE TRIGGER IF NOT EXISTS item_counts_insert AFTER INSERT ON items BEGIN
  UPDATE item_counts SET
    inbox = inbox + (new.status = 'inbox'),
    unread = unread + (new.status = 'inbox' AND new.read_at IS NULL),
    saved = saved + (new.saved_at IS NOT NULL AND new.status != 'dropped'),
    interesting = interesting + (new.interesting_at IS NOT NULL AND new.status != 'dropped'),
    ai_done = ai_done + (new.ai_status IS 'done'),
    marks = marks + (new.interesting_at IS NOT NULL OR new.read_via IS 'not_interested')
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS item_counts_delete AFTER DELETE ON items BEGIN
  UPDATE item_counts SET
    inbox = inbox - (old.status = 'inbox'),
    unread = unread - (old.status = 'inbox' AND old.read_at IS NULL),
    saved = saved - (old.saved_at IS NOT NULL AND old.status != 'dropped'),
    interesting = interesting - (old.interesting_at IS NOT NULL AND old.status != 'dropped'),
    ai_done = ai_done - (old.ai_status IS 'done'),
    marks = marks + (old.interesting_at IS NOT NULL OR old.read_via IS 'not_interested')
  WHERE id = 1;
END;

CREATE TRIGGER IF NOT EXISTS item_counts_update AFTER UPDATE OF status, read_at, saved_at, interesting_at, ai_status, read_via ON items
WHEN (old.status = 'inbox') IS NOT (new.status = 'inbox')
  OR (old.status = 'dropped') IS NOT (new.status = 'dropped')
  OR (old.read_at IS NULL) IS NOT (new.read_at IS NULL)
  OR (old.saved_at IS NULL) IS NOT (new.saved_at IS NULL)
  OR old.interesting_at IS NOT new.interesting_at
  OR (old.ai_status IS 'done') IS NOT (new.ai_status IS 'done')
  OR (old.read_via IS 'not_interested') IS NOT (new.read_via IS 'not_interested')
  OR (new.read_via IS 'not_interested' AND old.read_at IS NOT new.read_at)
BEGIN
  UPDATE item_counts SET
    inbox = inbox + (new.status = 'inbox') - (old.status = 'inbox'),
    unread = unread + (new.status = 'inbox' AND new.read_at IS NULL) - (old.status = 'inbox' AND old.read_at IS NULL),
    saved = saved + (new.saved_at IS NOT NULL AND new.status != 'dropped') - (old.saved_at IS NOT NULL AND old.status != 'dropped'),
    interesting = interesting + (new.interesting_at IS NOT NULL AND new.status != 'dropped') - (old.interesting_at IS NOT NULL AND old.status != 'dropped'),
    ai_done = ai_done + (new.ai_status IS 'done') - (old.ai_status IS 'done'),
    marks = marks + (old.interesting_at IS NOT new.interesting_at
      OR (old.read_via IS 'not_interested') IS NOT (new.read_via IS 'not_interested')
      OR (new.read_via IS 'not_interested' AND old.read_at IS NOT new.read_at))
  WHERE id = 1;
END;

-- 2. Top sort: the old items_score index couldn't serve ORDER BY COALESCE(score, 0),
--    so each Top page sorted the whole inbox. This one matches the query exactly.
DROP INDEX IF EXISTS items_score;
CREATE INDEX IF NOT EXISTS items_top ON items(status, COALESCE(score, 0) DESC, received_at DESC, id DESC);

-- 3. Flood guard ("posts from this source in the last day"): read only the last day's rows,
--    not every item the source ever sent.
CREATE INDEX IF NOT EXISTS items_source_created ON items(source_id, created_at);

-- 4. "Maybe the same study": by publisher (and by year) newest first, without walking every study.
CREATE INDEX IF NOT EXISTS studies_publisher ON studies(publisher, last_seen DESC) WHERE publisher IS NOT NULL;
CREATE INDEX IF NOT EXISTS studies_year_seen ON studies(year, last_seen DESC) WHERE year IS NOT NULL;
