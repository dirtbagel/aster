// Song mood moves the sky (1.6): song-mood.js says how lively and how bright the song is;
// this sets the pace of what already moves.
// - Stars behind the Music page and down the sidebar: about 0.6× their usual drift for a calm
//   song, 1.5× for a lively one.
// - The glow's breathing: one breath about every 12 seconds when calm, every 5 when lively.
// - Dark songs cool the glow (and the dust, viz-fx.js) a little; bright songs warm it. Small
//   shifts, so the album's colours stay in charge.
// Speeds change by easing the running animations' playback rate, so nothing restarts or jumps.
// Nothing changes in Dull mode or while a game calms Aster, and with reduced motion Song mood
// moves nothing at all (the tint, which isn't motion, still follows).
import { gameCalm } from './ambience.js';
import { calm } from './dom.js';
import { moodNow, onMood } from './song-mood.js';

const app = document.getElementById('app');
const DRIFT = new Set(['star-drift', 'sky-fall']);
const TWINKLE = new Set(['star-twinkle', 'rail-twinkle', 'rs-twinkle']); // the stars' own glimmer: follows only the pause
const BREATH = new Set(['breathe-s', 'breathe']);
const SCOPE = '.music-stars, .rail-stars, .real-stars, .album-light';
const dull = () => app.classList.contains('dull');

/** The mood when it may change how things move, or null (off, Dull mode, a game, reduced motion). */
export function moodMoves() {
  const m = moodNow();
  return m.on && !calm.matches && !gameCalm() && !dull() ? m : null;
}

// 0.6× at calm, 1× in the middle, 1.5× at lively.
const starRate = (live) => (live < 0.5 ? 0.6 + 0.8 * live : 1 + (live - 0.5));
// The breath is 9 s as drawn: 12 s at calm, 9 s in the middle, 5 s at lively.
const breathRate = (live) => 9 / (live < 0.5 ? 12 - 6 * live : 9 - 8 * (live - 0.5));
let rates = { star: 1, twinkle: 1, breath: 1 };
let pace = 1; // how far the stars have slowed for a paused song: 1 as usual, towards 0 (star-pause.js)
/** Slows every star (0 to 1). The phone page never calls it. */
export function setStarPace(v) { pace = v; apply(); }

function setRate(a) {
  const name = a.animationName;
  const r = DRIFT.has(name) ? rates.star : TWINKLE.has(name) ? rates.twinkle : BREATH.has(name) ? rates.breath : null;
  if (r == null || !a.effect?.target?.closest?.(SCOPE)) return;
  if (Math.abs(a.playbackRate - r) > 0.002) a.updatePlaybackRate(r);
}

// The warm or cool shift: up to 16% of a soft amber (bright) or blue (dark), in whole steps.
let tintNow = { color: '#ffffff', amt: 0 };
/** The dust's tint: { color, amt } with amt from 0 to 0.16. */
export const moodTint = () => tintNow;

function apply() {
  const m = moodMoves();
  const live = m ? m.live : 0.5;
  const next = { star: Math.round(starRate(live) * pace * 100) / 100, twinkle: Math.round(pace * 100) / 100, breath: Math.round(breathRate(live) * 100) / 100 };
  if (next.star !== rates.star || next.twinkle !== rates.twinkle || next.breath !== rates.breath) {
    rates = next;
    for (const a of document.getAnimations()) setRate(a);
  }
  const t = moodNow();
  const on = t.on && !gameCalm() && !dull();
  const pct = on ? Math.round(Math.abs(t.bright - 0.5) * 2 * 32) / 2 /* half steps, too fine to see */ : 0;
  const color = t.bright >= 0.5 ? '#ffc27a' : '#86a9ff';
  if (pct !== Math.round(tintNow.amt * 200) / 2 || (pct && color !== tintNow.color)) {
    tintNow = { color, amt: pct / 100 };
    app.style.setProperty('--mood-tint', color);
    app.style.setProperty('--mood-mix', `${pct}%`);
  }
}

// A CSS animation that starts again (a page change, the glow starting to breathe) takes the
// current pace straight away.
document.addEventListener('animationstart', (e) => {
  if ((rates.star === 1 && rates.twinkle === 1 && rates.breath === 1) || !(DRIFT.has(e.animationName) || TWINKLE.has(e.animationName) || BREATH.has(e.animationName))) return;
  for (const a of e.target.getAnimations({ subtree: true })) setRate(a);
});
onMood(apply);
for (const ev of ['aster:extras', 'aster:game', 'aster:dull']) window.addEventListener(ev, apply);
calm.addEventListener('change', apply);
// Dull mode can also come from a game's mood, which sends no event of its own.
new MutationObserver(apply).observe(app, { attributes: true, attributeFilter: ['class'] });
apply();
