import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp, loadConfig } from '../server.js';
import { validateSubmission } from '../lib/security.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-'));
const cfg = loadConfig({ DATA_DIR: dataDir, BRAND_NAME: 'Maison Atelier', ADMIN_EMAIL: 'mod@brand.test', ADMIN_PASSWORD: 'correct horse battery', SUBMIT_LIMIT_PER_HOUR: '100' });
let server, base, cookie;

// Minimal valid file headers for each container type.
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 7)]);
const fakeAudio = 'data:audio/webm;base64,' + webm.toString('base64');
const json = { 'Content-Type': 'application/json' };
const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body) });
const asAdmin = () => ({ Cookie: cookie });
const submit = (over = {}) => post('/api/stories', { username: 'nadia.k', title: 'The coat', body: 'My grandmother wore a coat like this every winter in Lahore.', consent: true, ...over });

before(async () => {
  server = createApp(cfg).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const res = await post('/api/admin/login', { email: 'mod@brand.test', password: 'correct horse battery' });
  assert.equal(res.status, 200);
  cookie = res.headers.get('set-cookie').split(';')[0];
});
after(() => server.close());

test('validation: consent, username, reserved names, spoofed audio', () => {
  const r = validateSubmission({ username: 'a', body: 'x'.repeat(50), consent: false });
  assert.ok(r.errors.username && r.errors.consent);
  assert.ok(validateSubmission({ username: 'admin', body: 'x'.repeat(50), consent: true }).errors.username);
  assert.ok(validateSubmission({ username: 'maison_atelier_official', body: 'x'.repeat(50), consent: true }, { brandName: 'Maison Atelier' }).errors.username);
  assert.equal(validateSubmission({ username: 'nadia', body: '', consent: true, audio: fakeAudio }).ok, true, 'voice-only allowed');
  const spoof = 'data:audio/webm;base64,' + Buffer.alloc(4000, 60).toString('base64');
  assert.ok(validateSubmission({ username: 'nadia', body: 'x'.repeat(50), consent: true, audio: spoof }).errors.audio, 'bytes must match type');
});

test('login: wrong password rejected, admin API needs a session', async () => {
  assert.equal((await post('/api/admin/login', { email: 'mod@brand.test', password: 'nope' })).status, 401);
  assert.equal((await post('/api/admin/login', { email: 'ghost@brand.test', password: 'nope' })).status, 401);
  assert.equal((await fetch(base + '/api/admin/stories')).status, 401);
  assert.equal((await fetch(base + '/api/admin/stories', { headers: { Cookie: 'sid=forged' } })).status, 401);
});

test('story is private until approved, then public with audio (incl. Range for Safari)', async () => {
  const res = await submit({ audio: fakeAudio });
  assert.equal(res.status, 201);
  const { id, withdrawUrl } = await res.json();
  assert.match(withdrawUrl, new RegExp(`/withdraw#${id}\\.`));

  assert.equal((await (await fetch(base + '/api/stories')).json()).stories.length, 0);
  assert.equal((await fetch(`${base}/api/stories/${id}/audio`)).status, 404, 'pending audio is not public');
  assert.equal((await fetch(`${base}/api/stories/${id}/audio`, { headers: asAdmin() })).status, 200, 'moderator can preview');

  assert.equal((await post(`/api/admin/stories/${id}/approve`, {}, asAdmin())).status, 200);
  const pub = (await (await fetch(base + '/api/stories')).json()).stories;
  assert.equal(pub.length, 1);
  assert.equal(pub[0].username, 'nadia.k');
  assert.equal(pub[0].consent, undefined, 'consent record not exposed publicly');

  const ranged = await fetch(`${base}/api/stories/${id}/audio`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), `bytes 0-99/${webm.length}`);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);

  const audit = (await (await fetch(base + '/api/admin/audit', { headers: asAdmin() })).json()).entries;
  assert.ok(audit.some((e) => e.action === 'approved' && e.actor === 'mod@brand.test'));

  await post(`/api/admin/stories/${id}/delete`, {}, asAdmin());
});

