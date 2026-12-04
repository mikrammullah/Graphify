// Storage backends behind one async interface.
//   - SQLite (default): a single file on disk. Simple, for one server with a persistent disk.
//   - Postgres (set DATABASE_URL): managed databases on any host; the app keeps no state on its own disk.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const STORY_COLS = `id, username, title, body, audio_file, audio_size, status, created_at, reviewed_at, reviewed_by, review_note,
  consent_version, consent_text, consent_at, consent_social, consent_social_text, withdraw_hash`;

// ---------------------------------------------------------------- SQLite
const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY, username TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  audio_file TEXT, audio_size INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL, reviewed_at TEXT, reviewed_by TEXT, review_note TEXT NOT NULL DEFAULT '',
  consent_version TEXT NOT NULL, consent_text TEXT NOT NULL, consent_at TEXT NOT NULL,
  consent_social INTEGER NOT NULL DEFAULT 0, consent_social_text TEXT NOT NULL DEFAULT '',
  withdraw_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_status ON stories(status, reviewed_at);
CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, story_id TEXT, username TEXT, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS removal_requests (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('lost_link','social_takedown')),
  username TEXT NOT NULL, contact_email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', story_id TEXT,
  created_at TEXT NOT NULL, target_at TEXT NOT NULL, legal_due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  resolved_at TEXT, resolved_by TEXT, resolution_note TEXT NOT NULL DEFAULT '', last_reminded_at TEXT
);
CREATE INDEX IF NOT EXISTS removal_status ON removal_requests(status, created_at);
`;

