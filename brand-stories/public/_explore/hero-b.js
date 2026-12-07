// Feature a real published story, preferring one with a voice recording. Falls back to the house quote.
const $ = (s) => document.querySelector(s);
const MAX = 220;
try {
  const { stories } = await (await fetch('/api/stories?limit=24')).json();
  const s = stories.find((x) => x.hasAudio && x.body) || stories.find((x) => x.body);
  if (s) {
    const text = s.body.length > MAX ? s.body.slice(0, s.body.lastIndexOf(' ', MAX)) + '…' : s.body;
    $('#quote').textContent = `“${text}”`;
    $('#kicker').textContent = s.title ? `From the story archive · ${s.title}` : 'From the story archive';
    $('#attribution').replaceChildren(Object.assign(document.createElement('strong'), { textContent: '@' + s.username }));
    $('#more').textContent = stories.length > 1 ? `Read all ${stories.length} stories` : 'Read the story';
    if (s.hasAudio) {
      const audio = $('#voice');
      const btn = $('#play');
      audio.src = `/api/stories/${s.id}/audio`;
      btn.hidden = false;
      btn.addEventListener('click', () => (audio.paused ? audio.play() : audio.pause()));
      audio.addEventListener('play', () => { btn.setAttribute('aria-pressed', 'true'); $('#play-label').textContent = 'Pause'; });
      const reset = () => { btn.setAttribute('aria-pressed', 'false'); $('#play-label').textContent = 'Hear it in their voice'; };
      audio.addEventListener('pause', reset);
      audio.addEventListener('ended', reset);
    }
  }
} catch { /* keep the house quote */ }
