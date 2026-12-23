// Song mood moves the sky (1.6): song-mood.js says how lively and how bright the song is;
// this sets the pace of what already moves.
// - Stars behind the Music page and down the sidebar: about 0.6× their usual drift for a calm
//   song, 1.5× for a lively one.
// - The glow's breathing: one breath about every 12 seconds when calm, every 5 when lively.
// - Dark songs cool the glow (and the dust, viz-fx.js) a little; bright songs warm it. Small
//   shifts, so the album's colours stay in charge.
// Only the speed changes, so nothing restarts or jumps.
// Nothing changes in Dull mode or while a game calms Aster, and with reduced motion Song mood
// moves nothing at all (the tint, which isn't motion, still follows).
import { gameCalm } from './ambience.js';
import { calm } from './dom.js';
import { moodNow, onMood } from './song-mood.js';
import { setMoving } from './sky-clock.js';
import { setStarRate } from './star-field.js';

const app = document.getElementById('app');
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
let rates = { drift: 1, twinkle: 1, breath: 1 };
let pace = 1; // how far the stars have slowed for a paused song: 1 as usual, towards 0 (star-pause.js)
/** Slows every star (0 to 1). The phone page never calls it. */
export function setStarPace(v) { pace = v; apply(); }

// The real stars' twinkle (sky-night.js) is a CSS animation: it only follows the pause.
function setTwinkle(a) {
  if (a.animationName === 'rs-twinkle' && Math.abs(a.playbackRate - rates.twinkle) > 0.002) a.updatePlaybackRate(rates.twinkle);
}

// The glow's breathing: --breath goes from 0 to 1 and back on a sine, one breath every 9 s as drawn.
const light = document.querySelector('.album-light');
let breath = 0;
function breathe(dt) {
  breath = (breath + (dt * rates.breath) / 9) % 1;
  light.style.setProperty('--breath', (0.5 - 0.5 * Math.cos(breath * Math.PI * 2)).toFixed(3));
}

// The warm or cool shift: up to 16% of a soft amber (bright) or blue (dark), in whole steps.
let tintNow = { color: '#ffffff', amt: 0 };
/** The dust's tint: { color, amt } with amt from 0 to 0.16. */
export const moodTint = () => tintNow;

function apply() {
  const m = moodMoves();
  const live = m ? m.live : 0.5;
  const next = { drift: Math.round(starRate(live) * pace * 100) / 100, twinkle: Math.round(pace * 100) / 100, breath: Math.round(breathRate(live) * 100) / 100 };
  if (next.drift !== rates.drift || next.twinkle !== rates.twinkle || next.breath !== rates.breath) {
    const paced = next.twinkle !== rates.twinkle;
    rates = next;
    setStarRate(next.drift, next.twinkle);
    if (paced) for (const a of document.getAnimations()) setTwinkle(a);
  }
  setMoving(breathe, app.classList.contains('breathing') && !calm.matches);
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

// A twinkle that starts again (a page change) takes the current pace straight away.
document.addEventListener('animationstart', (e) => {
  if (rates.twinkle === 1 || e.animationName !== 'rs-twinkle') return;
  for (const a of e.target.getAnimations({ subtree: true })) setTwinkle(a);
});
onMood(apply);
for (const ev of ['aster:extras', 'aster:game', 'aster:dull']) window.addEventListener(ev, apply);
calm.addEventListener('change', apply);
// Dull mode can also come from a game's mood, which sends no event of its own; .breathing comes from the player.
new MutationObserver(apply).observe(app, { attributes: true, attributeFilter: ['class'] });
apply();
