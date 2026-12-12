-- Bring saved and starred articles back later (Settings > Reading > Bring back later).
-- Its own table: the items table is at D1's 100-column limit.
-- One row per article with a date set. Nothing scans it on a timer: the inbox asks
-- for rows already due through the small partial index below, so a check reads only
-- the articles that are due.
CREATE TABLE IF NOT EXISTS item_returns (
  item_id TEXT PRIMARY KEY,
  -- 'saved' | 'starred' | 'picked' (a date set by hand on an article that is neither)
  kind TEXT NOT NULL,
  -- When the date was set; Again later counts the same gap again from now.
  set_at INTEGER NOT NULL,
  -- When it comes back; NULL = not coming back ("Don't bring this one back").
  due_at INTEGER,
  -- Done in the Back again strip (or opened from it).
  done_at INTEGER,
  -- How many times Again later was tapped.
  times INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS item_returns_due ON item_returns (due_at) WHERE done_at IS NULL AND due_at IS NOT NULL;
