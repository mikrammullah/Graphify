const $ = (s) => document.querySelector(s);
const [id, token] = location.hash.slice(1).split('.');
const valid = /^[0-9a-f-]{36}$/.test(id || '') && token;
$(valid ? '#with-link' : '#no-link').hidden = false;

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

$('#removal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  for (const k of ['username', 'email']) { $(`#r-${k}-err`).textContent = ''; $(`#r-${k}`).setAttribute('aria-invalid', 'false'); }
  $('#r-form-err').textContent = '';
  const btn = $('#r-submit');
  btn.disabled = true;
  try {
    const res = await fetch('/api/removal-requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      for (const [k, msg] of Object.entries(out.fields || {})) { $(`#r-${k}-err`).textContent = msg; $(`#r-${k}`).setAttribute('aria-invalid', 'true'); }
      const first = Object.keys(out.fields || {})[0];
      if (first) $(`#r-${first}`).focus();
      $('#r-form-err').textContent = out.error || 'Something went wrong. Please try again.';
      return;
    }
    form.hidden = true;
    const done = $('#r-done');
    done.textContent = out.slaHours
      ? `Request received. We'll confirm the story is yours and remove it within ${out.slaHours} hours. We'll reply to the email you gave.`
      : 'Request received.';
    done.hidden = false;
    done.focus();
  } catch {
    $('#r-form-err').textContent = 'Network error. Your request was not sent. Please try again.';
  } finally {
    btn.disabled = false;
  }
});
