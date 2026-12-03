// Brand launch site + consent-based, moderated story wall. No third-party dependencies.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './lib/db.js';
import {
  LIMITS, AUDIO_MIME, validateSubmission, hashPassword, verifyPassword, verifyAgainstDummy,
  newToken, sha256, safeEqualHex, rateLimiter,
} from './lib/security.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');

export function loadConfig(env = process.env) {
  const publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, '');
  const cfg = {
    port: Number(env.PORT || 3000),
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    brandName: env.BRAND_NAME || 'Maison Atelier',
    contactEmail: env.CONTACT_EMAIL || '',
    publicUrl,
    production: env.NODE_ENV === 'production',
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    sessionHours: Number(env.SESSION_HOURS || 12),
    rejectedRetentionDays: Number(env.REJECTED_RETENTION_DAYS || 30),
    submitLimitPerHour: Number(env.SUBMIT_LIMIT_PER_HOUR || 5),
    notifyWebhook: env.NOTIFY_WEBHOOK_URL || '',
    bootstrapAdmin: env.ADMIN_EMAIL && env.ADMIN_PASSWORD ? { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } : null,
  };
  if (cfg.production && !/^https:\/\//.test(publicUrl)) {
    throw new Error('PUBLIC_URL must be set to your https:// address when NODE_ENV=production.');
  }
  return cfg;
}

export const CONSENT_VERSION = '2026-12-v2';
const consentText = (brand) =>
  `I am the author of this story, I am at least 16 years old, and I give ${brand} permission to review and publish my story, ` +
  `username and voice recording on its website and channels. I can withdraw it at any time using my private link or by contacting ${brand}.`;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const PAGES = { '/': 'index.html', '/admin': 'admin.html', '/privacy': 'privacy.html', '/withdraw': 'withdraw.html' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)' };

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

