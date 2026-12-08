// Runs the same suite against every configured backend:
//   - always: SQLite + local disk
//   - if TEST_DATABASE_URL and TEST_S3_BUCKET are set: Postgres + S3 (see README "Running the tests")
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createApp, loadConfig } from '../server.js';
import { validateSubmission } from '../lib/security.js';
import { addCalendarMonths } from '../lib/legal.js';

const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 7)]);
const fakeAudio = 'data:audio/webm;base64,' + webm.toString('base64');
const json = { 'Content-Type': 'application/json' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Captures alerts sent to NOTIFY_WEBHOOK_URL.
function webhookSink() {
  const received = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { received.push(JSON.parse(b).text); res.end('ok'); });
  }).listen(0);
  return { received, url: () => `http://127.0.0.1:${srv.address().port}/hook`, close: () => srv.close() };
}

const backends = [{ name: 'sqlite + local disk', env: {} }];
if (process.env.TEST_DATABASE_URL && process.env.TEST_S3_BUCKET) {
  backends.push({
    name: 'postgres + s3',
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      S3_BUCKET: process.env.TEST_S3_BUCKET, S3_ENDPOINT: process.env.TEST_S3_ENDPOINT, S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: process.env.TEST_S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY: process.env.TEST_S3_SECRET_ACCESS_KEY,
      S3_FORCE_PATH_STYLE: '1', S3_PREFIX: `test-${Date.now()}/`,
    },
  });
}

