// One slow clock for everything that drifts on the backdrop (the stars, the glow's breathing, rain
// and snow). The window is only redrawn when something in it changes, so several slow movements
// that each kept their own time would redraw it several times as often, and a CSS animation would
// redraw it at every refresh of the screen (170 times a second on some). Here they all move in the
// same pictures: about 12 a second, or 30 while it rains. While the visualizer draws, they move in
// its pictures instead of adding any of their own (nudge).
const EVERY_MS = 1000 / 12;

const movers = new Map(); // what moves → { every, last }
let timer = 0;

// `early`: how much of its wait a mover may skip, so that it joins a picture being drawn anyway.
function run(early = 0.1) {
  clearTimeout(timer);
  timer = 0;
  const now = performance.now();
  let next = Infinity;
  for (const [move, m] of movers) {
    if (now - m.last >= m.every * (1 - early)) {
      move(Math.min(250, now - m.last) / 1000); // after a pause nothing leaps ahead
      m.last = now;
    }
    next = Math.min(next, m.every);
  }
  if (next < Infinity) timer = setTimeout(run, next);
}

/** Calls `move(seconds since the last time)` every `every` ms, until setMoving(move, false). */
export function setMoving(move, on, every = EVERY_MS) {
  if (!on) { movers.delete(move); return; }
  const m = movers.get(move);
  if (m) { m.every = every; return; }
  movers.set(move, { every, last: performance.now() - every });
  clearTimeout(timer);
  timer = setTimeout(run, 0);
}

/** Something else is drawing now: whatever is nearly due moves along with it. */
export function nudge() {
  if (timer) run(0.28);
}
