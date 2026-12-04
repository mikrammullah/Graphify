// Public site: renders approved stories and handles story submission (text + optional voice).
const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  for (const c of children) if (c != null) node.append(c);
  return node;
};
const MAX_RECORD_MS = 3 * 60 * 1000;

// ---------- config ----------
async function loadConfig() {
  try {
    const cfg = await (await fetch('/api/config')).json();
    document.querySelectorAll('[data-brand]').forEach((n) => (n.textContent = cfg.brandName));
    document.title = `${cfg.brandName} — The First Collection`;
    $('#consent-text').textContent = cfg.consent.site;
    $('#consent-social-text').textContent = cfg.consent.social;
  } catch {
    /* keep static fallbacks */
  }
}

// ---------- story wall ----------
let speaking = null;
function speak(story, btn) {
  const synth = window.speechSynthesis;
  if (speaking === story.id) {
    synth.cancel();
    return;
  }
  synth.cancel();
  const u = new SpeechSynthesisUtterance(`${story.title ? story.title + '. ' : ''}${story.body}. A story by ${story.username}.`);
  u.rate = 0.95;
  u.onstart = () => { speaking = story.id; btn.textContent = 'Stop'; btn.setAttribute('aria-pressed', 'true'); };
  u.onend = u.onerror = () => { if (speaking === story.id) speaking = null; btn.textContent = 'Read aloud'; btn.setAttribute('aria-pressed', 'false'); };
  synth.speak(u);
}

function renderStory(s) {
  const body = el('p', { className: 'story-body', textContent: s.body });
  const actions = el('div', { className: 'story-actions' });

  if (s.body && 'speechSynthesis' in window) {
    const btn = el('button', { type: 'button', className: 'link-btn', textContent: 'Read aloud' });
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => speak(s, btn));
    actions.append(btn);
  }
  if (s.body.length > 420) {
    body.classList.add('clamped');
    const more = el('button', { type: 'button', className: 'link-btn', textContent: 'Read more' });
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', () => {
      const open = body.classList.toggle('clamped') === false;
      more.textContent = open ? 'Show less' : 'Read more';
      more.setAttribute('aria-expanded', String(open));
    });
    actions.append(more);
  }

  const audio = s.hasAudio
    ? el('audio', { controls: true, preload: 'none', src: `/api/stories/${s.id}/audio` })
    : null;
  if (audio) audio.setAttribute('aria-label', `Voice recording by ${s.username}`);

  const date = s.publishedAt ? new Date(s.publishedAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : '';
  return el(
    'article',
    { className: 'story' },
    s.title ? el('h3', { textContent: s.title }) : null,
    audio,
    s.body ? body : null,
    el('div', { className: 'story-meta' }, el('span', {}, el('strong', { textContent: '@' + s.username }), date ? ` · ${date}` : ''), actions)
  );
}

let nextBefore = null;
async function loadStories({ append = false } = {}) {
  const list = $('#story-list');
  const more = $('#load-more');
  more.disabled = true;
  try {
    const qs = append && nextBefore ? `?before=${encodeURIComponent(nextBefore)}` : '';
    const res = await fetch('/api/stories' + qs);
    if (!res.ok) throw new Error();
    const data = await res.json();
    nextBefore = data.nextBefore;
    if (!append) list.replaceChildren();
    if (!append && !data.stories.length) {
      list.append(el('div', { className: 'empty' }, el('p', { className: 'muted', textContent: 'The archive opens with the first story. It could be yours.' }), el('a', { className: 'btn btn-ghost', href: '#share', textContent: 'Share your story' })));
    }
    data.stories.forEach((s) => list.append(renderStory(s)));
    more.hidden = !nextBefore;
  } catch {
    if (!append) list.replaceChildren(el('p', { className: 'error', textContent: 'Stories could not be loaded. Please refresh the page.' }));
    else $('#load-more').textContent = 'Could not load more. Try again';
  } finally {
    list.setAttribute('aria-busy', 'false');
    more.disabled = false;
  }
}

