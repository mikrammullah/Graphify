// Brand launch site + consent-based, moderated story wall.
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { openStore } from './lib/db.js';
import { openBlobs } from './lib/blobs.js';
import { createNotifier } from './lib/notify.js';
import { legalConfig, REQUIRED_LEGAL, CONSENT_VERSION, consentTexts, addCalendarMonths } from './lib/legal.js';
import {
  LIMITS, AUDIO_MIME, validateSubmission, validateRemovalRequest, hashPassword, verifyPassword, verifyAgainstDummy,
  newToken, sha256, safeEqualHex, rateLimiter,
} from './lib/security.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
// The moderation desk is a React app (admin-ui/), built with `npm run build` into admin-ui/dist.
const ADMIN_DIST = path.join(ROOT, 'admin-ui', 'dist');
const HOUR = 3600_000;
const DAY = 24 * HOUR;

export function loadConfig(env = process.env) {
  const publicUrl = (env.PUBLIC_URL || '').replace(/\/+$/, '');
  const brandName = env.BRAND_NAME || 'Maison Atelier';
  const ssl = { off: false, require: { rejectUnauthorized: true }, 'no-verify': { rejectUnauthorized: false } }[env.DATABASE_SSL || 'off'];
  if (ssl === undefined) throw new Error('DATABASE_SSL must be one of: off, require, no-verify.');
  const cfg = {
    port: Number(env.PORT || 3000),
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    brandName,
    publicUrl,
    production: env.NODE_ENV === 'production',
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    sessionHours: Number(env.SESSION_HOURS || 12),
    submitLimitPerHour: Number(env.SUBMIT_LIMIT_PER_HOUR || 5),
    bootstrapAdmin: env.ADMIN_EMAIL && env.ADMIN_PASSWORD ? { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } : null,
    // Storage
    databaseUrl: env.DATABASE_URL || '',
    databaseSsl: ssl,
    s3: {
      bucket: env.S3_BUCKET || '',
      region: env.S3_REGION || '',
      endpoint: env.S3_ENDPOINT || '',
      accessKeyId: env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: env.S3_SECRET_ACCESS_KEY || '',
      forcePathStyle: env.S3_FORCE_PATH_STYLE === '1' || env.S3_FORCE_PATH_STYLE === 'true',
      prefix: env.S3_PREFIX ?? 'audio/',
    },
    // Alerts
    notifyWebhook: env.NOTIFY_WEBHOOK_URL || '',
    smtpUrl: env.SMTP_URL || '',
    alertEmailTo: env.ALERT_EMAIL_TO || '',
    alertEmailFrom: env.ALERT_EMAIL_FROM || '',
    // Removal requests and retention (all shown on the privacy notice)
    removalSlaHours: Number(env.REMOVAL_SLA_HOURS || 72),
    reminderHours: Number(env.REMINDER_HOURS || 12),
    reminderCheckMs: Number(env.REMINDER_CHECK_MS || 15 * 60_000),
    rejectedRetentionDays: Number(env.REJECTED_RETENTION_DAYS || 30),
    removalRetentionDays: Number(env.REMOVAL_RETENTION_DAYS || 90),
    auditRetentionDays: Number(env.AUDIT_RETENTION_DAYS || 730),
    backupRetentionDays: Number(env.BACKUP_KEEP || 14),
    adminDist: env.ADMIN_DIST_DIR || ADMIN_DIST,
    legal: legalConfig(env, brandName),
  };

  if (cfg.production) {
    const problems = [];
    if (!/^https:\/\//.test(publicUrl)) problems.push('PUBLIC_URL must be your https:// address.');
    const missing = REQUIRED_LEGAL.filter((k) => !env[k] && !(k === 'PRIVACY_EMAIL' && env.CONTACT_EMAIL));
    if (missing.length) problems.push(`Legal details missing (shown on /privacy and /terms): ${missing.join(', ')}.`);
    if (!cfg.notifyWebhook && !(cfg.smtpUrl && cfg.alertEmailTo))
      problems.push('Set NOTIFY_WEBHOOK_URL and/or SMTP_URL + ALERT_EMAIL_TO, or urgent removal requests would go unnoticed.');
    if (cfg.s3.bucket && !cfg.databaseUrl) problems.push('S3_BUCKET is set but DATABASE_URL is not: put the database somewhere durable too.');
    if (problems.length) throw new Error(`Cannot start in production:\n - ${problems.join('\n - ')}`);
  }
  return cfg;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const PAGES = { '/': 'index.html', '/privacy': 'privacy.html', '/terms': 'terms.html', '/withdraw': 'withdraw.html' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
// The desk's dialogs add one <style> tag for scroll locking; it carries this per-request nonce. Inline styles stay blocked otherwise.
const adminCsp = (nonce) => `${CSP}; style-src 'self' 'nonce-${nonce}'`;
const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)' };
const log = (msg, extra = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const fmtDue = (iso) => new Date(iso).toUTCString().replace(/:\d\d GMT$/, ' UTC');
function dueText(r, nowMs = Date.now()) {
  const hoursLeft = Math.round((Date.parse(r.target_at) - nowMs) / HOUR);
  const legalDays = Math.ceil((Date.parse(r.legal_due_at) - nowMs) / DAY);
  const target = hoursLeft >= 0 ? `target in ${hoursLeft}h` : `OVERDUE by ${-hoursLeft}h`;
  return `${target}; legal deadline ${fmtDue(r.legal_due_at)} (${legalDays} days)`;
}

export async function createApp(cfg = loadConfig()) {
  const store = await openStore(cfg);
  const blobs = await openBlobs(cfg);
  const notifier = await createNotifier(cfg);
  const CONSENT = consentTexts(cfg.legal);
  const cookieName = cfg.publicUrl.startsWith('https://') ? '__Host-sid' : 'sid';
  const now = () => new Date().toISOString();
  const adminUrl = `${cfg.publicUrl}/admin`;

  if (!cfg.databaseUrl) log('storage: SQLite file on local disk; DATA_DIR must be a persistent volume', { dataDir: cfg.dataDir });
  if (!notifier.channels.length) log('WARNING: no alert channel configured; urgent removal requests will only show on the moderation desk');

  // First-boot convenience: create the first moderator from env if none exist.
  if (cfg.bootstrapAdmin && (await store.adminCount()) === 0) {
    if (cfg.bootstrapAdmin.password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
    await store.insertAdmin(cfg.bootstrapAdmin.email.trim(), hashPassword(cfg.bootstrapAdmin.password), now());
    log('created first moderator account', { email: cfg.bootstrapAdmin.email });
  }

  const submitLimiter = rateLimiter({ max: cfg.submitLimitPerHour, windowMs: HOUR });
  const removalLimiter = rateLimiter({ max: 3, windowMs: HOUR });
  const loginLimiter = rateLimiter({ max: 10, windowMs: 15 * 60_000 });
  const withdrawLimiter = rateLimiter({ max: 20, windowMs: 15 * 60_000 });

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
  const currentAdmin = async (req) => {
    const token = getCookie(req, cookieName);
    return token ? store.session(sha256(token), Date.now()) : null;
  };
  const requireAdmin = async (req) => {
    const a = await currentAdmin(req);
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
    consent: { version: s.consent_version, text: s.consent_text, at: s.consent_at, social: s.consent_social, socialText: s.consent_social_text },
  });
  const removalView = (r) => ({
    id: r.id, kind: r.kind, username: r.username, contactEmail: r.contact_email, message: r.message, storyId: r.story_id,
    createdAt: r.created_at, targetAt: r.target_at, legalDueAt: r.legal_due_at, status: r.status,
    resolvedAt: r.resolved_at, resolvedBy: r.resolved_by, resolutionNote: r.resolution_note,
    overdue: r.status === 'open' && Date.parse(r.target_at) < Date.now(),
  });

  async function removeStory(s, actor, action, note = '') {
    if (s.audio_file) await blobs.delete(s.audio_file);
    const deleted = await store.deleteStory(s.id);
    if (deleted) await store.audit({ at: now(), actor, action, story_id: s.id, username: s.username, note });
    return deleted;
  }

  // ---------- removal requests & urgent reminders ----------
  async function openRemoval({ kind, username, contactEmail = '', message = '', storyId = null }) {
    const created = new Date();
    const r = {
      id: crypto.randomUUID(), kind, username, contact_email: contactEmail, message, story_id: storyId,
      created_at: created.toISOString(),
      target_at: new Date(created.getTime() + cfg.removalSlaHours * HOUR).toISOString(),
      legal_due_at: addCalendarMonths(created, 1).toISOString(),
    };
    await store.insertRemoval(r);
    await store.audit({ at: r.created_at, actor: kind === 'lost_link' ? 'requester' : 'system', action: `removal request (${kind})`, story_id: storyId, username });
    await remind(r, true);
    return r;
  }

  async function remind(r, isNew = false) {
    // Claim first so several server instances never send the same reminder twice.
    const claimed = await store.claimReminder(r.id, now(), new Date(Date.now() - cfg.reminderHours * HOUR + 60_000).toISOString());
    if (!claimed) return false;
    const what = r.kind === 'social_takedown'
      ? `@${r.username} withdrew a story they had allowed on social media. Delete any posts of it on ${cfg.legal.socialChannels}.`
      : `Removal request for @${r.username} (lost withdraw link). Verify it's theirs, delete it, reply to ${r.contact_email}.`;
    const subject = isNew ? `New removal request: @${r.username}` : `Reminder: removal request for @${r.username} still open`;
    await notifier.send({ urgent: true, subject, text: `${what}\n${dueText(r)}\nOpen the desk: ${adminUrl}` });
    return true;
  }

  async function maintenance() {
    const nowMs = Date.now();
    for (const r of await store.listRemovals('open')) await remind(r);
    for (const s of await store.oldRejected(new Date(nowMs - cfg.rejectedRetentionDays * DAY).toISOString()))
      await removeStory(s, 'system', 'purged', `declined > ${cfg.rejectedRetentionDays} days`);
    await store.purgeResolvedRemovals(new Date(nowMs - cfg.removalRetentionDays * DAY).toISOString());
    await store.purgeAudit(new Date(nowMs - cfg.auditRetentionDays * DAY).toISOString());
    await store.purgeSessions(nowMs);
  }
  const runMaintenance = () => maintenance().catch((e) => log('maintenance failed', { err: e.message }));
  const timer = setInterval(runMaintenance, cfg.reminderCheckMs);
  timer.unref();
  runMaintenance();

  // ---------- audio ----------
  async function serveAudio(req, res, s) {
    const size = s.audio_size ?? (await blobs.size(s.audio_file));
    const type = AUDIO_MIME[path.extname(s.audio_file).slice(1)] || 'application/octet-stream';
    const headers = { ...BASE_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': s.status === 'approved' ? 'public, max-age=3600' : 'private, no-store' };
    // Safari/iOS will not play audio unless the server honours Range requests.
    let range = null;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      const start = Math.max(0, m[1] ? Number(m[1]) : size - Number(m[2]));
      const end = Math.min(m[1] && m[2] ? Number(m[2]) : size - 1, size - 1);
      if (start > end) {
        res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      range = { start, end };
    }
    const body = await blobs.stream(s.audio_file, range);
    if (range) res.writeHead(206, { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': range.end - range.start + 1 });
    else res.writeHead(200, { ...headers, 'Content-Length': size });
    await pipeline(body, res).catch(() => res.destroy());
  }

  // ---------- API ----------
  async function api(req, res, url) {
    const { pathname } = url;
    const ip = clientIp(req);
    if (req.method === 'POST') checkOrigin(req);

    if (req.method === 'GET' && pathname === '/api/config') {
      return send(res, 200, {
        brandName: cfg.brandName,
        contactEmail: cfg.legal.contactEmail,
        consent: { version: CONSENT_VERSION, site: CONSENT.site, social: CONSENT.social },
        limits: { bodyMin: LIMITS.bodyMin, bodyMax: LIMITS.bodyMax, titleMax: LIMITS.titleMax },
        legal: {
          ...cfg.legal,
          slaHours: cfg.removalSlaHours,
          rejectedRetentionDays: cfg.rejectedRetentionDays,
          removalRetentionDays: cfg.removalRetentionDays,
          auditRetentionDays: cfg.auditRetentionDays,
          backupRetentionDays: cfg.backupRetentionDays,
        },
      }, { 'Cache-Control': 'no-cache' });
    }

    if (req.method === 'GET' && pathname === '/api/stories') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 24, 1), 60);
      const before = url.searchParams.get('before') || null;
      if (before && Number.isNaN(Date.parse(before))) throw new HttpError(400, 'Invalid cursor.');
      const rows = await store.publicPage(before, limit + 1);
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
        await blobs.put(audioFile, clean.audio.buf, AUDIO_MIME[clean.audio.ext]);
      }
      const ts = now();
      try {
        await store.insertStory({
          id, username: clean.username, title: clean.title, body: clean.body, audio_file: audioFile, audio_size: clean.audio?.buf.length ?? null,
          created_at: ts, consent_version: CONSENT_VERSION, consent_text: CONSENT.site, consent_at: ts,
          consent_social: clean.consentSocial, consent_social_text: clean.consentSocial ? CONSENT.social : '',
          withdraw_hash: sha256(withdrawToken),
        });
      } catch (e) {
        if (audioFile) await blobs.delete(audioFile).catch(() => {});
        throw e;
      }
      notifier.send({ subject: `New story from @${clean.username} is waiting for review`, text: `Open the desk: ${adminUrl}` });
      // The token goes in the URL fragment, which browsers never send to servers, so it stays out of logs.
      return send(res, 201, { ok: true, id, withdrawUrl: `${cfg.publicUrl}/withdraw#${id}.${withdrawToken}`, slaHours: cfg.removalSlaHours });
    }

    const withdraw = /^\/api\/stories\/([0-9a-f-]{36})\/withdraw$/.exec(pathname);
    if (req.method === 'POST' && withdraw) {
      if (withdrawLimiter(ip)) throw new HttpError(429, 'Too many attempts. Please try again later.');
      const { token } = await readJson(req);
      const s = await store.getStory(withdraw[1]);
      if (!s || !token || !safeEqualHex(sha256(String(token)), s.withdraw_hash)) throw new HttpError(404, 'This link is not valid, or the story has already been removed.');
      await removeStory(s, `author:@${s.username}`, 'withdrawn');
      // The site copy is gone. Copies on social media need a person to delete them.
      if (s.status === 'approved' && s.consent_social) await openRemoval({ kind: 'social_takedown', username: s.username, storyId: s.id });
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && pathname === '/api/removal-requests') {
      if (removalLimiter(ip)) throw new HttpError(429, 'Too many requests from your connection. Please email us instead.');
      const input = await readJson(req);
      if (input.website) return send(res, 201, { ok: true });
      const { ok, errors, clean } = validateRemovalRequest(input);
      if (!ok) throw new HttpError(422, 'Please fix the highlighted fields.', { fields: errors });
      const r = await openRemoval({ kind: 'lost_link', username: clean.username, contactEmail: clean.email, message: clean.message });
      return send(res, 201, { ok: true, slaHours: cfg.removalSlaHours, legalDueAt: r.legal_due_at });
    }

    const audio = /^\/api\/stories\/([0-9a-f-]{36})\/audio$/.exec(pathname);
    if (req.method === 'GET' && audio) {
      const s = await store.getStory(audio[1]);
      if (!s || !s.audio_file || (s.status !== 'approved' && !(await currentAdmin(req)))) throw new HttpError(404, 'Not found');
      return serveAudio(req, res, s);
    }

    // ---------- moderators ----------
    if (req.method === 'POST' && pathname === '/api/admin/login') {
      if (loginLimiter(ip)) throw new HttpError(429, 'Too many sign-in attempts. Wait 15 minutes and try again.');
      const { email, password } = await readJson(req);
      const admin = await store.adminByEmail(String(email || '').trim());
      const valid = admin ? verifyPassword(String(password || ''), admin.password_hash) : verifyAgainstDummy(String(password || ''));
      if (!admin || !valid) throw new HttpError(401, 'Email or password is incorrect.');
      const token = newToken();
      const maxAge = cfg.sessionHours * 3600;
      await store.insertSession(sha256(token), admin.id, Date.now() + maxAge * 1000);
      await store.audit({ at: now(), actor: admin.email, action: 'login' });
      return send(res, 200, { ok: true, email: admin.email }, { 'Set-Cookie': sessionCookie(token, maxAge) });
    }
    if (req.method === 'POST' && pathname === '/api/admin/logout') {
      const token = getCookie(req, cookieName);
      if (token) await store.deleteSession(sha256(token));
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
    }

    if (pathname.startsWith('/api/admin/')) {
      const admin = await requireAdmin(req);

      if (req.method === 'GET' && pathname === '/api/admin/me') return send(res, 200, { email: admin.email });

      // Everything the desk needs for its counts and the urgent banner, in one call.
      if (req.method === 'GET' && pathname === '/api/admin/summary') {
        const counts = { pending: 0, approved: 0, rejected: 0 };
        for (const r of await store.counts()) counts[r.status] = Number(r.n);
        const open = (await store.listRemovals('open')).map(removalView);
        return send(res, 200, {
          counts,
          removals: { open: open.length, overdue: open.filter((r) => r.overdue).length, nextTargetAt: open.map((r) => r.targetAt).sort()[0] || null, nextLegalDueAt: open.map((r) => r.legalDueAt).sort()[0] || null },
          alertChannels: notifier.channels,
        });
      }

      if (req.method === 'GET' && pathname === '/api/admin/stories') {
        const status = url.searchParams.get('status') || 'pending';
        if (!['pending', 'approved', 'rejected'].includes(status)) throw new HttpError(400, 'Unknown status.');
        return send(res, 200, { stories: (await store.byStatus(status)).map(adminView) });
      }

      if (req.method === 'GET' && pathname === '/api/admin/removals') {
        const status = url.searchParams.get('status') === 'done' ? 'done' : 'open';
        const list = await store.listRemovals(status);
        // Attach the stories currently matching each username, so the moderator can act in one place.
        const withMatches = await Promise.all(list.map(async (r) => ({ ...removalView(r), matches: (await store.byUsername(r.username)).map(adminView) })));
        return send(res, 200, { removals: status === 'done' ? withMatches.reverse() : withMatches });
      }

      const resolve = /^\/api\/admin\/removals\/([0-9a-f-]{36})\/resolve$/.exec(pathname);
      if (req.method === 'POST' && resolve) {
        const r = await store.getRemoval(resolve[1]);
        if (!r) throw new HttpError(404, 'Request not found.');
        if (r.status !== 'open') throw new HttpError(409, 'This request is already completed.');
        const note = String((await readJson(req)).note || '').trim().slice(0, 300);
        if (!note) throw new HttpError(422, 'Add a short note on what you did (for the record).', { fields: { note: 'Required' } });
        await store.resolveRemoval(r.id, now(), admin.email, note);
        await store.audit({ at: now(), actor: admin.email, action: `removal completed (${r.kind})`, story_id: r.story_id, username: r.username, note });
        return send(res, 200, { ok: true });
      }

      if (req.method === 'GET' && pathname === '/api/admin/audit') return send(res, 200, { entries: await store.auditList(200) });

      const m = /^\/api\/admin\/stories\/([0-9a-f-]{36})\/(approve|reject|delete)$/.exec(pathname);
      if (req.method === 'POST' && m) {
        const s = await store.getStory(m[1]);
        if (!s) throw new HttpError(404, 'This story no longer exists. It may have been withdrawn by its author.');
        const note = String((await readJson(req)).note || '').slice(0, 300);
        if (m[2] === 'delete') await removeStory(s, admin.email, 'deleted', note);
        else {
          const status = m[2] === 'approve' ? 'approved' : 'rejected';
          const action = m[2] === 'approve' ? 'approved' : s.status === 'approved' ? 'unpublished' : 'declined';
          await store.setStatus(s.id, status, now(), admin.email, note);
          await store.audit({ at: now(), actor: admin.email, action, story_id: s.id, username: s.username, note });
        }
        return send(res, 200, { ok: true });
      }
    }
    throw new HttpError(404, 'Not found');
  }

  // ---------- moderation desk (React app) ----------
  let adminHtml = null;
  async function serveAdmin(req, res, pathname) {
    const noindex = { 'X-Robots-Tag': 'noindex' };
    if (pathname.startsWith('/admin/assets/')) {
      const file = path.normalize(path.join(cfg.adminDist, pathname.slice('/admin/'.length)));
      if (!file.startsWith(path.join(cfg.adminDist, 'assets') + path.sep)) throw new HttpError(404, 'Not found');
      let data;
      try { data = await fsp.readFile(file); } catch { throw new HttpError(404, 'Not found'); }
      // File names carry a content hash, so they never change.
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Security-Policy': CSP, ...BASE_HEADERS, ...noindex });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    // Every other /admin path is a screen of the app: same page, the app routes it.
    if (adminHtml === null || !cfg.production) {
      try { adminHtml = await fsp.readFile(path.join(cfg.adminDist, 'index.html'), 'utf8'); } catch {
        log('admin-ui is not built', { dir: cfg.adminDist });
        res.writeHead(503, { 'Content-Type': MIME['.txt'], 'Cache-Control': 'no-store', ...BASE_HEADERS, ...noindex });
        return res.end('The moderation desk is not built. Run `npm run build` in brand-stories/, then restart.');
      }
    }
    const nonce = crypto.randomBytes(16).toString('base64');
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', 'Content-Security-Policy': adminCsp(nonce), ...BASE_HEADERS, ...noindex });
    res.end(req.method === 'HEAD' ? undefined : adminHtml.replaceAll('__CSP_NONCE__', nonce));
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
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache, 'Content-Security-Policy': CSP, ...BASE_HEADERS });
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
        await store.ping();
        return send(res, 200, { ok: true, db: store.kind, files: blobs.kind });
      }
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return await serveAdmin(req, res, url.pathname);
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (!err.status) log('unhandled error', { path: url.pathname, err: err.stack });
      if (!res.headersSent) send(res, err.status || (url.pathname === '/healthz' ? 503 : 500), { error: err.status ? err.message : 'Something went wrong on our side. Please try again.', ...(err.extra || {}) });
      else res.destroy();
    }
  });
  server.requestTimeout = 60_000; // slow mobile uploads of a 3-minute recording
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 65_000;
  server.maintenance = maintenance;
  server.on('close', () => { clearInterval(timer); store.close().catch(() => {}); });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let cfg;
  try { cfg = loadConfig(); } catch (e) { console.error(e.message); process.exit(1); }
  const server = await createApp(cfg);
  server.listen(cfg.port, () => log(`${cfg.brandName} listening`, { port: cfg.port }));
  const shutdown = (sig) => {
    log(`${sig} received, shutting down`);
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
