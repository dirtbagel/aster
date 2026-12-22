// The parts of Retromorphism's movement that need script (2.0.1; the rest is in
// styles/retro/motion.css):
// - Tuning in: a new cover opens out from a bright line, as a picture tube did.
// - Zooming: an outline runs from the button you pressed to the menu or card it opens.
// - Warming up: the screens flicker on when Aster starts, or when the style or its lights do.
// - The clock's figures are written again each minute.
// - The sounds only this style has: the deck's keys, and the set turning over.
// Each is one short movement and then nothing. None of it runs with animation effects off,
// while a game runs, or in another style.
import { el } from './dom.js';
import { calm } from './motion.js';
import { play } from './sounds.js';
import { flipped, snap } from './state.js';
import { isCore, style } from './style.js';

const quiet = () => isCore() || calm() || document.hidden;
const dull = () => el.app.classList.contains('dull');

// ---------- Tuning in ----------
const TUBE = [
  { clipPath: 'inset(49.6% 12% 49.6% 12%)', filter: 'brightness(3)' },
  { clipPath: 'inset(49.2% 0 49.2% 0)', filter: 'brightness(3)', offset: 0.25 },
  { clipPath: 'inset(0)', filter: 'brightness(1.5)', offset: 0.7 },
  { clipPath: 'inset(0)', filter: 'none' },
];
let tuned = null; // the song whose cover last tuned in: a sharper copy of it arriving later doesn't
el.artImg.addEventListener('load', () => {
  const key = snap?.trackKey ?? '';
  if (key === tuned) return;
  tuned = key;
  if (!quiet()) el.artImg.animate(TUBE, { duration: 420, easing: 'ease-out' });
});

// Once a new title is written out, that's it: moving to another page doesn't write it again.
el.meta.addEventListener('animationend', (e) => { if (e.animationName === 'rt-type' && e.target.classList.contains('sub')) el.meta.classList.remove('swap'); });

// ---------- Zooming ----------
const OPENS = '.menu, .fc-pop, .lk-panel, .playlists, .app-picker';
const CARDS = '.setup-card, .sr-card, .keys-card, .dy-card';
let pressed = null; // the last thing clicked, and when
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('button, [role="button"]');
  pressed = b ? { box: b.getBoundingClientRect(), at: performance.now() } : null;
}, true);

function zoom(to, from) {
  for (let i = 0; i < 3; i++) { // three outlines, each a little behind the last
    const line = document.createElement('div');
    line.className = 'rt-zoom';
    line.setAttribute('aria-hidden', 'true');
    el.app.append(line);
    const at = (r) => ({ transform: `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px` });
    const a = line.animate([at(from), at(to)], { duration: 150, delay: i * 25, easing: 'steps(6)', fill: 'backwards' });
    a.onfinish = a.oncancel = () => line.remove();
  }
}
new MutationObserver((changes) => {
  if (quiet()) return;
  for (const { target } of changes) {
    if (target.hidden) continue;
    const box = target.matches(OPENS) ? target : target.querySelector?.(`:scope > :is(${CARDS})`);
    // Only for something a press just opened: nothing flies in when Aster opens it by itself.
    if (!box || !pressed || performance.now() - pressed.at > 400) continue;
    const to = box.getBoundingClientRect();
    if (!to.width) continue;
    zoom(to, pressed.box);
    pressed = null;
    box.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 150 });
  }
}).observe(el.app, { subtree: true, attributes: true, attributeFilter: ['hidden'] });

// ---------- Warming up ----------
const SCREENS = '.meta-row, .seek-wrap, .wx-hero, .mp-cells, .mp-row, .ring-wrap, .pc-graph';
const GLOW = [{ filter: 'brightness(.25)' }, { filter: 'brightness(.35)', offset: 0.3 }, { filter: 'brightness(1.3)', offset: 0.36 }, { filter: 'brightness(.6)', offset: 0.44 }, { filter: 'brightness(1.12)', offset: 0.7 }, { filter: 'none' }];
export function warmUp() {
  if (quiet() || dull()) return;
  for (const s of el.app.querySelectorAll(SCREENS)) if (s.offsetWidth) s.animate(GLOW, { duration: 620 });
}
let worn = style;
window.addEventListener('aster:style', () => { if (worn !== style) { worn = style; requestAnimationFrame(warmUp); } });
window.addEventListener('aster:dull', () => { if (!dull()) warmUp(); });
warmUp();

// ---------- The clock ----------
let first = true;
new MutationObserver(() => {
  if (first) { first = false; return; }
  if (!quiet()) el.clock.querySelector('.ck-time').animate([{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0)' }], { duration: 260, easing: 'steps(7)' });
}).observe(el.clock.querySelector('.ck-time'), { childList: true, characterData: true, subtree: true });

// ---------- Sounds of its own ----------
// (sounds.js keeps them quiet unless Soft sounds is on; Aster Core has none by these names.)
document.addEventListener('click', (e) => { if (e.target.closest?.('.controls button, .mp-play')) play('key'); });
let turned = flipped;
new MutationObserver(() => { if (turned !== flipped) { turned = flipped; if (!calm()) play('turn'); } }).observe(el.info, { attributeFilter: ['aria-hidden'] });
