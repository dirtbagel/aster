// One clock for everything that drifts on the backdrop (the stars, the glow's breathing, rain and
// snow). The window is only redrawn when something in it changes, so several slow movements that
// each kept their own time would redraw it several times as often, and a CSS animation would
// redraw it at every refresh of the screen (170 times a second on some). Here they all move in the
// same pictures: no more than the quickest of them needs, and never more than 60 a second.
// - Something quick (rain, snow, a sliding title): 60 pictures a second, in step with the screen.
// - Only slow things: a plain timer, as few pictures as they need. While the visualizer draws,
//   they move in its pictures instead of adding any of their own (nudge).
export const SIXTY = 1000 / 60;
const EVERY_MS = 1000 / 12;
const JOIN = 0.28; // how much of its wait a slow mover may skip to join a picture drawn anyway

const movers = new Map(); // what moves → { every, last }
const waiting = new Map(); // drawn once in the first picture after a time (inPicture) → that time
let timer = 0;
let raf = 0; // running while something quick moves
let due = 0, before = 0; // the next picture's time, and the last refresh of the screen

function move(now, early) {
  for (const [fn, m] of movers) {
    if (now - m.last < m.every * (1 - early) && !(raf && m.every <= SIXTY)) continue; // what is quick moves in every picture
    fn(Math.min(250, now - m.last) / 1000); // after a pause nothing leaps ahead
    m.last = now;
  }
}

const quickest = () => Math.min(Infinity, ...[...movers.values()].map((m) => m.every));

function run(early = 0.1) {
  clearTimeout(timer);
  timer = 0;
  move(performance.now(), early);
  plan();
}

// Pictures are due at even times, and each is drawn at the refresh nearest to its own. A screen of
// 60 gets one at every refresh, and a faster one still gets 60 a second.
function refresh(now) {
  raf = requestAnimationFrame(refresh);
  const gap = Math.min(SIXTY, now - before);
  before = now;
  if (now < due - gap / 2) return;
  due = now - due > SIXTY ? now + SIXTY : due + SIXTY; // late by more than a picture: start counting afresh
  move(now, JOIN);
  for (const [fn, at] of waiting) if (now >= at - gap / 2) { waiting.delete(fn); fn(); }
  plan();
}

// Chooses between the two ways of keeping time, whenever what moves has changed.
function plan(soon = false) {
  const next = quickest();
  if (next <= SIXTY) {
    clearTimeout(timer);
    timer = 0;
    if (!raf) { due = 0; before = performance.now(); raf = requestAnimationFrame(refresh); }
    return;
  }
  if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
    for (const [fn, at] of waiting) setTimeout(fn, Math.max(0, at - performance.now()));
    waiting.clear();
  }
  if (soon) { clearTimeout(timer); timer = 0; }
  if (next < Infinity && !timer) timer = setTimeout(run, soon ? 0 : next);
}

/** Calls `move(seconds since the last time)` every `every` ms, until setMoving(move, false). */
export function setMoving(fn, on, every = EVERY_MS) {
  const m = movers.get(fn);
  if (on && m?.every === every) return;
  if (!on) { if (movers.delete(fn)) plan(); return; }
  if (m) m.every = every;
  else movers.set(fn, { every, last: performance.now() - every });
  plan(true);
}

/** Something else is drawing now: whatever is nearly due moves along with it. */
export function nudge() {
  if (timer) run(JOIN);
}

/** Calls `fn` once in `wait` ms; while something quick moves, together with its picture. */
export function inPicture(fn, wait) {
  if (raf) waiting.set(fn, performance.now() + wait);
  else setTimeout(fn, wait);
}
