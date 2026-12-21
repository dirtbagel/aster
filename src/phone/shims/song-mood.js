// The phone's stand-in for the desktop's song-mood.js: the PC works out Song mood and sends it
// in the look, eased already; this hands it to sky-mood.js and viz-fx.js as their own.
import { on, ph } from '../state.js';

const NEUTRAL = { on: false, live: 0.5, bright: 0.5 };
export const moodNow = () => (ph.look?.mood?.on ? { on: true, live: ph.look.mood.live ?? 0.5, bright: ph.look.mood.bright ?? 0.5 } : NEUTRAL);

let last = '';
const fns = new Set();
/** Called with the mood each time it changes. */
export function onMood(fn) { fns.add(fn); }
on('look', () => {
  const k = JSON.stringify(moodNow());
  if (k === last) return;
  last = k;
  for (const fn of fns) fn(moodNow());
});
