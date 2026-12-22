// Stars when paused (1.8.2, Settings › Appearance › Stars and sky): with "Slow, then stop", the stars behind
// the Music page and down the sidebar ease to a standstill over a few seconds when the music pauses,
// and set off again when it plays. Off ("No change") to begin with. It only changes the pace of the
// animations that already run (sky-mood.js), and once they stand still they are paused outright, so
// a paused song costs less than before.
import { extra, registerExtra } from './extras.js';
import { setStarPace } from './sky-mood.js';
import { snap } from './state.js';

registerExtra({ key: 'starsPause', label: 'Stars when paused', def: 'none', choices: [['none', 'No change'], ['slow', 'Slow, then stop']],
  hint: 'What the stars do when the music pauses. They set off again when it plays' });

const app = document.getElementById('app');
const WAIT_MS = 1200; // the gap between two songs isn't a pause
const SLOW_MS = 6000, START_MS = 2500;
let pace = 1, aim = 1, timer = 0, at = 0;

function step() {
  timer = 0;
  const now = performance.now();
  const dt = Math.min(400, now - at);
  at = now;
  pace = aim ? Math.min(1, pace + dt / START_MS) : Math.max(0, pace - dt / SLOW_MS);
  // Eased, so they lose way gently rather than at a steady rate. Never quite 0 while they move.
  setStarPace(Math.max(0.03, pace * pace * (3 - 2 * pace)));
  if (pace !== aim) timer = setTimeout(step, 120);
  else if (!aim) app.classList.add('stars-held'); // night.css: paused where they are
}
function go(to) {
  if (aim === to && !timer) return;
  aim = to;
  clearTimeout(timer);
  timer = 0;
  if (to) app.classList.remove('stars-held');
  if (pace === to) return;
  timer = setTimeout(() => { at = performance.now(); step(); }, to ? 0 : pace === 1 ? WAIT_MS : 0);
}
const check = () => go(extra('starsPause') === 'slow' && !(snap?.active && snap.playing) ? 0 : 1);

let last = null;
window.addEventListener('aster:media', () => {
  const on = Boolean(snap?.active && snap.playing);
  if (on === last) return;
  last = on;
  check();
});
window.addEventListener('aster:extras', (e) => { if (e.detail?.key === 'starsPause') check(); });
check();
