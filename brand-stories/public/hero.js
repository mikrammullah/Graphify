// Hero, "Voices First": features a recent published story, preferring one with a voice recording.
// Only approved stories reach /api/stories. With none yet, the placeholder line in index.html stays.
const $ = (s) => document.querySelector(s);
const MAX = 220;

// One voice at a time: starting any recording on the page pauses the others (hero and story wall).
document.addEventListener('play', (e) => {
  for (const a of document.querySelectorAll('audio')) if (a !== e.target) a.pause();
}, true);

try {
  const { stories } = await (await fetch('/api/stories?limit=24')).json();
  const s = stories.find((x) => x.hasAudio && x.body) || stories.find((x) => x.body);
  if (s) {
    const text = s.body.length > MAX ? s.body.slice(0, s.body.lastIndexOf(' ', MAX)) + '…' : s.body;
    $('#hero-quote').textContent = `“${text}”`;
    $('#hero-kicker').textContent = s.title ? `From the story archive · ${s.title}` : 'From the story archive';
    $('#hero-attribution').replaceChildren(Object.assign(document.createElement('strong'), { textContent: '@' + s.username }));
    $('#hero-more').textContent = stories.length > 1 ? 'Read all the stories' : 'Read the story';
    if (s.hasAudio) {
      const audio = $('#hero-voice');
      const btn = $('#hero-play');
      const label = $('#hero-play-label');
      audio.src = `/api/stories/${s.id}/audio`;
      btn.hidden = false;
      btn.setAttribute('aria-label', `Hear @${s.username} tell it`);
      // play() rejects if another recording starts before this one loads; that is expected, not an error.
      btn.addEventListener('click', () => (audio.paused ? audio.play().catch(() => {}) : audio.pause()));
      audio.addEventListener('play', () => { btn.dataset.playing = ''; label.textContent = 'Pause'; btn.setAttribute('aria-label', `Pause @${s.username}'s recording`); });
      const reset = () => { delete btn.dataset.playing; label.textContent = 'Hear it in their voice'; btn.setAttribute('aria-label', `Hear @${s.username} tell it`); };
      audio.addEventListener('pause', reset);
      audio.addEventListener('ended', reset);
    }
  }
} catch { /* keep the placeholder line */ }