export function createApp(cfg = loadConfig()) {
  const db = openDb(cfg.dataDir);
  const audioDir = path.join(cfg.dataDir, 'audio');
  const CONSENT_TEXT = consentText(cfg.brandName);
  const cookieName = cfg.publicUrl.startsWith('https://') ? '__Host-sid' : 'sid';
  const now = () => new Date().toISOString();

  // ---------- prepared statements ----------
  const q = {
    insertStory: db.prepare(`INSERT INTO stories (id, username, title, body, audio_file, status, created_at, consent_version, consent_text, consent_at, withdraw_hash)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`),
    getStory: db.prepare('SELECT * FROM stories WHERE id = ?'),
    publicPage: db.prepare(`SELECT id, username, title, body, audio_file, reviewed_at FROM stories
      WHERE status = 'approved' AND (? IS NULL OR reviewed_at < ?) ORDER BY reviewed_at DESC LIMIT ?`),
    byStatus: db.prepare('SELECT * FROM stories WHERE status = ? ORDER BY created_at DESC LIMIT 500'),
    counts: db.prepare('SELECT status, COUNT(*) AS n FROM stories GROUP BY status'),
    setStatus: db.prepare('UPDATE stories SET status = ?, reviewed_at = ?, reviewed_by = ?, review_note = ? WHERE id = ?'),
    deleteStory: db.prepare('DELETE FROM stories WHERE id = ?'),
    audit: db.prepare('INSERT INTO audit_log (at, actor, action, story_id, username, note) VALUES (?, ?, ?, ?, ?, ?)'),
    auditList: db.prepare('SELECT at, actor, action, story_id, username, note FROM audit_log ORDER BY id DESC LIMIT 200'),
    adminByEmail: db.prepare('SELECT * FROM admins WHERE email = ?'),
    adminCount: db.prepare('SELECT COUNT(*) AS n FROM admins'),
    insertAdmin: db.prepare('INSERT INTO admins (email, password_hash, created_at) VALUES (?, ?, ?)'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)'),
    session: db.prepare('SELECT a.id, a.email FROM sessions s JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?'),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    oldRejected: db.prepare("SELECT * FROM stories WHERE status = 'rejected' AND reviewed_at < ?"),
  };

  // First-boot convenience for Docker: create the first moderator from env if none exist.
  if (cfg.bootstrapAdmin && q.adminCount.get().n === 0) {
    if (cfg.bootstrapAdmin.password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
    q.insertAdmin.run(cfg.bootstrapAdmin.email.trim(), hashPassword(cfg.bootstrapAdmin.password), now());
    console.log(JSON.stringify({ t: now(), msg: 'created first moderator account', email: cfg.bootstrapAdmin.email }));
  }

  const submitLimiter = rateLimiter({ max: cfg.submitLimitPerHour, windowMs: 60 * 60 * 1000 });
  const loginLimiter = rateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const withdrawLimiter = rateLimiter({ max: 20, windowMs: 15 * 60 * 1000 });

  // ---------- helpers ----------
  const clientIp = (req) => {
    if (cfg.trustProxy) {
      const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (xff.length) return xff[xff.length - 1]; // the address our own proxy saw
    }
    return req.socket.remoteAddress || 'unknown';
  };
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...BASE_HEADERS, ...headers });
    res.end(JSON.stringify(body));
  };
  const readJson = (req) => new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return reject(new HttpError(415, 'Expected JSON.'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.requestMaxBytes) { reject(new HttpError(413, 'Submission is too large.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new HttpError(400, 'Invalid JSON.')); }
    });
    req.on('error', reject);
  });
  const getCookie = (req, name) => {
    for (const part of String(req.headers.cookie || '').split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === name) return v.join('=');
    }
    return '';
  };
  const sessionCookie = (value, maxAge) =>
    `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${cookieName.startsWith('__Host-') ? '; Secure' : ''}`;
  const currentAdmin = (req) => {
    const token = getCookie(req, cookieName);
    return token ? q.session.get(sha256(token), Date.now()) || null : null;
  };
  const requireAdmin = (req) => {
    const a = currentAdmin(req);
    if (!a) throw new HttpError(401, 'Please sign in.');
    return a;
  };
  // CSRF defence on top of SameSite=Strict: reject cross-site state-changing requests.
  const checkOrigin = (req) => {
    const origin = req.headers.origin;
    if (!origin) return;
    const expected = cfg.publicUrl ? new URL(cfg.publicUrl).origin : `http://${req.headers.host}`;
    if (origin !== expected) throw new HttpError(403, 'Cross-site request refused.');
  };
  const publicView = (s) => ({ id: s.id, username: s.username, title: s.title, body: s.body, hasAudio: Boolean(s.audio_file), publishedAt: s.reviewed_at });
  const adminView = (s) => ({
    ...publicView(s), status: s.status, createdAt: s.created_at, reviewedBy: s.reviewed_by, reviewNote: s.review_note,
    consent: { version: s.consent_version, text: s.consent_text, at: s.consent_at },
  });
  const removeStory = async (s, actor, action, note = '') => {
    if (s.audio_file) await fsp.rm(path.join(audioDir, s.audio_file), { force: true });
    q.deleteStory.run(s.id);
    q.audit.run(now(), actor, action, s.id, s.username, note);
  };
  const notify = (text) => {
    if (!cfg.notifyWebhook) return;
    // Works with Slack ("text") and Discord ("content") incoming webhooks. Never includes story content.
    fetch(cfg.notifyWebhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(5000) })
      .catch((e) => console.error(JSON.stringify({ t: now(), msg: 'notify failed', err: e.message })));
  };

  async function serveAudio(req, res, s) {
    const file = path.join(audioDir, s.audio_file);
    const { size } = await fsp.stat(file);
    const type = AUDIO_MIME[path.extname(file).slice(1)] || 'application/octet-stream';
    const headers = { ...BASE_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': s.status === 'approved' ? 'public, max-age=3600' : 'no-store' };
    // Safari/iOS will not play audio unless the server honours Range requests.
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : size - Number(m[2]);
      let end = m[1] && m[2] ? Number(m[2]) : size - 1;
      start = Math.max(0, start);
      end = Math.min(end, size - 1);
      if (start > end) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
  }

  // Rejected stories are deleted after the retention period promised in the privacy notice.
  async function purgeRejected() {
    const cutoff = new Date(Date.now() - cfg.rejectedRetentionDays * 86_400_000).toISOString();
    for (const s of q.oldRejected.all(cutoff)) await removeStory(s, 'system', 'purged', `rejected > ${cfg.rejectedRetentionDays} days`);
    q.purgeSessions.run(Date.now());
  }
  const purgeTimer = setInterval(() => purgeRejected().catch((e) => console.error(JSON.stringify({ t: now(), msg: 'purge failed', err: e.message }))), 6 * 3600_000);
  purgeTimer.unref();
  purgeRejected().catch(() => {});

  // ---------- API ----------
  async function api(req, res, url) {
    const { pathname } = url;
    const ip = clientIp(req);
    if (req.method === 'POST') checkOrigin(req);

    if (req.method === 'GET' && pathname === '/api/config') {
      return send(res, 200, { brandName: cfg.brandName, contactEmail: cfg.contactEmail, consentText: CONSENT_TEXT, consentVersion: CONSENT_VERSION, limits: { bodyMin: LIMITS.bodyMin, bodyMax: LIMITS.bodyMax, titleMax: LIMITS.titleMax } });
    }

    if (req.method === 'GET' && pathname === '/api/stories') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 24, 1), 60);
      const before = url.searchParams.get('before') || null;
      const rows = q.publicPage.all(before, before, limit + 1);
      const page = rows.slice(0, limit);
      return send(res, 200, { stories: page.map(publicView), nextBefore: rows.length > limit ? page[page.length - 1].reviewed_at : null }, { 'Cache-Control': 'no-cache' });
    }

    if (req.method === 'POST' && pathname === '/api/stories') {
      if (submitLimiter(ip)) throw new HttpError(429, 'Too many submissions from your connection. Please try again in an hour.');
      const input = await readJson(req);
      if (input.website) return send(res, 201, { ok: true }); // honeypot: pretend success to bots
      const { ok, errors, clean } = validateSubmission(input, { brandName: cfg.brandName });
      if (!ok) throw new HttpError(422, 'Please fix the highlighted fields.', { fields: errors });

      const id = crypto.randomUUID();
      const withdrawToken = newToken();
      let audioFile = null;
      if (clean.audio) {
        audioFile = `${id}.${clean.audio.ext}`;
        await fsp.writeFile(path.join(audioDir, audioFile), clean.audio.buf, { mode: 0o640 });
      }
      const ts = now();
      try {
        q.insertStory.run(id, clean.username, clean.title, clean.body, audioFile, ts, CONSENT_VERSION, CONSENT_TEXT, ts, sha256(withdrawToken));
      } catch (e) {
        if (audioFile) await fsp.rm(path.join(audioDir, audioFile), { force: true });
        throw e;
      }
      notify(`New story from @${clean.username} is waiting for review: ${cfg.publicUrl || ''}/admin`);
      // The token goes in the URL fragment, which browsers never send to servers, so it stays out of logs.
      return send(res, 201, { ok: true, id, withdrawUrl: `${cfg.publicUrl}/withdraw#${id}.${withdrawToken}` });
    }

    const withdraw = /^\/api\/stories\/([0-9a-f-]{36})\/withdraw$/.exec(pathname);
    if (req.method === 'POST' && withdraw) {
      if (withdrawLimiter(ip)) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const { token } = await readJson(req);
      const s = q.getStory.get(withdraw[1]);
      if (!s || !token || !safeEqualHex(sha256(String(token)), s.withdraw_hash)) throw new HttpError(404, 'This link is not valid, or the story has already been removed.');
      await removeStory(s, `author:@${s.username}`, 'withdrawn');
      return send(res, 200, { ok: true });
    }

    const audio = /^\/api\/stories\/([0-9a-f-]{36})\/audio$/.exec(pathname);
    if (req.method === 'GET' && audio) {
      const s = q.getStory.get(audio[1]);
      if (!s || !s.audio_file || (s.status !== 'approved' && !currentAdmin(req))) throw new HttpError(404, 'Not found');
      return serveAudio(req, res, s);
    }

    // ---------- moderators ----------
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      if (loginLimiter(ip)) throw new HttpError(429, 'Too many sign-in attempts. Wait 15 minutes and try again.');
      const { email, password } = await readJson(req);
      const admin = q.adminByEmail.get(String(email || '').trim());
      const valid = admin ? verifyPassword(String(password || ''), admin.password_hash) : verifyAgainstDummy(String(password || ''));
      if (!admin || !valid) throw new HttpError(401, 'Email or password is incorrect.');
      q.purgeSessions.run(Date.now());
      const token = newToken();
      const maxAge = cfg.sessionHours * 3600;
      q.insertSession.run(sha256(token), admin.id, Date.now() + maxAge * 1000);
      q.audit.run(now(), admin.email, 'login', null, null, '');
      return send(res, 200, { ok: true, email: admin.email }, { 'Set-Cookie': sessionCookie(token, maxAge) });
    }
    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const token = getCookie(req, cookieName);
      if (token) q.deleteSession.run(sha256(token));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }

    if (pathname.startsWith('/api/admin/')) {
      const admin = requireAdmin(req);

      if (req.method === 'GET' && pathname === '/api/admin/me') return send(res, 200, { email: admin.email });

      if (req.method === 'GET' && pathname === '/api/admin/stories') {
        const status = url.searchParams.get('status') || 'pending';
        if (!['pending', 'approved', 'rejected'].includes(status)) throw new HttpError(400, 'Unknown status.');
        const counts = { pending: 0, approved: 0, rejected: 0 };
        for (const r of q.counts.all()) counts[r.status] = r.n;
        return send(res, 200, { stories: q.byStatus.all(status).map(adminView), counts });
      }

      if (req.method === 'GET' && pathname === '/api/admin/audit') return send(res, 200, { entries: q.auditList.all() });

      const m = /^\/api\/admin\/stories\/([0-9a-f-]{36})\/(approve|reject|delete)$/.exec(pathname);
      if (req.method === 'POST' && m) {
        const s = q.getStory.get(m[1]);
        if (!s) throw new HttpError(404, 'This story no longer exists. It may have been withdrawn by its author.');
        const note = String((await readJson(req)).note || '').slice(0, 300);
        if (m[2] === 'delete') await removeStory(s, admin.email, 'deleted', note);
        else {
          const status = m[2] === 'approve' ? 'approved' : 'rejected';
          const action = m[2] === 'approve' ? 'approved' : s.status === 'approved' ? 'unpublished' : 'rejected';
          q.setStatus.run(status, now(), admin.email, note, s.id);
          q.audit.run(now(), admin.email, action, s.id, s.username, note);
        }
        return send(res, 200, { ok: true });
      }
    }
    throw new HttpError(404, 'Not found');
  }

  // ---------- static ----------
  async function serveStatic(req, res, pathname) {
    const rel = PAGES[pathname] || pathname.slice(1);
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, 'Not found');
    let data;
    try { data = await fsp.readFile(file); } catch {
      res.writeHead(404, { 'Content-Type': MIME['.html'], 'Content-Security-Policy': CSP, ...BASE_HEADERS });
      return res.end(await fsp.readFile(path.join(PUBLIC_DIR, '404.html')));
    }
    const ext = path.extname(file);
    const cache = ext === '.woff2' ? 'public, max-age=31536000, immutable' : ext === '.html' ? 'no-cache' : 'public, max-age=3600';
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, 'Content-Security-Policy': CSP, ...BASE_HEADERS, ...(pathname === '/admin' ? { 'X-Robots-Tag': 'noindex' } : {}) });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    const url = new URL(req.url, 'http://localhost');
    res.on('finish', () => {
      if (url.pathname !== '/healthz') console.log(JSON.stringify({ t: now(), method: req.method, path: url.pathname, status: res.statusCode, ms: Date.now() - started }));
    });
    try {
      if (url.pathname === '/healthz') {
        db.prepare('SELECT 1').get();
        return send(res, 200, { ok: true });
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (!err.status) console.error(JSON.stringify({ t: now(), msg: 'unhandled error', path: url.pathname, err: err.stack }));
      if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Something went wrong on our side. Please try again.', ...(err.extra || {}) });
      else res.destroy();
    }
  });
  server.requestTimeout = 60_000; // slow mobile uploads of a 3-minute recording
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 65_000;
  server.on('close', () => { clearInterval(purgeTimer); db.close(); });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let cfg;
  try { cfg = loadConfig(); } catch (e) { console.error(e.message); process.exit(1); }
  const server = createApp(cfg);
  server.listen(cfg.port, () => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: `${cfg.brandName} listening`, port: cfg.port, dataDir: cfg.dataDir }));
  });
  const shutdown = (sig) => {
    console.log(JSON.stringify({ t: new Date().toISOString(), msg: `${sig} received, shutting down` }));
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
