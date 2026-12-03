// Zero-dependency server for the brand launch site + moderated story wall.
// Storage: JSON file + audio files on local disk (see README for production caveats).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const DB_FILE = path.join(DATA_DIR, 'stories.json');

const PORT = Number(process.env.PORT || 3000);
const BRAND_NAME = process.env.BRAND_NAME || 'Maison Atelier';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || crypto.randomBytes(18).toString('base64url');

// The exact wording the storyteller agrees to. Stored with each story so you can prove what was consented to.
export const CONSENT_VERSION = '2026-12-v1';
export const CONSENT_TEXT =
  'I am the author of this story, I am at least 16 years old, and I give ' +
  BRAND_NAME +
  ' permission to review and publish my story, username and voice recording on its website and channels. I can ask for it to be removed at any time.';

const LIMITS = {
  usernameRe: /^[A-Za-z0-9_.]{2,24}$/,
  titleMax: 80,
  bodyMin: 40,
  bodyMax: 3000,
  audioMaxBytes: 6 * 1024 * 1024, // ~3 min of opus webm
  requestMaxBytes: 9 * 1024 * 1024,
  submissionsPerIpPerHour: 5,
};
const AUDIO_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3' };
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
};

// ---------- storage ----------
let stories = [];
let writeChain = Promise.resolve();

