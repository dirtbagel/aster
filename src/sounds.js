// Soft UI sounds: tiny tones made on the spot with the Web Audio API, so there
// are no sound files to load. Off by default (Settings › Extras › Soft sounds).
// Web Audio doesn't register a media session, so these never take over the
// keyboard's media keys or show up in Windows' media controls.

import { isGaming } from './launcher.js';
import { extra, registerExtra } from './extras.js';

const LEVELS = { low: 0.05, mid: 0.1, high: 0.18 };
registerExtra({ key: 'sounds', label: 'Soft sounds', hint: 'Quiet clicks and chimes when you switch pages, flip a switch or open a menu. Silent while a game runs', def: false });
registerExtra({ key: 'soundVol', label: 'Sound volume', def: 'low', parent: 'sounds', choices: [['low', 'Low'], ['mid', 'Medium'], ['high', 'High']] });
let ctx = null;
let last = 0;

// Give a taste of the sound as it is turned on or its volume changes.
window.addEventListener('aster:extras', (e) => {
  if (e.detail?.key === 'soundVol' || (e.detail?.key === 'sounds' && e.detail.value)) setTimeout(() => play('tap'), 60);
});

// Each sound is a few notes: [frequency in Hz, start in s, length in s, type]
const SOUNDS = {
  tap: [[880, 0, 0.05, 'sine']],
  on: [[660, 0, 0.07, 'sine'], [990, 0.05, 0.09, 'sine']],
  off: [[740, 0, 0.07, 'sine'], [494, 0.05, 0.09, 'sine']],
  open: [[523, 0, 0.08, 'triangle'], [784, 0.04, 0.12, 'sine']],
  close: [[784, 0, 0.06, 'sine'], [523, 0.04, 0.09, 'triangle']],
  done: [[523, 0, 0.5, 'sine'], [659, 0.12, 0.5, 'sine'], [784, 0.24, 0.7, 'sine']],
  star: [[1319, 0, 0.25, 'sine'], [1760, 0.08, 0.3, 'sine'], [2637, 0.16, 0.4, 'sine']],
};

/** Play a named sound, if sounds are on. Quiet while a game runs, and never more than one every 40 ms. */
export function play(name, { force = false } = {}) {
  // Quiet while a game runs, and in Dull mode unless asked for (the focus chime)
  if ((!force && (!extra('sounds') || document.getElementById('app')?.classList.contains('dull'))) || document.hidden || isGaming()) return;
  const notes = SOUNDS[name];
  if (!notes) return;
  const now = performance.now();
  if (now - last < 40) return;
  last = now;
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') ctx.resume();
    const t0 = ctx.currentTime + 0.005;
    const peak = LEVELS[extra('soundVol')] ?? LEVELS.low;
    for (const [f, at, len, type] of notes) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + at);
      g.gain.linearRampToValueAtTime(peak, t0 + at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + at);
      o.stop(t0 + at + len + 0.02);
    }
  } catch { /* no audio device: stay silent */ }
}

// Let the audio device go when the window is hidden, so Aster holds nothing open.
document.addEventListener('visibilitychange', () => { if (document.hidden && ctx?.state === 'running') ctx.suspend(); });
