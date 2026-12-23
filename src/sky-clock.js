// One slow clock for everything that drifts on the backdrop (the stars, the glow's breathing).
// The window is only redrawn when something in it changes, so several slow movements that each
// kept their own time would redraw it several times as often. Here they all move in the same
// picture, about 12 times a second; and while the visualizer draws, they move in its pictures
// instead of adding any of their own (nudge).
const EVERY_MS = 1000 / 12;
const NUDGE_MS = 60; // the visualizer draws every 33 ms: this takes every other one

const movers = new Set();
let timer = 0, last = 0;

function run() {
  clearTimeout(timer);
  timer = 0;
  const now = performance.now();
  const dt = Math.min(250, now - last) / 1000; // after a pause nothing leaps ahead
  last = now;
  for (const move of movers) move(dt);
  if (movers.size) timer = setTimeout(run, EVERY_MS);
}

/** Calls `move(seconds since the last time)` on every tick, until setMoving(move, false). */
export function setMoving(move, on) {
  if (on === movers.has(move)) return;
  if (!on) { movers.delete(move); return; }
  movers.add(move);
  if (!timer) { last = performance.now(); timer = setTimeout(run, 0); }
}

/** Something else is drawing now: move along with it if it is nearly time anyway. */
export function nudge() {
  if (timer && performance.now() - last >= NUDGE_MS) run();
}
