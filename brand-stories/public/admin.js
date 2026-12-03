// Moderation desk: review pending stories, approve / reject / unpublish / delete.
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); kids.forEach((k) => k != null && n.append(k)); return n; };
let token = sessionStorage.getItem('adminToken') || '';
let status = 'pending';

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (res.status === 401) { signOut('Token was not accepted.'); throw new Error('unauthorized'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Request failed');
  return res.json();
}

function signOut(msg = '') {
  token = '';
  sessionStorage.removeItem('adminToken');
  $('#desk').hidden = true; $('#logout').hidden = true; $('#login').hidden = false;
  $('#login-err').textContent = msg;
}

async function audioFor(id) {
  // Pending audio is not public, so fetch it with the token and play from a blob URL.
  const res = await fetch(`/api/stories/${id}/audio`, { headers: { Authorization: `Bearer ${token}` } });
  return res.ok ? URL.createObjectURL(await res.blob()) : null;
}

function card(s) {
  const note = el('input', { placeholder: 'Internal note (optional)', value: s.reviewNote || '' });
  note.setAttribute('aria-label', `Review note for ${s.username}`);
  const act = (action, label, cls = 'btn btn-ghost') => {
    const b = el('button', { type: 'button', className: cls, textContent: label });
    b.addEventListener('click', async () => {
      if (action === 'delete' && !confirm(`Permanently delete @${s.username}'s story and recording?`)) return;
      b.disabled = true;
      try { await api(`/api/admin/stories/${s.id}/${action}`, { method: 'POST', body: JSON.stringify({ note: note.value }) }); load(); }
      catch (e) { b.disabled = false; alert(e.message); }
    });
    return b;
  };
  const actions = el('div', { className: 'mod-actions' });
  if (s.status !== 'approved') actions.append(act('approve', 'Approve & publish', 'btn btn-primary'));
  if (s.status === 'pending') actions.append(act('reject', 'Reject'));
  if (s.status === 'approved') actions.append(act('reject', 'Unpublish'));
  actions.append(note, act('delete', 'Delete', 'link-btn'));

  const audio = s.hasAudio ? el('audio', { controls: true }) : null;
  if (audio) audioFor(s.id).then((u) => u && (audio.src = u));

  return el('article', { className: 'mod-card' },
    el('h3', { textContent: s.title || '(untitled)' }),
    el('p', { className: 'muted', textContent: `@${s.username} · submitted ${new Date(s.createdAt).toLocaleString()}` }),
    audio,
    s.body ? el('p', { className: 'story-body', textContent: s.body }) : null,
    el('div', { className: 'consent-box', textContent: `Consent ${s.consent.version} given ${new Date(s.consent.at).toLocaleString()}: “${s.consent.text}”` }),
    actions);
}

async function load() {
  const q = $('#queue');
  q.replaceChildren(el('p', { className: 'muted', textContent: 'Loading…' }));
  try {
    const { stories, counts } = await api(`/api/admin/stories?status=${status}`);
    document.querySelectorAll('[role=tab]').forEach((t) => {
      const label = { pending: 'Pending', approved: 'Published', rejected: 'Rejected' }[t.dataset.status];
      t.textContent = `${label} (${counts[t.dataset.status]})`;
      t.setAttribute('aria-selected', String(t.dataset.status === status));
    });
    q.replaceChildren(...(stories.length ? stories.map(card) : [el('div', { className: 'empty', textContent: 'Nothing here.' })]));
  } catch (e) {
    if (e.message !== 'unauthorized') q.replaceChildren(el('p', { className: 'error', textContent: e.message }));
  }
}

$('#login').addEventListener('submit', (e) => {
  e.preventDefault();
  token = $('#token').value.trim();
  sessionStorage.setItem('adminToken', token);
  open();
});
$('#logout').addEventListener('click', () => signOut());
document.querySelectorAll('[role=tab]').forEach((t) => t.addEventListener('click', () => { status = t.dataset.status; load(); }));

function open() {
  $('#login').hidden = true; $('#desk').hidden = false; $('#logout').hidden = false;
  load();
}
if (token) open();
