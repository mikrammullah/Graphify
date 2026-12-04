// Moderation desk: cookie session (HttpOnly), stories, urgent removal requests, activity log.
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); kids.forEach((k) => k != null && n.append(k)); return n; };
const LABELS = { pending: 'Pending', approved: 'Published', rejected: 'Declined', removals: 'Removals', 'removals-done': 'Completed removals', audit: 'Activity' };
const fmt = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
let view = 'pending';
let summary = null;

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !/\/(login|me)$/.test(path)) { showLogin('Your session has ended. Please sign in again.'); throw new Error('unauthorized'); }
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed'), { fields: data.fields });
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

function timeLeft(iso) {
  const h = Math.round((Date.parse(iso) - Date.now()) / 3600_000);
  if (h < 0) return `${-h}h overdue`;
  return h < 48 ? `${h}h left` : `${Math.round(h / 24)} days left`;
}

// ---------- urgent banner (shown on every view) ----------
function renderSummary() {
  const { counts, removals, alertChannels } = summary;
  for (const t of document.querySelectorAll('[role=tab]')) {
    const s = t.dataset.status;
    if (s in counts) t.textContent = `${LABELS[s]} (${counts[s]})`;
    if (s === 'removals') { t.textContent = `Removals (${removals.open})`; t.classList.toggle('has-open', removals.open > 0); }
  }
  const banner = $('#urgent');
  banner.hidden = removals.open === 0;
  document.title = removals.open ? `(${removals.open}) URGENT · Moderation desk` : 'Moderation desk';
  if (removals.open) {
    const overdue = removals.overdue ? ` ${removals.overdue} overdue.` : '';
    const go = el('button', { type: 'button', className: 'btn btn-ghost', textContent: 'Handle now' });
    go.addEventListener('click', () => { view = 'removals'; load(); });
    banner.replaceChildren(
      el('div', {},
        el('strong', { textContent: `Urgent: ${removals.open} removal request${removals.open > 1 ? 's' : ''} waiting.${overdue}` }),
        el('p', { textContent: `Next target: ${fmt(removals.nextTargetAt)} (${timeLeft(removals.nextTargetAt)}). Legal deadline: ${fmt(removals.nextLegalDueAt)}. Reminders repeat until each is completed.` })),
      go);
  }
  const warn = $('#no-alerts');
  warn.hidden = alertChannels.length > 0;
  warn.textContent = 'No alert channel is set up, so urgent requests only appear here. Set NOTIFY_WEBHOOK_URL (Slack/Discord) or SMTP_URL + ALERT_EMAIL_TO.';
}

// ---------- stories ----------
function storyActions(s, after) {
  const note = el('input', { placeholder: 'Internal note (optional)', value: s.reviewNote || '', maxLength: 300 });
  note.setAttribute('aria-label', `Review note for @${s.username}`);
  const act = (action, label, cls = 'btn btn-ghost') => {
    const b = el('button', { type: 'button', className: cls, textContent: label });
    b.addEventListener('click', async () => {
      if (action === 'delete' && !confirm(`Permanently delete @${s.username}'s story and recording? This cannot be undone.`)) return;
      b.disabled = true;
      try { await api(`/api/admin/stories/${s.id}/${action}`, { method: 'POST', body: JSON.stringify({ note: note.value }) }); after(); }
      catch (e) { b.disabled = false; if (e.message !== 'unauthorized') alert(e.message); }
    });
    return b;
  };
  const actions = el('div', { className: 'mod-actions' });
  if (s.status !== 'approved') actions.append(act('approve', 'Approve & publish', 'btn btn-primary'));
  if (s.status === 'pending') actions.append(act('reject', 'Decline'));
  if (s.status === 'approved') actions.append(act('reject', 'Unpublish'));
  actions.append(note, act('delete', 'Delete', 'link-btn'));
  return actions;
}

function storyCard(s) {
  const audio = s.hasAudio ? el('audio', { controls: true, preload: 'none', src: `/api/stories/${s.id}/audio` }) : null;
  const reviewed = s.reviewedBy ? ` · ${LABELS[s.status].toLowerCase()} by ${s.reviewedBy} ${fmt(s.publishedAt)}` : '';
  return el('article', { className: 'mod-card' },
    el('h3', { textContent: s.title || '(untitled)' }),
    el('p', { className: 'muted' }, `@${s.username} · submitted ${fmt(s.createdAt)}${reviewed}`,
      el('span', { className: 'tag', textContent: s.consent.social ? 'Social media: allowed' : 'Social media: not allowed' })),
    audio,
    s.body ? el('p', { className: 'story-body', textContent: s.body }) : null,
    el('div', { className: 'consent-box', textContent: `Consent ${s.consent.version}, ${fmt(s.consent.at)}: “${s.consent.text}”${s.consent.social ? ` + “${s.consent.socialText}”` : ''}` }),
    storyActions(s, load));
}

