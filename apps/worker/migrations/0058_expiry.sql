-- Expiring news, and a lasting record of what the app picks for you. Their own
-- tables: the items table is at D1's 100-column limit. Both are WITHOUT ROWID so a
-- new row is one write, and the indexes are partial so the hourly pass reads only
-- what is due.

-- One row per article the PC has labelled, or you have.
CREATE TABLE IF NOT EXISTS item_expiry (
  item_id TEXT PRIMARY KEY,
  kind TEXT,                 -- the PC's say: 'news' | 'information' | 'unsure'; NULL = not labelled by the PC
  rule INTEGER NOT NULL,     -- which version of the labelling rules (PICK_RULES.news)
  you TEXT,                  -- your say, which the PC never changes: 'news' | 'information' | 'keep' (never expires)
  at INTEGER NOT NULL,       -- when it was labelled
  -- News only: the small hours after it came in. It leaves the days in Settings after this, so
  -- changing the days needs no rewrite. NULL = nothing to wait for (information, kept, or already dealt with).
  clock_at INTEGER,
  -- What happened when it came due: 'expired' (left the inbox), 'practice' (would have), 'back' (put back),
  -- 'held' (protected, see why), 'done' (already read, archived or deleted), 'off' (expiry was switched off).
  outcome TEXT,
  why TEXT,                  -- held: the protection; expired: 'you' when you let it go yourself
  gone_at INTEGER            -- when it left, or would have; kept when it is put back
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS item_expiry_clock ON item_expiry (clock_at) WHERE clock_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS item_expiry_at ON item_expiry (at);
CREATE INDEX IF NOT EXISTS item_expiry_gone ON item_expiry (gone_at) WHERE gone_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS item_expiry_back ON item_expiry (item_id) WHERE outcome = 'back';
CREATE INDEX IF NOT EXISTS item_expiry_you ON item_expiry (at) WHERE you IS NOT NULL;

-- 'never' = nothing from this source expires; NULL = decided per article.
ALTER TABLE sources ADD COLUMN expires TEXT;

-- What was picked for you, when, why and by which version of the rules. Kept after the
-- flag on the item goes (reading it, or the PC changing its mind), so the picks can be judged later.
CREATE TABLE IF NOT EXISTS item_picks (
  item_id TEXT NOT NULL,
  pick TEXT NOT NULL,        -- 'likely' | 'unlikely' | 'key' | 'catchup'
  rule INTEGER NOT NULL,     -- PICK_RULES when it was picked; 0 = picked before this record started
  at INTEGER NOT NULL,       -- when it was first picked
  off_at INTEGER,            -- when it was dropped again; NULL = still picked, or picked until you dealt with it
  why TEXT,
  score REAL,                -- likely and unlikely: how close in meaning (0-1)
  PRIMARY KEY (item_id, pick)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS item_picks_at ON item_picks (pick, at);

-- The flags already there, so the record doesn't start empty. When they were set isn't known.
INSERT OR IGNORE INTO item_picks (item_id, pick, rule, at)
SELECT id, CASE likely WHEN 1 THEN 'likely' ELSE 'unlikely' END, 0, received_at FROM items WHERE likely IN (1, -1);

-- Where an article was opened from, on its 'open' event (no extra row).
ALTER TABLE events ADD COLUMN place TEXT;
