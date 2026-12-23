// Aster's look on the phone, all of it from the PC: the album (or theme, or game) colours, the
// theme, Dull mode, glass and corners (as the same classes the desktop's #app has), the living
// background's sky, Song mood (sky-mood.js, shared with the desktop) and the stars
// (star-field.js, shared too). Effects follow the PC's switch for phones and the phone's own
// reduced motion; everything stops while the page is hidden.
import { skyTiles, rain } from '../sky-tiles.js';
import '../sky-mood.js';
import { addStars, starsUpdate } from '../star-field.js';
import { effectsOn, on, ph } from './state.js';

const app = document.getElementById('app');
const sky = app.querySelector('.sky-tint');
// The PC's #app classes the phone's CSS knows about; anything else (the desktop's layouts,
// its window state) stays on the PC.
const KEEP = /^(theme-light|dull|my-accent|glass-(clear|frosted)|corners-(square|soft)|pal-ease)$/;
let shownClasses = [];

addStars(app.querySelector('.music-stars'), 'music');
app.style.setProperty('--rain-sky', rain(420, 420, 1700, 0.16, 0.65));

function applyLook(l) {
  if (!l) return;
  const keep = (l.classes ?? []).filter((c) => KEEP.test(c));
  for (const c of shownClasses) if (!keep.includes(c)) app.classList.remove(c);
  for (const c of keep) app.classList.add(c);
  shownClasses = keep;
  for (const [k, v] of Object.entries(l.vars ?? {})) {
    if (/^(bg|c[123]|accent|on-accent|dim|my-accent|my-on-accent)$/.test(k) && /^[#a-z0-9(),.%\s-]*$/i.test(v ?? '')) {
      if (v) app.style.setProperty(`--${k}`, v); else app.style.removeProperty(`--${k}`);
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && l.vars?.bg && /^#[0-9a-f]{3,8}$/i.test(l.vars.bg)) meta.content = l.dull ? '#0f0f13' : l.vars.bg;
  fx();
}

/** Effects on or off: the moving layers, the living background, the stars. */
export function fx() {
  const l = ph.look;
  const moving = effectsOn() && !ph.gaming && !document.hidden;
  app.classList.toggle('fx-off', !effectsOn());
  app.classList.toggle('gaming', ph.gaming);
  app.classList.toggle('is-hidden', document.hidden);
  const living = l?.sky && l.fx?.livingBg && !l.dull && !ph.gaming;
  sky.hidden = !living;
  if (living) {
    sky.dataset.sky = /^(dawn|day|dusk|night)$/.test(l.sky.phase) ? l.sky.phase : '';
    sky.dataset.wx = /^(rain|snow|grey)$/.test(l.sky.wx) && effectsOn() ? l.sky.wx : '';
  }
  // The breathing light, the beat on the glow: only while music plays, the effects are on and the page shows.
  app.classList.toggle('breathing', moving && l?.breath !== false && !l?.dull && Boolean(ph.status?.playing));
  if (moving) skyTiles(0);
  starsUpdate();
}

on('look', applyLook);
on('gaming', fx);
on('status', (s) => { app.classList.toggle('is-playing', Boolean(s?.playing)); fx(); });
document.addEventListener('visibilitychange', fx);
addEventListener('resize', () => { if (effectsOn()) skyTiles(0); starsUpdate(); });

// The background drift, as on the PC: each blob eases out to its far point and back, in one
// small step every 4 s (the PC steps every 2; on a phone the slower step saves battery and
// can't be told apart). Set from script so the blobs paint flat with the page.
const DRIFT = [
  { el: app.querySelector('.b1'), half: 38, to: [8, 6, 1.06] },
  { el: app.querySelector('.b2'), half: 44, to: [-6, -8, 0.95] },
  { el: app.querySelector('.b3'), half: 52, to: [10, -12, 1.1] },
];
const STEP_S = 4;
let driftT = 0;
setInterval(() => {
  if (document.hidden || !effectsOn() || ph.gaming || ph.look?.dull) return;
  driftT += STEP_S;
  for (const d of DRIFT) {
    const steps = d.half / STEP_S, k = Math.floor(driftT / STEP_S) % Math.round(2 * steps);
    const p = (k <= steps ? k : 2 * steps - k) / steps;
    const [x, y, sc] = d.to;
    d.el.style.transform = p ? `translate(${(x * p).toFixed(3)}%, ${(y * p).toFixed(3)}%) scale(${(1 + (sc - 1) * p).toFixed(4)})` : '';
  }
}, STEP_S * 1000);
