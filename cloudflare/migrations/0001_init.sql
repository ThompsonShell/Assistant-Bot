-- Assistant-Bot (Cloudflare) schema. Dates are local-day strings 'YYYY-MM-DD'.
CREATE TABLE vocab_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word TEXT NOT NULL,
  meaning TEXT NOT NULL,
  example TEXT,
  ease REAL NOT NULL DEFAULT 2.5,
  reps INTEGER NOT NULL DEFAULT 0,
  interval_days INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  last_reviewed TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_vocab_due ON vocab_cards (due_date);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  due_date TEXT,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  done_at TEXT
);

CREATE TABLE diary_entries (
  day TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE memory_facts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fact TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Guided conversation state (one row per chat), expires after 30 minutes.
CREATE TABLE conv_state (
  chat_id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

-- Idempotency for cron messages and webhook retries.
CREATE TABLE sent_log (
  key TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
CREATE TABLE kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
