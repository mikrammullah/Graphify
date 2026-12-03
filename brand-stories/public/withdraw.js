const $ = (s) => document.querySelector(s);
const [id, token] = location.hash.slice(1).split('.');
const valid = /^[0-9a-f-]{36}$/.test(id || '') && token;
$(valid ? '#with-link' : '#no-link').hidden = false;

fetch('/api/config').then((r) => r.json()).then((cfg) => {
  document.querySelectorAll('[data-brand]').forEach((n) => (n.textContent = cfg.brandName));
  if (cfg.contactEmail) {
    const a = Object.assign(document.createElement('a'), { href: `mailto:${cfg.contactEmail}`, textContent: cfg.contactEmail });
    $('#contact').append('Contact: ', a);
  }
}).catch(() => {});

$('#withdraw-btn').addEventListener('click', async () => {
  const btn = $('#withdraw-btn');
  btn.disabled = true;
  $('#withdraw-err').textContent = '';
  try {
    const res = await fetch(`/api/stories/${id}/withdraw`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
    history.replaceState(null, '', '/withdraw');
    $('#with-link').hidden = true;
    $('#done').hidden = false;
    $('#done').focus();
  } catch (e) {
    $('#withdraw-err').textContent = e.message;
    btn.disabled = false;
  }
});