function sqliteStore(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'stories.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SQLITE_SCHEMA);
  // Upgrade databases created by earlier versions.
  const cols = new Set(db.prepare('PRAGMA table_info(stories)').all().map((c) => c.name));
  for (const [col, def] of [['audio_size', 'INTEGER'], ['consent_social', 'INTEGER NOT NULL DEFAULT 0'], ['consent_social_text', "TEXT NOT NULL DEFAULT ''"]])
    if (!cols.has(col)) db.exec(`ALTER TABLE stories ADD COLUMN ${col} ${def}`);

  const cache = new Map();
  const st = (sql) => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
  const story = (r) => r && { ...r, consent_social: Boolean(r.consent_social) };
  return {
    kind: 'sqlite',
    async ping() { st('SELECT 1').get(); },
    async close() { db.close(); },
    async insertStory(s) {
      st(`INSERT INTO stories (${STORY_COLS}) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, NULL, '', ?, ?, ?, ?, ?, ?)`)
        .run(s.id, s.username, s.title, s.body, s.audio_file, s.audio_size, s.created_at, s.consent_version, s.consent_text, s.consent_at, s.consent_social ? 1 : 0, s.consent_social_text, s.withdraw_hash);
    },
    async getStory(id) { return story(st(`SELECT ${STORY_COLS} FROM stories WHERE id = ?`).get(id)); },
    async publicPage(before, limit) {
      return st(`SELECT id, username, title, body, audio_file, reviewed_at FROM stories WHERE status = 'approved' AND (? IS NULL OR reviewed_at < ?) ORDER BY reviewed_at DESC LIMIT ?`).all(before, before, limit);
    },
    async byStatus(status) { return st(`SELECT ${STORY_COLS} FROM stories WHERE status = ? ORDER BY created_at DESC LIMIT 500`).all(status).map(story); },
    async byUsername(username) { return st(`SELECT ${STORY_COLS} FROM stories WHERE username = ? COLLATE NOCASE ORDER BY created_at DESC LIMIT 50`).all(username).map(story); },
    async counts() { return st('SELECT status, COUNT(*) AS n FROM stories GROUP BY status').all(); },
    async setStatus(id, status, at, by, note) { st('UPDATE stories SET status = ?, reviewed_at = ?, reviewed_by = ?, review_note = ? WHERE id = ?').run(status, at, by, note, id); },
    async deleteStory(id) { return st('DELETE FROM stories WHERE id = ?').run(id).changes > 0; },
    async oldRejected(cutoff) { return st(`SELECT ${STORY_COLS} FROM stories WHERE status = 'rejected' AND reviewed_at < ?`).all(cutoff).map(story); },

    async audit(e) { st('INSERT INTO audit_log (at, actor, action, story_id, username, note) VALUES (?, ?, ?, ?, ?, ?)').run(e.at, e.actor, e.action, e.story_id ?? null, e.username ?? null, e.note ?? ''); },
    async auditList(limit) { return st('SELECT at, actor, action, story_id, username, note FROM audit_log ORDER BY id DESC LIMIT ?').all(limit); },
    async purgeAudit(cutoff) { st('DELETE FROM audit_log WHERE at < ?').run(cutoff); },

    async adminByEmail(email) { return st('SELECT * FROM admins WHERE email = ?').get(email); },
    async adminCount() { return st('SELECT COUNT(*) AS n FROM admins').get().n; },
    async insertAdmin(email, hash, at) { st('INSERT OR IGNORE INTO admins (email, password_hash, created_at) VALUES (?, ?, ?)').run(email, hash, at); },
    async setAdminPassword(id, hash) { st('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, id); st('DELETE FROM sessions WHERE admin_id = ?').run(id); },
    async insertSession(hash, adminId, expires) { st('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)').run(hash, adminId, expires); },
    async session(hash, now) { return st('SELECT a.id, a.email FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?').get(hash, now) || null; },
    async deleteSession(hash) { st('DELETE FROM sessions WHERE token_hash = ?').run(hash); },
    async purgeSessions(now) { st('DELETE FROM sessions WHERE expires_at <= ?').run(now); },

    async insertRemoval(r) {
      st(`INSERT INTO removal_requests (id, kind, username, contact_email, message, story_id, created_at, target_at, legal_due_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(r.id, r.kind, r.username, r.contact_email, r.message, r.story_id ?? null, r.created_at, r.target_at, r.legal_due_at);
    },
    async listRemovals(status) { return st('SELECT * FROM removal_requests WHERE status = ? ORDER BY created_at ASC LIMIT 500').all(status); },
    async getRemoval(id) { return st('SELECT * FROM removal_requests WHERE id = ?').get(id); },
    async resolveRemoval(id, at, by, note) { st(`UPDATE removal_requests SET status = 'done', resolved_at = ?, resolved_by = ?, resolution_note = ? WHERE id = ?`).run(at, by, note, id); },
    // Atomic: only one caller (or server instance) wins the right to send a given reminder.
    async claimReminder(id, now, notAfter) {
      return st(`UPDATE removal_requests SET last_reminded_at = ? WHERE id = ? AND status = 'open' AND (last_reminded_at IS NULL OR last_reminded_at < ?)`).run(now, id, notAfter).changes > 0;
    },
    async purgeResolvedRemovals(cutoff) { st(`DELETE FROM removal_requests WHERE status = 'done' AND resolved_at < ?`).run(cutoff); },
  };
}

// ---------------------------------------------------------------- Postgres
const PG_SCHEMA = `
CREATE TABLE IF NOT EXISTS stories (
  id UUID PRIMARY KEY, username TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  audio_file TEXT, audio_size INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at TIMESTAMPTZ NOT NULL, reviewed_at TIMESTAMPTZ, reviewed_by TEXT, review_note TEXT NOT NULL DEFAULT '',
  consent_version TEXT NOT NULL, consent_text TEXT NOT NULL, consent_at TIMESTAMPTZ NOT NULL,
  consent_social BOOLEAN NOT NULL DEFAULT FALSE, consent_social_text TEXT NOT NULL DEFAULT '',
  withdraw_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stories_status ON stories(status, reviewed_at);
CREATE INDEX IF NOT EXISTS stories_username ON stories(lower(username));
CREATE TABLE IF NOT EXISTS admins (id SERIAL PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS admins_email ON admins(lower(email));
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, story_id TEXT, username TEXT, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS removal_requests (
  id UUID PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('lost_link','social_takedown')),
  username TEXT NOT NULL, contact_email TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', story_id TEXT,
  created_at TIMESTAMPTZ NOT NULL, target_at TIMESTAMPTZ NOT NULL, legal_due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  resolved_at TIMESTAMPTZ, resolved_by TEXT, resolution_note TEXT NOT NULL DEFAULT '', last_reminded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS removal_status ON removal_requests(status, created_at);
`;

async function postgresStore(url, { ssl } = {}) {
  const { default: pg } = await import('pg');
  // Return timestamps as ISO strings, the same shape the SQLite backend returns.
  pg.types.setTypeParser(1184, (v) => new Date(v).toISOString());
  pg.types.setTypeParser(20, (v) => Number(v));
  const pool = new pg.Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30_000, ssl });
  pool.on('error', (e) => console.error(JSON.stringify({ t: new Date().toISOString(), msg: 'postgres pool error', err: e.message })));
  // Serialize schema creation across instances starting at the same time.
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(4242001)');
    await c.query(PG_SCHEMA);
  } finally {
    await c.query('SELECT pg_advisory_unlock(4242001)').catch(() => {});
    c.release();
  }
  const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
  const one = async (sql, params) => (await q(sql, params))[0];
  const story = (r) => r && { ...r, id: String(r.id) };
  return {
    kind: 'postgres',
    async ping() { await q('SELECT 1'); },
    async close() { await pool.end(); },
    async insertStory(s) {
      await q(`INSERT INTO stories (${STORY_COLS}) VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,NULL,NULL,'',$8,$9,$10,$11,$12,$13)`,
        [s.id, s.username, s.title, s.body, s.audio_file, s.audio_size, s.created_at, s.consent_version, s.consent_text, s.consent_at, Boolean(s.consent_social), s.consent_social_text, s.withdraw_hash]);
    },
    async getStory(id) { return story(await one(`SELECT ${STORY_COLS} FROM stories WHERE id = $1`, [id])); },
    async publicPage(before, limit) {
      return (await q(`SELECT id, username, title, body, audio_file, reviewed_at FROM stories WHERE status = 'approved' AND ($1::timestamptz IS NULL OR reviewed_at < $1) ORDER BY reviewed_at DESC LIMIT $2`, [before, limit])).map(story);
    },
    async byStatus(status) { return (await q(`SELECT ${STORY_COLS} FROM stories WHERE status = $1 ORDER BY created_at DESC LIMIT 500`, [status])).map(story); },
    async byUsername(username) { return (await q(`SELECT ${STORY_COLS} FROM stories WHERE lower(username) = lower($1) ORDER BY created_at DESC LIMIT 50`, [username])).map(story); },
    async counts() { return q('SELECT status, COUNT(*)::int AS n FROM stories GROUP BY status'); },
    async setStatus(id, status, at, by, note) { await q('UPDATE stories SET status = $1, reviewed_at = $2, reviewed_by = $3, review_note = $4 WHERE id = $5', [status, at, by, note, id]); },
    async deleteStory(id) { return (await pool.query('DELETE FROM stories WHERE id = $1', [id])).rowCount > 0; },
    async oldRejected(cutoff) { return (await q(`SELECT ${STORY_COLS} FROM stories WHERE status = 'rejected' AND reviewed_at < $1`, [cutoff])).map(story); },

    async audit(e) { await q('INSERT INTO audit_log (at, actor, action, story_id, username, note) VALUES ($1,$2,$3,$4,$5,$6)', [e.at, e.actor, e.action, e.story_id ?? null, e.username ?? null, e.note ?? '']); },
    async auditList(limit) { return q('SELECT at, actor, action, story_id, username, note FROM audit_log ORDER BY id DESC LIMIT $1', [limit]); },
    async purgeAudit(cutoff) { await q('DELETE FROM audit_log WHERE at < $1', [cutoff]); },

    async adminByEmail(email) { return one('SELECT * FROM admins WHERE lower(email) = lower($1)', [email]); },
    async adminCount() { return (await one('SELECT COUNT(*)::int AS n FROM admins')).n; },
    async insertAdmin(email, hash, at) { await q('INSERT INTO admins (email, password_hash, created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [email, hash, at]); },
    async setAdminPassword(id, hash) { await q('UPDATE admins SET password_hash = $1 WHERE id = $2', [hash, id]); await q('DELETE FROM sessions WHERE admin_id = $1', [id]); },
    async insertSession(hash, adminId, expires) { await q('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES ($1,$2,$3)', [hash, adminId, expires]); },
    async session(hash, now) { return (await one('SELECT a.id, a.email FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = $1 AND s.expires_at > $2', [hash, now])) || null; },
    async deleteSession(hash) { await q('DELETE FROM sessions WHERE token_hash = $1', [hash]); },
    async purgeSessions(now) { await q('DELETE FROM sessions WHERE expires_at <= $1', [now]); },

    async insertRemoval(r) {
      await q('INSERT INTO removal_requests (id, kind, username, contact_email, message, story_id, created_at, target_at, legal_due_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [r.id, r.kind, r.username, r.contact_email, r.message, r.story_id ?? null, r.created_at, r.target_at, r.legal_due_at]);
    },
    async listRemovals(status) { return (await q('SELECT * FROM removal_requests WHERE status = $1 ORDER BY created_at ASC LIMIT 500', [status])).map(story); },
    async getRemoval(id) { return story(await one('SELECT * FROM removal_requests WHERE id = $1', [id])); },
    async resolveRemoval(id, at, by, note) { await q(`UPDATE removal_requests SET status = 'done', resolved_at = $1, resolved_by = $2, resolution_note = $3 WHERE id = $4`, [at, by, note, id]); },
    async claimReminder(id, now, notAfter) {
      return (await pool.query(`UPDATE removal_requests SET last_reminded_at = $1 WHERE id = $2 AND status = 'open' AND (last_reminded_at IS NULL OR last_reminded_at < $3)`, [now, id, notAfter])).rowCount > 0;
    },
    async purgeResolvedRemovals(cutoff) { await q(`DELETE FROM removal_requests WHERE status = 'done' AND resolved_at < $1`, [cutoff]); },
  };
}

export async function openStore(cfg) {
  if (cfg.databaseUrl) return postgresStore(cfg.databaseUrl, { ssl: cfg.databaseSsl });
  return sqliteStore(cfg.dataDir);
}
