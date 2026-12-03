// SQLite storage (built into Node 22.5+). One file, WAL mode, safe for a single server process.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stories (
  id                TEXT PRIMARY KEY,
  username          TEXT NOT NULL,
  title             TEXT NOT NULL DEFAULT '',
  body              TEXT NOT NULL DEFAULT '',
  audio_file        TEXT,
  status            TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at        TEXT NOT NULL,
  reviewed_at       TEXT,
  reviewed_by       TEXT,
  review_note       TEXT NOT NULL DEFAULT '',
  consent_version   TEXT NOT NULL,
  consent_text      TEXT NOT NULL,
  consent_at        TEXT NOT NULL,
  withdraw_hash     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_status ON stories(status, reviewed_at);

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  admin_id    INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

-- Who did what, kept even after a story is deleted (no story content is stored here).
CREATE TABLE IF NOT EXISTS audit_log (
  id        INTEGER PRIMARY KEY,
  at        TEXT NOT NULL,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  story_id  TEXT,
  username  TEXT,
  note      TEXT NOT NULL DEFAULT ''
);
`;

export function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'audio'), { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'stories.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}
