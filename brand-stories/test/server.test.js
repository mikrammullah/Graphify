import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-'));
process.env.ADMIN_TOKEN = 'test-token';
const { createServer, loadDb, validateSubmission } = await import('../server.js');

let server, base;
const admin = { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' };
const post = (p, body, headers = { 'Content-Type': 'application/json' }) => fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body) });
const fakeAudio = 'data:audio/webm;base64,' + Buffer.alloc(4000, 7).toString('base64');

before(async () => {
  await loadDb();
  server = createServer().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('validation rejects missing consent and bad username', () => {
  const r = validateSubmission({ username: 'a', body: 'x'.repeat(50), consent: false });
  assert.equal(r.ok, false);
  assert.ok(r.errors.username && r.errors.consent);
});

test('voice-only story is allowed', () => {
  assert.equal(validateSubmission({ username: 'nadia', body: '', consent: true, audio: fakeAudio }).ok, true);
});

test('unsupported audio type is rejected', () => {
  const r = validateSubmission({ username: 'nadia', body: 'x'.repeat(50), consent: true, audio: 'data:text/html;base64,PGgxPg==' });
  assert.ok(r.errors.audio);
});

test('submission stays private until approved, then appears with audio', async () => {
  const res = await post('/api/stories', { username: 'nadia.k', title: 'The coat', body: 'My grandmother wore a coat like this every winter in Lahore.', consent: true, audio: fakeAudio });
  assert.equal(res.status, 201);
  const { id } = await res.json();

  assert.equal((await (await fetch(base + '/api/stories')).json()).stories.length, 0);
  assert.equal((await fetch(`${base}/api/stories/${id}/audio`)).status, 404, 'pending audio must not be public');
  assert.equal((await fetch(`${base}/api/stories/${id}/audio`, { headers: admin })).status, 200, 'admin can preview');

  const pending = await (await fetch(base + '/api/admin/stories?status=pending', { headers: admin })).json();
  assert.equal(pending.stories[0].consent.given, true);

  assert.equal((await post(`/api/admin/stories/${id}/approve`, {}, admin)).status, 200);
  const pub = (await (await fetch(base + '/api/stories')).json()).stories;
  assert.equal(pub.length, 1);
  assert.equal(pub[0].username, 'nadia.k');
  assert.equal(pub[0].consent, undefined, 'consent record is not exposed publicly');
  assert.equal((await fetch(`${base}/api/stories/${id}/audio`)).status, 200);

  assert.equal((await post(`/api/admin/stories/${id}/delete`, {}, admin)).status, 200);
  assert.equal((await (await fetch(base + '/api/stories')).json()).stories.length, 0);
});

test('admin endpoints require the token', async () => {
  assert.equal((await fetch(base + '/api/admin/stories')).status, 401);
  assert.equal((await fetch(base + '/api/admin/stories', { headers: { Authorization: 'Bearer nope' } })).status, 401);
});

test('missing consent returns 422 with field errors', async () => {
  const res = await post('/api/stories', { username: 'sam', body: 'x'.repeat(60), consent: false });
  assert.equal(res.status, 422);
  assert.ok((await res.json()).fields.consent);
});

test('path traversal is blocked', async () => {
  const res = await fetch(base + '/..%2fserver.js');
  assert.notEqual(res.status, 200);
});