// ---------- removal requests ----------
function removalCard(r) {
  const done = r.status === 'done';
  const title = r.kind === 'social_takedown'
    ? `Delete social media posts of @${r.username}'s story`
    : `Removal request for @${r.username}`;
  const steps = r.kind === 'social_takedown'
    ? ['The author withdrew. Their story and recording are already deleted from this website.', 'Delete every post of this story on your social media accounts.', 'Mark done with a note of what you removed.']
    : ['Check the story below is theirs: compare their message with the story, or email them a question only the author could answer.', 'Delete the story.', `Email ${r.contactEmail} to confirm, then mark done.`];

  const card = el('article', { className: `mod-card removal-card${done ? ' done' : ''}` },
    el('h3', { textContent: title }),
    el('p', { className: 'muted', textContent: `Received ${fmt(r.createdAt)}${r.contactEmail ? ` · from ${r.contactEmail}` : ''}` }),
    done
      ? el('p', { className: 'due', textContent: `Completed ${fmt(r.resolvedAt)} by ${r.resolvedBy}: ${r.resolutionNote}` })
      : el('p', { className: `due${r.overdue ? ' overdue' : ''}`, textContent: `Target: ${fmt(r.targetAt)} (${timeLeft(r.targetAt)}) · Legal deadline: ${fmt(r.legalDueAt)}` }),
    r.message ? el('div', { className: 'consent-box', textContent: `Their message: “${r.message}”` }) : null,
    done ? null : el('ol', {}, ...steps.map((t) => el('li', { textContent: t }))));

  if (!done && r.kind === 'lost_link') {
    const box = el('div', { className: 'matches' }, el('strong', { textContent: `Stories currently under @${r.username}` }));
    if (!r.matches.length) box.append(el('p', { textContent: 'None. It may already be deleted or withdrawn. Tell the requester, then mark done.' }));
    else box.append(el('ul', {}, ...r.matches.map((s) => el('li', {},
      `${s.title || '(untitled)'} · ${LABELS[s.status].toLowerCase()} · submitted ${fmt(s.createdAt)} `,
      (() => {
        const b = el('button', { type: 'button', className: 'link-btn', textContent: 'Delete this story' });
        b.addEventListener('click', async () => {
          if (!confirm(`Permanently delete "${s.title || 'untitled'}" by @${s.username}?`)) return;
          b.disabled = true;
          try { await api(`/api/admin/stories/${s.id}/delete`, { method: 'POST', body: JSON.stringify({ note: `removal request ${r.id.slice(0, 8)}` }) }); load(); }
          catch (e) { b.disabled = false; if (e.message !== 'unauthorized') alert(e.message); }
        });
        return b;
      })()))));
    card.append(box);
  }

  if (!done) {
    const note = el('input', { placeholder: 'What you did (required), e.g. "Deleted story, emailed confirmation"', maxLength: 300 });
    note.setAttribute('aria-label', `Completion note for @${r.username}`);
    const err = el('p', { className: 'error', role: 'alert' });
    const btn = el('button', { type: 'button', className: 'btn btn-primary', textContent: 'Mark done' });
    btn.addEventListener('click', async () => {
      btn.disabled = true; err.textContent = '';
      try { await api(`/api/admin/removals/${r.id}/resolve`, { method: 'POST', body: JSON.stringify({ note: note.value }) }); load(); }
      catch (e) { btn.disabled = false; err.textContent = e.message; note.focus(); }
    });
    card.append(el('div', { className: 'mod-actions' }, note, btn), err);
  }
  return card;
}

function auditTable(entries) {
  if (!entries.length) return el('div', { className: 'empty', textContent: 'No activity yet.' });
  const head = el('tr', {}, ...['When', 'Who', 'Action', 'Story', 'Note'].map((h) => el('th', { scope: 'col', textContent: h })));
  const rows = entries.map((e) => el('tr', {},
    el('td', { textContent: fmt(e.at) }), el('td', { textContent: e.actor }), el('td', { textContent: e.action }),
    el('td', { textContent: e.username ? '@' + e.username : '' }), el('td', { textContent: e.note })));
  return el('table', { className: 'audit' }, el('thead', {}, head), el('tbody', {}, ...rows));
}

async function load() {
  const q = $('#queue');
  q.replaceChildren(el('p', { className: 'muted', textContent: 'Loading…' }));
  document.querySelectorAll('[role=tab]').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.status === view)));
  try {
    summary = await api('/api/admin/summary');
    renderSummary();
    let items;
    if (view === 'audit') items = [auditTable((await api('/api/admin/audit')).entries)];
    else if (view.startsWith('removals')) {
      const { removals } = await api(`/api/admin/removals?status=${view === 'removals' ? 'open' : 'done'}`);
      items = removals.map(removalCard);
    } else items = (await api(`/api/admin/stories?status=${view}`)).stories.map(storyCard);
    q.replaceChildren(...(items.length ? items : [el('div', { className: 'empty', textContent: 'Nothing here.' })]));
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
// Keep the banner current while the desk is left open.
setInterval(() => { if (!$('#desk').hidden && document.visibilityState === 'visible') api('/api/admin/summary').then((s) => { summary = s; renderSummary(); }).catch(() => {}); }, 60_000);

api('/api/admin/me').then(({ email }) => showDesk(email)).catch(() => showLogin());
