-- Morning catch-up per source: 'keep' = its articles always stay in the inbox
-- (never put into a theme to clear), 'no' = you turned down that suggestion,
-- NULL = the catch-up decides from how you read it.
ALTER TABLE sources ADD COLUMN catchup TEXT;
