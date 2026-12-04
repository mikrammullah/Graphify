// Fills brand + legal values from server config into [data-cfg] / [data-cfg-mail] elements.
// A missing value is shown highlighted, so an unfinished legal page is obvious and never silently blank.
fetch('/api/config').then((r) => r.json()).then((c) => {
  const values = { ...c.legal, brandName: c.brandName };
  document.querySelectorAll('[data-cfg]').forEach((n) => {
    const v = values[n.dataset.cfg];
    if (v !== undefined && v !== '') n.textContent = v;
    else { n.textContent = `[not set: ${n.dataset.cfg}]`; n.classList.add('missing'); }
  });
  document.querySelectorAll('[data-cfg-mail]').forEach((a) => {
    const v = values[a.dataset.cfgMail];
    if (v) { a.href = `mailto:${v}`; a.textContent = v; }
    else { a.textContent = `[not set: ${a.dataset.cfgMail}]`; a.classList.add('missing'); }
  });
}).catch(() => {});