for (const backend of backends) {
  describe(backend.name, () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-'));
    const sink = webhookSink();
    let server, base, cookie, cfg;
    const post = (p, body, headers = {}) => fetch(base + p, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(body) });
    const get = (p, headers = {}) => fetch(base + p, { headers });
    const asAdmin = () => ({ Cookie: cookie });
    const user = () => `u_${Math.random().toString(36).slice(2, 10)}`;
    const submit = (over = {}) => post('/api/stories', { username: user(), title: 'The coat', body: 'My grandmother wore a coat like this every winter in Lahore.', consent: true, ...over });
    const summary = async () => (await get('/api/admin/summary', asAdmin())).json();

    before(async () => {
      cfg = loadConfig({
        DATA_DIR: dataDir, BRAND_NAME: 'Maison Atelier', ADMIN_EMAIL: 'mod@brand.test', ADMIN_PASSWORD: 'correct horse battery',
        SUBMIT_LIMIT_PER_HOUR: '1000', NOTIFY_WEBHOOK_URL: sink.url(), REMINDER_CHECK_MS: '3600000', ...backend.env,
      });
      server = (await createApp(cfg)).listen(0);
      base = `http://127.0.0.1:${server.address().port}`;
      const res = await post('/api/admin/login', { email: 'mod@brand.test', password: 'correct horse battery' });
      assert.equal(res.status, 200);
      cookie = res.headers.get('set-cookie').split(';')[0];
    });
    after(() => { server.close(); sink.close(); });

    test('health check reports the backend in use', async () => {
      const h = await (await get('/healthz')).json();
      assert.equal(h.db, backend.env.DATABASE_URL ? 'postgres' : 'sqlite');
      assert.equal(h.files, backend.env.S3_BUCKET ? 's3' : 'local');
    });

    test('login: wrong password rejected, admin API needs a session', async () => {
      assert.equal((await post('/api/admin/login', { email: 'mod@brand.test', password: 'nope' })).status, 401);
      assert.equal((await post('/api/admin/login', { email: 'ghost@brand.test', password: 'nope' })).status, 401);
      assert.equal((await get('/api/admin/stories')).status, 401);
      assert.equal((await get('/api/admin/stories', { Cookie: 'sid=forged' })).status, 401);
    });

    test('story is private until approved, then public with audio (incl. Range for Safari)', async () => {
      const res = await submit({ audio: fakeAudio, username: 'nadia.k' });
      assert.equal(res.status, 201);
      const { id, withdrawUrl } = await res.json();
      assert.match(withdrawUrl, new RegExp(`/withdraw#${id}\\.`));

      assert.ok(!(await (await get('/api/stories')).json()).stories.some((s) => s.id === id));
      assert.equal((await get(`/api/stories/${id}/audio`)).status, 404, 'pending audio is not public');
      const preview = await get(`/api/stories/${id}/audio`, asAdmin());
      assert.equal(preview.status, 200, 'moderator can preview');
      assert.deepEqual(Buffer.from(await preview.arrayBuffer()), webm, 'audio round-trips intact');

      assert.equal((await post(`/api/admin/stories/${id}/approve`, {}, asAdmin())).status, 200);
      const pub = (await (await get('/api/stories')).json()).stories.find((s) => s.id === id);
      assert.equal(pub.username, 'nadia.k');
      assert.equal(pub.consent, undefined, 'consent record not exposed publicly');

      const ranged = await get(`/api/stories/${id}/audio`, { Range: 'bytes=0-99' });
      assert.equal(ranged.status, 206);
      assert.equal(ranged.headers.get('content-range'), `bytes 0-99/${webm.length}`);
      assert.equal((await ranged.arrayBuffer()).byteLength, 100);

      await post(`/api/admin/stories/${id}/delete`, {}, asAdmin());
      assert.equal((await get(`/api/stories/${id}/audio`, asAdmin())).status, 404);
    });

    test('consent: both texts and the social choice are stored separately', async () => {
      const { id } = await (await submit({ consentSocial: true })).json();
      const { id: id2 } = await (await submit()).json();
      const pending = (await (await get('/api/admin/stories?status=pending', asAdmin())).json()).stories;
      const a = pending.find((s) => s.id === id);
      const b = pending.find((s) => s.id === id2);
      assert.equal(a.consent.version, '2026-12-v4');
      assert.match(a.consent.text, /health, beliefs or background/);
      assert.equal(a.consent.social, true);
      assert.match(a.consent.socialText, /social media/);
      assert.equal(b.consent.social, false);
      assert.equal(b.consent.socialText, '');
    });

    test('author withdraws: story + audio gone; social takedown task opened with an urgent alert', async () => {
      const name = user();
      const { id, withdrawUrl } = await (await submit({ username: name, audio: fakeAudio, consentSocial: true })).json();
      const token = withdrawUrl.split('.').pop();
      await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());
      sink.received.length = 0;

      assert.equal((await post(`/api/stories/${id}/withdraw`, { token: 'wrong' })).status, 404);
      assert.equal((await post(`/api/stories/${id}/withdraw`, { token })).status, 200);
      assert.ok(!(await (await get('/api/stories')).json()).stories.some((s) => s.id === id));
      assert.equal((await get(`/api/stories/${id}/audio`, asAdmin())).status, 404, 'audio deleted');
      assert.equal((await post(`/api/stories/${id}/withdraw`, { token })).status, 404, 'link is single-use');

      await wait(100);
      assert.ok(sink.received.some((t) => t.includes('URGENT') && t.includes(`@${name}`) && t.includes('Instagram')), 'urgent alert sent');
      const open = (await (await get('/api/admin/removals', asAdmin())).json()).removals;
      const task = open.find((r) => r.username === name);
      assert.equal(task.kind, 'social_takedown');
      await post(`/api/admin/removals/${task.id}/resolve`, { note: 'Deleted IG post' }, asAdmin());
    });

    test('withdrawing a story that was never shared socially opens no takedown task', async () => {
      const name = user();
      const { id, withdrawUrl } = await (await submit({ username: name })).json();
      await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());
      await post(`/api/stories/${id}/withdraw`, { token: withdrawUrl.split('.').pop() });
      const open = (await (await get('/api/admin/removals', asAdmin())).json()).removals;
      assert.ok(!open.some((r) => r.username === name));
    });

    test('lost-link removal request: validated, urgent, shown with matching stories, needs a note to close', async () => {
      const name = user();
      const { id } = await (await submit({ username: name, title: 'Lahore winters' })).json();
      await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());
      sink.received.length = 0;

      const bad = await post('/api/removal-requests', { username: name, email: 'not-an-email' });
      assert.equal(bad.status, 422);
      assert.ok((await bad.json()).fields.email);

      const ok = await post('/api/removal-requests', { username: '@' + name, email: 'me@example.com', message: 'It was about my grandmother' });
      assert.equal(ok.status, 201);
      const { legalDueAt } = await ok.json();
      assert.ok(Date.parse(legalDueAt) - Date.now() > 27 * 86_400_000, 'legal deadline is about a month away');

      await wait(100);
      assert.ok(sink.received.some((t) => t.includes('URGENT') && t.includes(`@${name}`) && t.includes('me@example.com')));
      const s = await summary();
      assert.ok(s.removals.open >= 1);

      const req = (await (await get('/api/admin/removals', asAdmin())).json()).removals.find((r) => r.username === name);
      assert.equal(req.matches[0].id, id, 'matching story attached');
      assert.equal(req.overdue, false);

      assert.equal((await post(`/api/admin/removals/${req.id}/resolve`, { note: '' }, asAdmin())).status, 422, 'note required');
      await post(`/api/admin/stories/${id}/delete`, { note: 'removal request' }, asAdmin());
      assert.equal((await post(`/api/admin/removals/${req.id}/resolve`, { note: 'Verified by title, deleted, emailed' }, asAdmin())).status, 200);
      assert.equal((await post(`/api/admin/removals/${req.id}/resolve`, { note: 'again' }, asAdmin())).status, 409);
      const done = (await (await get('/api/admin/removals?status=done', asAdmin())).json()).removals.find((r) => r.id === req.id);
      assert.equal(done.resolvedBy, 'mod@brand.test');
    });

    test('reminders repeat for open requests, at most once per interval, and stop when done', async () => {
      const name = user();
      await post('/api/removal-requests', { username: name, email: 'x@example.com' });
      await wait(100);
      const count = () => sink.received.filter((t) => t.includes(`@${name}`)).length;
      assert.equal(count(), 1, 'alert on creation');
      await server.maintenance();
      await wait(100);
      assert.equal(count(), 1, 'no repeat within the reminder interval');

      // A second app instance with a tiny interval (also proves two instances don't double-send).
      const fast = await createApp({ ...cfg, reminderHours: 0.0001, reminderCheckMs: 3600_000 });
      await wait(1500);
      await fast.maintenance();
      await wait(100);
      assert.ok(count() >= 2, 'reminder sent again');
      assert.ok(sink.received.some((t) => t.includes('Reminder') && t.includes(`@${name}`)));

      const req = (await (await get('/api/admin/removals', asAdmin())).json()).removals.find((r) => r.username === name);
      await post(`/api/admin/removals/${req.id}/resolve`, { note: 'Nothing found, told requester' }, asAdmin());
      const before = count();
      await wait(1000);
      await fast.maintenance();
      await wait(100);
      assert.equal(count(), before, 'no reminders after completion');
      fast.close();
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

    test('pagination returns a cursor', async () => {
      const ids = [];
      for (let i = 0; i < 3; i++) {
        const { id } = await (await submit()).json();
        await post(`/api/admin/stories/${id}/approve`, {}, asAdmin());
        ids.push(id);
        await wait(5);
      }
      const p1 = await (await get('/api/stories?limit=2')).json();
      assert.equal(p1.stories.length, 2);
      assert.ok(p1.nextBefore);
      const p2 = await (await get(`/api/stories?limit=2&before=${encodeURIComponent(p1.nextBefore)}`)).json();
      assert.ok(p2.stories.length >= 1);
      assert.ok(!p2.stories.some((s) => p1.stories.find((x) => x.id === s.id)), 'pages do not overlap');
      for (const id of ids) await post(`/api/admin/stories/${id}/delete`, {}, asAdmin());
    });

    test('config exposes legal values used by /privacy and /terms', async () => {
      const c = await (await get('/api/config')).json();
      assert.equal(c.legal.slaHours, 72);
      assert.equal(c.legal.minAge, 16);
      assert.match(c.consent.site, /Maison Atelier/);
      for (const p of ['/privacy', '/terms', '/withdraw']) assert.equal((await get(p)).status, 200, p);
    });
  });
}