test('author can withdraw with their private link, and only with it', async () => {
  const { id, withdrawUrl } = await (await submit({ audio: fakeAudio })).json();
  const token = withdrawUrl.split('.').pop();
  await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());

  assert.equal((await post(`/api/stories/${id}/withdraw`, { token: 'wrong' })).status, 404);
  assert.equal((await post(`/api/stories/${id}/withdraw`, { token })).status, 200);
  assert.equal((await (await fetch(base + '/api/stories')).json()).stories.length, 0);
  assert.equal(fs.readdirSync(path.join(dataDir, 'audio')).filter((f) => f.startsWith(id)).length, 0, 'audio file deleted');
  assert.equal((await post(`/api/stories/${id}/withdraw`, { token })).status, 404, 'link is single-use');
});

test('cross-site POSTs and non-JSON bodies are refused', async () => {
  assert.equal((await post('/api/admin/stories/00000000-0000-0000-0000-000000000000/approve', {}, { ...asAdmin(), Origin: 'https://evil.example' })).status, 403);
  const form = await fetch(base + '/api/stories', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'username=x' });
  assert.equal(form.status, 415);
});

test('missing consent returns 422 with field errors', async () => {
  const res = await submit({ consent: false });
  assert.equal(res.status, 422);
  assert.ok((await res.json()).fields.consent);
});

test('rejected stories are purged after the retention period', async () => {
  const { id } = await (await submit({ username: 'old_one' })).json();
  await post(`/api/admin/stories/${id}/reject`, {}, asAdmin());
  const db = new DatabaseSync(path.join(dataDir, 'stories.db'));
  db.prepare('UPDATE stories SET reviewed_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', id);
  db.close();
  // A fresh app instance runs the purge on start.
  const s2 = createApp(cfg);
  await new Promise((r) => setTimeout(r, 50));
  s2.close();
  const check = new DatabaseSync(path.join(dataDir, 'stories.db'));
  assert.equal(check.prepare('SELECT COUNT(*) n FROM stories WHERE id = ?').get(id).n, 0);
  check.close();
});

test('pagination returns a cursor', async () => {
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const { id } = await (await submit({ username: `user_${i}` })).json();
    await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());
    ids.push(id);
    await new Promise((r) => setTimeout(r, 5));
  }
  const p1 = await (await fetch(base + '/api/stories?limit=2')).json();
  assert.equal(p1.stories.length, 2);
  const p2 = await (await fetch(`${base}/api/stories?limit=2&before=${encodeURIComponent(p1.nextBefore)}`)).json();
  assert.equal(p2.stories.length, 1);
  assert.equal(p2.nextBefore, null);
});

test('static: pages, 404, traversal, security headers', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  for (const p of ['/privacy', '/withdraw', '/admin', '/fonts/inter-latin-400-normal.woff2']) assert.equal((await fetch(base + p)).status, 200, p);
  assert.equal((await fetch(base + '/nope')).status, 404);
  assert.notEqual((await fetch(base + '/..%2fserver.js')).status, 200);
  assert.equal((await fetch(base + '/healthz')).status, 200);
});

test('production config requires an https PUBLIC_URL', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /PUBLIC_URL/);
  assert.doesNotThrow(() => loadConfig({ NODE_ENV: 'production', PUBLIC_URL: 'https://brand.com' }));
});

test('submission rate limit returns 429', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-rl-'));
  const s = createApp(loadConfig({ DATA_DIR: dir, SUBMIT_LIMIT_PER_HOUR: '1' })).listen(0);
  const url = `http://127.0.0.1:${s.address().port}/api/stories`;
  const body = JSON.stringify({ username: 'sam', body: 'x'.repeat(60), consent: true });
  assert.equal((await fetch(url, { method: 'POST', headers: json, body })).status, 201);
  assert.equal((await fetch(url, { method: 'POST', headers: json, body })).status, 429);
  s.close();
});