// ---------- recorder ----------
const rec = { recorder: null, chunks: [], blob: null, timer: null, started: 0 };
function setupRecorder() {
  const btn = $('#rec-btn');
  const status = $('#rec-status');
  const preview = $('#rec-preview');
  const clear = $('#rec-clear');

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    btn.disabled = true;
    status.textContent = 'Voice recording is not supported in this browser.';
    return;
  }

  const stop = () => rec.recorder && rec.recorder.state === 'recording' && rec.recorder.stop();

  btn.addEventListener('click', async () => {
    if (rec.recorder?.state === 'recording') return stop();
    $('#audio-err').textContent = '';
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      $('#audio-err').textContent = 'Microphone access was blocked. Allow it in your browser settings to record.';
      return;
    }
    const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t));
    rec.recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 64000 } : undefined);
    rec.chunks = [];
    rec.recorder.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
    rec.recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(rec.timer);
      rec.blob = new Blob(rec.chunks, { type: rec.recorder.mimeType.split(';')[0] });
      preview.src = URL.createObjectURL(rec.blob);
      preview.hidden = false;
      clear.hidden = false;
      btn.textContent = 'Record again';
      btn.classList.remove('recording');
      btn.setAttribute('aria-pressed', 'false');
      status.textContent = `Recorded ${fmt(Date.now() - rec.started)}`;
    };
    rec.recorder.start(1000);
    rec.started = Date.now();
    btn.textContent = 'Stop';
    btn.classList.add('recording');
    btn.setAttribute('aria-pressed', 'true');
    status.textContent = 'Recording 0:00';
    rec.timer = setInterval(() => {
      const ms = Date.now() - rec.started;
      status.textContent = `Recording ${fmt(ms)} / 3:00`;
      if (ms >= MAX_RECORD_MS) stop();
    }, 500);
  });

  clear.addEventListener('click', () => {
    rec.blob = null;
    preview.hidden = true;
    preview.removeAttribute('src');
    clear.hidden = true;
    btn.textContent = 'Record';
    status.textContent = 'Not recording';
  });
}
const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const blobToDataUrl = (blob) => new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });

// ---------- form ----------
function setupForm() {
  const form = $('#story-form');
  const body = $('#body');
  body.addEventListener('input', () => ($('#body-count').textContent = body.value.length));

  const showErrors = (fields = {}) => {
    for (const key of ['username', 'title', 'body', 'consent', 'audio']) {
      const errNode = $(`#${key}-err`);
      if (errNode) errNode.textContent = fields[key] || '';
      const input = $(`#${key}`);
      if (input) input.setAttribute('aria-invalid', fields[key] ? 'true' : 'false');
    }
    const first = Object.keys(fields)[0];
    if (first) ($(`#${first}`) || $('#rec-btn')).focus();
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#form-err').textContent = '';
    if (rec.recorder?.state === 'recording') {
      $('#audio-err').textContent = 'Stop the recording before submitting.';
      return;
    }
    const data = Object.fromEntries(new FormData(form));
    const payload = {
      username: data.username?.trim(),
      title: data.title?.trim(),
      body: data.body?.trim(),
      consent: $('#consent').checked,
      consentSocial: $('#consentSocial').checked,
      website: data.website,
      audio: rec.blob ? await blobToDataUrl(rec.blob) : undefined,
    };

    // Client-side checks mirror the server; the server is the source of truth.
    const errs = {};
    if (!/^[A-Za-z0-9_.]{2,24}$/.test(payload.username || '')) errs.username = 'Use 2–24 letters, numbers, dots or underscores.';
    if ((payload.body || '').length < 40 && !payload.audio) errs.body = 'Write at least 40 characters, or record your voice.';
    if (!payload.consent) errs.consent = 'We can only publish your story with your permission.';
    if (Object.keys(errs).length) return showErrors(errs);
    showErrors();

    const btn = $('#submit-btn');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const res = await fetch('/api/stories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (out.fields) showErrors(out.fields);
        $('#form-err').textContent = out.error || 'Something went wrong. Please try again.';
        return;
      }
      form.hidden = true;
      if (out.withdrawUrl) {
        $('#withdraw-url').value = out.withdrawUrl.startsWith('/') ? location.origin + out.withdrawUrl : out.withdrawUrl;
        $('#withdraw-box').hidden = false;
      }
      $('#thanks').hidden = false;
      $('#thanks').focus();
    } catch {
      $('#form-err').textContent = 'Network error. Your story was not sent — please try again.';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit for review';
    }
  });

  $('#copy-link').addEventListener('click', async () => {
    const input = $('#withdraw-url');
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
    $('#copy-link').textContent = 'Copied';
    setTimeout(() => ($('#copy-link').textContent = 'Copy'), 2000);
  });

  $('#another').addEventListener('click', () => {
    $('#withdraw-box').hidden = true;
    form.reset();
    $('#rec-clear').click();
    $('#body-count').textContent = '0';
    $('#thanks').hidden = true;
    form.hidden = false;
    $('#username').focus();
  });
}

loadConfig();
loadStories();
$('#load-more').addEventListener('click', () => loadStories({ append: true }));
setupRecorder();
setupForm();
