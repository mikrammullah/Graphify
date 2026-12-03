// Moderation desk: cookie session (HttpOnly), review / approve / reject / unpublish / delete, activity log.
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); kids.forEach((k) => k != null && n.append(k)); return n; };
const LABELS = { pending: 'Pending', approved: 'Published', rejected: 'Rejected', audit: 'Activity' };
let view = 'pending';

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/\/(login|me)$/.test(path)) { showLogin('Your session has ended. Please sign in again.'); throw new Error('unauthorized'); }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function showLogin(msg = '') {
  $('#desk').hidden = true; $('#logout').hidden = true; $('#who').textContent = '';
  $('#login').hidden = false; $('#login-err').textContent = msg;
  $('#email').focus();
}
function showDesk(email) {
  $('#login').hidden = true; $('#desk').hidden = false; $('#logout').hidden = false;
  $('#who').textContent = email;
  load();
}

function card(s) {
  const note = el('input', { placeholder: 'Internal note (optional)', value: s.reviewNote || '', maxLength: 300 });
  note.setAttribute('aria-label', `Review note for @${s.username}`);
  const act = (action, label, cls = 'btn btn-ghost') => {
    const b = el('button', { type: 'button', className: cls, textContent: label });
    b.addEventListener('click', async () => {
      if (action === 'delete' && !confirm(`Permanently delete @${s.username}'s story and recording? This cannot be undone.`)) return;
      b.disabled = true;
      try { await api(`/api/admin/stories/${s.id}/${action}`, { method: 'POST', body: JSON.stringify({ note: note.value }) }); load(); }
      catch (e) { b.disabled = false; if (e.message !== 'unauthorized') alert(e.message); }
    });
    return b;
  };
  const actions = el('div', { className: 'mod-actions' });
  if (s.status !== 'approved') actions.append(act('approve', 'Approve & publish', 'btn btn-primary'));
  if (s.status === 'pending') actions.append(act('reject', 'Reject'));
  if (s.status === 'approved') actions.append(act('reject', 'Unpublish'));
  actions.append(note, act('delete', 'Delete', 'link-btn'));

  // Same-origin request carries the session cookie, so pending audio plays for moderators only.
  const audio = s.hasAudio ? el('audio', { controls: true, preload: 'none', src: `/api/stories/${s.id}/audio` }) : null;
  const reviewed = s.reviewedBy ? ` · ${LABELS[s.status].toLowerCase()} by ${s.reviewedBy} ${new Date(s.publishedAt).toLocaleString()}` : '';

  return el('article', { className: 'mod-card' },
    el('h3', { textContent: s.title || '(untitled)' }),
    el('p', { className: 'muted', textContent: `@${s.username} · submitted ${new Date(s.createdAt).toLocaleString()}${reviewed}` }),
    audio,
    s.body ? el('p', { className: 'story-body', textContent: s.body }) : null,
    el('div', { className: 'consent-box', textContent: `Consent ${s.consent.version}, given ${new Date(s.consent.at).toLocaleString()}: “${s.consent.text}”` }),
    actions);
}

function auditTable(entries) {
  if (!entries.length) return el('div', { className: 'empty', textContent: 'No activity yet.' });
  const tbody = el('tbody');
  for (const e of entries) {
    tbody.append(el('tr', {},
      el('td', { textContent: new Date(e.at).toLocaleString() }),
      el('td', { textContent: e.actor }),
      el('td', { textContent: e.action }),
      el('td', { textContent: e.username ? '@' + e.username : '' }),
      el('td', { textContent: e.note })));
  }
  const head = el('tr', {}, ...['When', 'Who', 'Action', 'Story', 'Note'].map((h) => el('th', { scope: 'col', textContent: h })));
  return el('table', { className: 'audit' }, el('thead', {}, head), tbody);
}

async function load() {
  const q = $('#queue');
  q.replaceChildren(el('p', { className: 'muted', textContent: 'Loading…' }));
  document.querySelectorAll('[role=tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.status === view)));
  try {
    if (view === 'audit') {
      const { entries } = await api('/api/admin/audit');
      return q.replaceChildren(auditTable(entries));
    }
    const { stories, counts } = await api(`/api/admin/stories?status=${view}`);
    document.querySelectorAll('[role=tab]').forEach((t) => {
      if (t.dataset.status in counts) t.textContent = `${LABELS[t.dataset.status]} (${counts[t.dataset.status]})`;
    });
    q.replaceChildren(...(stories.length ? stories.map(card) : [el('div', { className: 'empty', textContent: 'Nothing here.' })]));
  } catch (e) {
    if (e.message !== 'unauthorized') q.replaceChildren(el('p', { className: 'error', textContent: e.message }));
  }
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#login-btn');
  btn.disabled = true;
  $('#login-err').textContent = '';
  try {
    const { email } = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email: $('#email').value, password: $('#password').value }) });
    $('#password').value = '';
    showDesk(email);
  } catch (err) {
    $('#login-err').textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});
$('#logout').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST', body: '{}' }).catch(() => {}); showLogin(); });
document.querySelectorAll('[role=tab]').forEach((t) => t.addEventListener('click', () => { view = t.dataset.status; load(); }));

api('/api/admin/me').then(({ email }) => showDesk(email)).catch(() => showLogin());