describe('moderation desk (admin-ui build) serving', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-desk-'));
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<meta property="csp-nonce" nonce="__CSP_NONCE__"><script type="module" src="/admin/assets/app-abc123.js" nonce="__CSP_NONCE__"></script>');
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
  let server, base;
  const start = async (adminDist) => {
    server = (await createApp(loadConfig({ DATA_DIR: dataDir, ADMIN_DIST_DIR: adminDist }))).listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = () => new Promise((r) => server.close(r));

  test('every desk screen gets the app page with a fresh nonce matching its CSP', async () => {
    await start(dist);
    try {
      const nonces = [];
      for (const p of ['/admin', '/admin/', '/admin/stories/pending', '/admin/removals/open']) {
        const res = await fetch(base + p);
        assert.equal(res.status, 200, p);
        assert.equal(res.headers.get('x-robots-tag'), 'noindex');
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const html = await res.text();
        assert.ok(!html.includes('__CSP_NONCE__'), 'placeholder replaced');
        const nonce = /nonce="([^"]+)"/.exec(html)[1];
        assert.ok(res.headers.get('content-security-policy').includes(`style-src 'self' 'nonce-${nonce}'`));
        assert.doesNotMatch(res.headers.get('content-security-policy'), /unsafe-inline/);
        nonces.push(nonce);
      }
      assert.equal(new Set(nonces).size, nonces.length, 'nonce differs per request');

      const asset = await fetch(base + '/admin/assets/app-abc123.js');
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get('content-type'), /javascript/);
      assert.match(asset.headers.get('cache-control'), /immutable/);
      assert.equal((await fetch(base + '/admin/assets/missing.js')).status, 404);
      assert.equal((await fetch(base + '/admin/assets/..%2findex.html')).status, 404);
      // Public pages keep the strict CSP with no style nonce.
      assert.doesNotMatch((await fetch(base + '/')).headers.get('content-security-policy'), /nonce/);
    } finally { await stop(); }
  });

  test('a missing build says how to fix it instead of a blank page', async () => {
    await start(path.join(dist, 'not-built'));
    try {
      const res = await fetch(base + '/admin');
      assert.equal(res.status, 503);
      assert.match(await res.text(), /npm run build/);
    } finally { await stop(); }
  });
});

