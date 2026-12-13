-- Lean (left to right) and establishment (anti to pro) ratings, the way verity.news does
-- it: each source is rated on two 1-5 scales by the PC's model from its recent posts,
-- and your own say always wins. Articles about politics and society get their own
-- rating as a hint, written with the summary. Their own tables: the items table is at
-- D1's 100-column limit.

-- One row per source the PC has rated, is waiting to rate, or you have rated.
CREATE TABLE IF NOT EXISTS source_bias (
  source_id TEXT PRIMARY KEY,
  -- The PC's say. political: 1 = covers politics or society, 0 = Not political, NULL = not rated yet.
  political INTEGER,
  lean REAL,            -- 1 left .. 5 right
  estab REAL,           -- 1 anti-establishment .. 5 pro-establishment
  conf TEXT,            -- 'high' | 'medium' | 'low'
  why TEXT,
  model TEXT,
  posts INTEGER,        -- how many recent posts it read
  rated_at INTEGER,
  -- Your say, which the PC never changes. NULL = go with the PC's.
  political_you INTEGER,
  lean_you REAL,
  estab_you REAL,
  -- A public rating to check against (AllSides, when its file is imported).
  ref_lean REAL,
  ref_name TEXT,
  -- Waiting for the PC since this time; NULL = nothing to do.
  due_at INTEGER,
  claimed_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS source_bias_due ON source_bias (due_at) WHERE due_at IS NOT NULL;

-- The PC's hint for one article (only articles about politics, policy, the economy or society).
CREATE TABLE IF NOT EXISTS item_bias (
  item_id TEXT PRIMARY KEY,
  source_id TEXT,
  lean REAL,
  estab REAL,
  why TEXT,
  loaded TEXT,          -- JSON list of loaded words copied from the text
  model TEXT,
  wrong INTEGER NOT NULL DEFAULT 0, -- you said the hint is not right: it stays hidden
  at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS item_bias_source ON item_bias (source_id);

-- PC time spent rating sources, for the usage caps and Statistics.
CREATE TABLE IF NOT EXISTS bias_runs (
  id TEXT PRIMARY KEY,
  source_id TEXT,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  seconds REAL,
  watts REAL,
  ok INTEGER NOT NULL,
  error TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS bias_runs_at ON bias_runs (at);