export async function loadDb() {
  await fsp.mkdir(AUDIO_DIR, { recursive: true });
  try {
    stories = JSON.parse(await fsp.readFile(DB_FILE, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    stories = [];
  }
}
function saveDb() {
  // Serialize writes; write to temp then rename so a crash never leaves a half-written file.
  writeChain = writeChain.then(async () => {
    const tmp = DB_FILE + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(stories, null, 2));
    await fsp.rename(tmp, DB_FILE);
  });
  return writeChain;
}

// ---------- helpers ----------
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}
function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.requestMaxBytes) {
        reject(Object.assign(new Error('Submission is too large.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}
function isAdmin(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const a = Buffer.from(token);
  const b = Buffer.from(ADMIN_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const publicView = (s) => ({
  id: s.id,
  username: s.username,
  title: s.title,
  body: s.body,
  hasAudio: Boolean(s.audioFile),
  publishedAt: s.reviewedAt,
});
const adminView = (s) => ({ ...publicView(s), status: s.status, createdAt: s.createdAt, consent: s.consent, reviewNote: s.reviewNote || '' });

const rate = new Map(); // ip -> [timestamps]
function rateLimited(ip) {
  const now = Date.now();
  const hits = (rate.get(ip) || []).filter((t) => now - t < 3600_000);
  if (hits.length >= LIMITS.submissionsPerIpPerHour) return true;
  hits.push(now);
  rate.set(ip, hits);
  return false;
}

// Exported for tests.
export function validateSubmission(input) {
  const errors = {};
  const username = String(input.username || '').trim();
  const title = String(input.title || '').trim();
  const body = String(input.body || '').replace(/\r\n/g, '\n').trim();
  if (!LIMITS.usernameRe.test(username)) errors.username = 'Use 2–24 letters, numbers, dots or underscores.';
  if (title.length > LIMITS.titleMax) errors.title = `Keep the title under ${LIMITS.titleMax} characters.`;
  if (body.length < LIMITS.bodyMin && !input.audio) errors.body = `Write at least ${LIMITS.bodyMin} characters, or record your voice.`;
  if (body.length > LIMITS.bodyMax) errors.body = `Keep your story under ${LIMITS.bodyMax} characters.`;
  if (input.consent !== true) errors.consent = 'We can only publish your story with your permission.';

  let audio = null;
  if (input.audio) {
    const m = /^data:(audio\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/i.exec(String(input.audio));
    const ext = m && AUDIO_TYPES[m[1].toLowerCase()];
    if (!ext) errors.audio = 'Unsupported audio format.';
    else {
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > LIMITS.audioMaxBytes) errors.audio = 'Recording is too long (max ~3 minutes).';
      else if (buf.length < 1000) errors.audio = 'Recording is empty.';
      else audio = { buf, ext };
    }
  }
  return { ok: Object.keys(errors).length === 0, errors, clean: { username, title, body, audio } };
}

// ---------- routes ----------
async function handleApi(req, res, url) {
  const { pathname } = url;

  if (req.method === 'GET' && pathname === '/api/config') {
    return send(res, 200, { brandName: BRAND_NAME, consentText: CONSENT_TEXT, consentVersion: CONSENT_VERSION, limits: { bodyMin: LIMITS.bodyMin, bodyMax: LIMITS.bodyMax, titleMax: LIMITS.titleMax } });
  }

  if (req.method === 'GET' && pathname === '/api/stories') {
    const list = stories.filter((s) => s.status === 'approved').sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));
    return send(res, 200, { stories: list.map(publicView) });
  }

  if (req.method === 'POST' && pathname === '/api/stories') {
    const ip = req.socket.remoteAddress || 'unknown';
    if (rateLimited(ip)) return send(res, 429, { error: 'Too many submissions. Please try again later.' });
    const input = await readJson(req);
    if (input.website) return send(res, 201, { ok: true }); // honeypot: silently drop bots
    const { ok, errors, clean } = validateSubmission(input);
    if (!ok) return send(res, 422, { error: 'Please fix the highlighted fields.', fields: errors });

    const id = crypto.randomUUID();
    let audioFile = null;
    if (clean.audio) {
      audioFile = `${id}.${clean.audio.ext}`;
      await fsp.writeFile(path.join(AUDIO_DIR, audioFile), clean.audio.buf);
    }
    stories.push({
      id,
      username: clean.username,
      title: clean.title,
      body: clean.body,
      audioFile,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      consent: { given: true, version: CONSENT_VERSION, text: CONSENT_TEXT, at: new Date().toISOString() },
    });
    await saveDb();
    return send(res, 201, { ok: true, id });
  }

  // Audio: public only once approved; admins can preview pending audio.
  const audioMatch = /^\/api\/stories\/([0-9a-f-]{36})\/audio$/.exec(pathname);
  if (req.method === 'GET' && audioMatch) {
    const s = stories.find((x) => x.id === audioMatch[1]);
    if (!s || !s.audioFile || (s.status !== 'approved' && !isAdmin(req))) return send(res, 404, { error: 'Not found' });
    const file = path.join(AUDIO_DIR, s.audioFile);
    const stat = await fsp.stat(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).slice(1)], 'Content-Length': stat.size, 'Cache-Control': 'private, max-age=300' });
    return fs.createReadStream(file).pipe(res);
  }

  if (pathname.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return send(res, 401, { error: 'Unauthorized' });

    if (req.method === 'GET' && pathname === '/api/admin/stories') {
      const status = url.searchParams.get('status') || 'pending';
      const list = stories.filter((s) => s.status === status).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const counts = { pending: 0, approved: 0, rejected: 0 };
      for (const s of stories) counts[s.status]++;
      return send(res, 200, { stories: list.map(adminView), counts });
    }

    const m = /^\/api\/admin\/stories\/([0-9a-f-]{36})\/(approve|reject|unpublish|delete)$/.exec(pathname);
    if (req.method === 'POST' && m) {
      const idx = stories.findIndex((x) => x.id === m[1]);
      if (idx === -1) return send(res, 404, { error: 'Not found' });
      const s = stories[idx];
      const { note } = await readJson(req);
      if (m[2] === 'delete') {
        // Hard delete: honours "remove my story" requests, including the audio file.
        if (s.audioFile) await fsp.rm(path.join(AUDIO_DIR, s.audioFile), { force: true });
        stories.splice(idx, 1);
      } else {
        s.status = m[2] === 'approve' ? 'approved' : 'rejected';
        s.reviewedAt = new Date().toISOString();
        s.reviewNote = String(note || '').slice(0, 300);
      }
      await saveDb();
      return send(res, 200, { ok: true });
    }
  }
  return send(res, 404, { error: 'Not found' });
}

async function serveStatic(req, res, pathname) {
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin') pathname = '/admin.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'Forbidden');
  try {
    const data = await fsp.readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self' blob:",
    });
    res.end(data);
  } catch {
    send(res, 404, 'Not found');
  }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
      return await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Something went wrong.' });
      if (!err.status) console.error(err);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await loadDb();
  createServer().listen(PORT, () => {
    console.log(`${BRAND_NAME} running at http://localhost:${PORT}`);
    console.log(`Moderation desk:  http://localhost:${PORT}/admin`);
    if (!process.env.ADMIN_TOKEN) console.log(`ADMIN_TOKEN not set — temporary token for this run: ${ADMIN_TOKEN}`);
  });
}
