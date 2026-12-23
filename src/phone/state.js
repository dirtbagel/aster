// What the phone knows, all of it from the PC: the song, the look (colours, theme, Dull mode,
// effects, Song mood, the clock face) and whether a game is running. Pages read it here and
// hear about changes with on(); nothing on the phone changes a setting.
const fns = new Map();
/** Calls fn(value) each time `what` changes ('status', 'look', 'gaming', 'cover', 'link', 'viz'). */
export function on(what, fn) {
  if (!fns.has(what)) fns.set(what, new Set());
  fns.get(what).add(fn);
  return () => fns.get(what).delete(fn);
}
export function tell(what, value) { for (const f of fns.get(what) ?? []) f(value); }

export const ph = {
  status: null,     // the PC's now playing (title, artist, playing, positionMs, durationMs, volume…)
  statusAt: 0,      // when it arrived, to move the time along between updates
  cover: '',        // the cover as a data: URL
  look: null,       // the PC's look
  gaming: false,
  signedIn: false,
  version: '',
};

// Reduced motion on the phone, or effects turned off on the PC (Settings › Shortcuts and devices › Phone link › Phone).
export const reduce = matchMedia('(prefers-reduced-motion: reduce)');
/** The PC's switch for effects on phones (the visualizer follows only this one). */
export const phoneFx = () => ph.look?.phone?.effects !== false;
/** Moving effects (the drift, twinkling, the breathing light): the PC's switch and the phone's own reduced motion. */
export const effectsOn = () => phoneFx() && !reduce.matches;
export const still = () => !effectsOn() || ph.gaming;
export const dull = () => Boolean(ph.look?.dull);
reduce.addEventListener('change', () => tell('look', ph.look));
/** Frames a second for anything drawn on the phone (Settings › Shortcuts and devices › Phone link › Phone). */
export const fps = () => ([15, 30, 60].includes(ph.look?.phone?.fps) ? ph.look.phone.fps : 30);

/** Where the song is now: the last position the PC sent, moved on by the time since. */
export function position() {
  const s = ph.status;
  if (!s) return 0;
  const run = s.playing ? Date.now() - ph.statusAt : 0;
  return Math.min(s.durationMs || Infinity, (s.positionMs || 0) + run);
}
