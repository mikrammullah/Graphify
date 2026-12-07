// Hover or keyboard focus on an index item previews that piece in the image panel.
const media = document.querySelector('#idx-media');
const caption = document.querySelector('#idx-caption');
const links = [...document.querySelectorAll('#idx a')];
const select = (a) => {
  links.forEach((l) => l.setAttribute('aria-current', String(l === a)));
  media.style.backgroundColor = a.dataset.tone;
  caption.textContent = a.dataset.label;
};
links.forEach((a) => { a.addEventListener('mouseenter', () => select(a)); a.addEventListener('focus', () => select(a)); });
select(links[0]);
fetch('/api/stories?limit=60').then((r) => r.json()).then(({ stories }) => {
  if (stories.length) document.querySelector('#story-count').textContent = `${stories.length} ${stories.length === 1 ? 'voice' : 'voices'} so far`;
}).catch(() => {});
