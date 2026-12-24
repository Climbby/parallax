-- Community levels. Times are in seconds, dates are Unix milliseconds.
-- Tokens are never stored, only their SHA-256.

CREATE TABLE levels (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  author_token_hash TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  plays INTEGER NOT NULL DEFAULT 0,
  clears INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  wr_time REAL,
  wr_actions INTEGER,
  wr_holder TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE level_likes (
  level_id TEXT NOT NULL,
  voter_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (level_id, voter_hash)
);

CREATE TABLE level_scores (
  level_id TEXT NOT NULL,
  player_hash TEXT NOT NULL,
  player_name TEXT NOT NULL,
  best_time REAL NOT NULL,
  best_actions INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (level_id, player_hash)
);

CREATE INDEX idx_levels_popular ON levels (likes DESC, plays DESC);
CREATE INDEX idx_levels_newest ON levels (created_at DESC);
CREATE INDEX idx_scores_leaderboard ON level_scores (level_id, best_time ASC);
