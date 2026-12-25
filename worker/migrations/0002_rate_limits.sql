-- Fixed-window request counters. A bucket is an action plus the SHA-256 of the caller's IP.
-- reset_at is Unix milliseconds.

CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);