describe('pure functions and config', () => {
  test('validation: consent, username, reserved names, spoofed audio', () => {
    const r = validateSubmission({ username: 'a', body: 'x'.repeat(50), consent: false });
    assert.ok(r.errors.username && r.errors.consent);
    assert.ok(validateSubmission({ username: 'admin', body: 'x'.repeat(50), consent: true }).errors.username);
    assert.ok(validateSubmission({ username: 'maison_atelier_official', body: 'x'.repeat(50), consent: true }, { brandName: 'Maison Atelier' }).errors.username);
    assert.equal(validateSubmission({ username: 'nadia', body: '', consent: true, audio: fakeAudio }).ok, true, 'voice-only allowed');
    const spoof = 'data:audio/webm;base64,' + Buffer.alloc(4000, 60).toString('base64');
    assert.ok(validateSubmission({ username: 'nadia', body: 'x'.repeat(50), consent: true, audio: spoof }).errors.audio);
  });

  test('legal deadline is one calendar month, clamped to month end', () => {
    const d = (s) => addCalendarMonths(new Date(`${s}T10:00:00Z`), 1).toISOString().slice(0, 10);
    assert.equal(d('2027-01-31'), '2027-02-28');
    assert.equal(d('2028-01-31'), '2028-02-29');
    assert.equal(d('2027-03-15'), '2027-04-15');
    assert.equal(d('2027-12-31'), '2028-01-31');
  });

  test('production refuses to start without https, legal details and an alert channel', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /PUBLIC_URL[\s\S]*LEGAL_NAME[\s\S]*NOTIFY_WEBHOOK_URL/);
    const full = {
      NODE_ENV: 'production', PUBLIC_URL: 'https://brand.com', NOTIFY_WEBHOOK_URL: 'https://hooks.example/x',
      LEGAL_NAME: 'X Ltd', LEGAL_ADDRESS: '1 St', PRIVACY_EMAIL: 'p@x.com', HOSTING_PROVIDER: 'H', HOSTING_REGION: 'EU',
      GOVERNING_LAW: 'England and Wales', SUPERVISORY_AUTHORITY: 'ICO', LEGAL_EFFECTIVE_DATE: '1 Jan 2027',
      INTERNATIONAL_TRANSFERS: 'None.', HOSTING_LOG_RETENTION: '7 days',
    };
    assert.doesNotThrow(() => loadConfig(full));
    assert.throws(() => loadConfig({ ...full, S3_BUCKET: 'b' }), /DATABASE_URL/, 'S3 without a durable database is refused');
    assert.throws(() => loadConfig({ ...full, DATABASE_SSL: 'maybe' }), /DATABASE_SSL/);
  });

  test('submission rate limit returns 429', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stories-rl-'));
    const s = (await createApp(loadConfig({ DATA_DIR: dir, SUBMIT_LIMIT_PER_HOUR: '1' }))).listen(0);
    const url = `http://127.0.0.1:${s.address().port}/api/stories`;
    const body = JSON.stringify({ username: 'sam', body: 'x'.repeat(60), consent: true });
    assert.equal((await fetch(url, { method: 'POST', headers: json, body })).status, 201);
    assert.equal((await fetch(url, { method: 'POST', headers: json, body })).status, 429);
    s.close();
  });
});
