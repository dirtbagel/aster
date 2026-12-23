// The colours of a window easing from one song's to the next's. Every part of the page takes them
// from its root, so each change of them styles the whole page again. A CSS transition would do that
// at every refresh of the screen, some 200 times a song on a fast one, and leave a hundred or more MB
// behind for the engine to tidy up. Here it is about 18 times, on the backdrop's own clock.
import { setMoving } from './sky-clock.js';

const LASTS = 1.2; // seconds
const STEP_MS = 1000 / 15;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const plain = (c) => /^#[0-9a-f]{6}$/i.test(c ?? '');

/** Returns `paint(colours, still)` for one window: { name: '#rrggbb' } become `--name` on `root`. */
export function colourEase(root) {
  let now = {};       // on the page
  let from = null, to = null, t = 0;
  const put = (name, value) => { if (now[name] !== value) root.style.setProperty(`--${name}`, (now[name] = value)); };
  const move = (seconds) => {
    t = Math.min(1, t + seconds / LASTS);
    const k = t * t * (3 - 2 * t);
    for (const [name, end] of Object.entries(to)) {
      if (t === 1 || !from[name]) { put(name, end); continue; }
      const a = from[name], b = rgb(end);
      put(name, `#${a.map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('')}`);
    }
    if (t === 1) { setMoving(move, false); root.classList.remove('tinting'); }
  };
  return (colours, still = false) => {
    if (to && Object.entries(colours).every(([name, c]) => to[name] === c)) {
      if (still && t < 1) move(LASTS);
      return; // the same ones, or already on their way
    }
    to = { ...colours };
    from = Object.fromEntries(Object.keys(to).filter((name) => plain(now[name]) && plain(to[name])).map((name) => [name, rgb(now[name])]));
    t = 0;
    if (still || calm.matches || document.hidden || !Object.keys(from).length) move(LASTS);
    else { root.classList.add('tinting'); setMoving(move, true, STEP_MS); }
  };
}
