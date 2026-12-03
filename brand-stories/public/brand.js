fetch('/api/config').then((r) => r.json()).then((c) => document.querySelectorAll('[data-brand]').forEach((n) => (n.textContent = c.brandName))).catch(() => {});
