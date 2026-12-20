// Slow volume fades for the sleep timer and wake-up. A fade only runs while Aster controls
// the music app's own volume (not the whole PC's), so other sounds are never faded with it.
// If someone moves the volume themselves during a fade, the fade gives way and leaves it there.
import { setVolume, vol } from './player.js';

const STEP_MS = 1000;
// How far the reported level may drift from what we set before it counts as someone else's move.
const SLACK = 4;

/** True when the volume belongs to the music app and can be faded. */
export const canFade = () => vol.available && vol.scope === 'app' && !vol.muted;

/**
 * Fades the app volume from `from` to `to` (0 to 100) over `ms`. Calls done(true) when it
 * reached the end, done(false) if it stopped early (someone moved the volume, or the app's
 * own volume went away). Returns a function that stops it without calling done.
 */
export function fadeVolume(from, to, ms, done = () => {}) {
  const steps = Math.max(1, Math.round(ms / STEP_MS));
  let i = 0;
  let last = Math.round(from);
  let timer = 0;
  setVolume(last);
  const step = () => {
    if (!canFade() || Math.abs(vol.level * 100 - last) > SLACK) { timer = 0; done(false); return; }
    i += 1;
    last = Math.round(from + (to - from) * (i / steps));
    setVolume(last);
    if (i >= steps) { timer = 0; done(true); return; }
    timer = setTimeout(step, STEP_MS);
  };
  timer = setTimeout(step, STEP_MS);
  return () => { clearTimeout(timer); timer = 0; };
}
