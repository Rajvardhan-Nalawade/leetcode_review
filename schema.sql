-- LeetCode Review schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash     TEXT NOT NULL,
  pass_salt     TEXT NOT NULL,
  lc_username   TEXT,
  tz            TEXT NOT NULL DEFAULT 'UTC',
  remind        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,           -- unix seconds
  sync_floor    INTEGER NOT NULL,           -- ignore LeetCode solves older than this (unix seconds)
  last_sync_at  INTEGER NOT NULL DEFAULT 0,
  last_sync_ok  INTEGER NOT NULL DEFAULT 1,
  last_sync_msg TEXT NOT NULL DEFAULT '',
  last_reminded TEXT NOT NULL DEFAULT ''    -- local YYYY-MM-DD of last reminder e-mail
);
CREATE INDEX IF NOT EXISTS users_sync ON users(last_sync_at) WHERE lc_username IS NOT NULL;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- One row per problem a user is tracking. Every change is a single-row UPDATE,
-- so a review, a note and a background sync can never overwrite each other.
CREATE TABLE IF NOT EXISTS problems (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug      TEXT NOT NULL,
  title     TEXT NOT NULL,
  num       TEXT NOT NULL DEFAULT '',
  diff      TEXT NOT NULL DEFAULT '',
  notes     TEXT NOT NULL DEFAULT '',
  solved_on TEXT NOT NULL,                   -- local YYYY-MM-DD
  due       TEXT NOT NULL,                   -- local YYYY-MM-DD
  stage     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, slug)
);
CREATE INDEX IF NOT EXISTS problems_due ON problems(user_id, due);

CREATE TABLE IF NOT EXISTS reviews (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug    TEXT NOT NULL,
  day     TEXT NOT NULL,
  ok      INTEGER NOT NULL,
  auto    INTEGER NOT NULL DEFAULT 0,
  at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS reviews_user ON reviews(user_id, slug);

-- LeetCode submission ids already processed, so nothing is logged twice.
CREATE TABLE IF NOT EXISTS seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sub_id  TEXT NOT NULL,
  PRIMARY KEY (user_id, sub_id)
);

-- Shared cache of problem titles/numbers/difficulty, so we ask LeetCode once per problem, not once per user.
CREATE TABLE IF NOT EXISTS questions (
  slug  TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  num   TEXT NOT NULL DEFAULT '',
  diff  TEXT NOT NULL DEFAULT ''
);

-- Simple login throttling.
CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  n   INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);
