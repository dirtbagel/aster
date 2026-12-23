// Soft UI sounds, made on the spot with the Web Audio API, so there are no sound
// files to load. (Retromorphism's keys are the exception: retro-clicks.js.) Off by default (Settings › General › Sounds).
// Web Audio doesn't register a media session, so these never take over the
// keyboard's media keys or show up in Windows' media controls.

import { isGaming } from './launcher.js';
import { extra, registerExtra } from './extras.js';
import { click, noise, tone, vary } from './sound-kit.js';
import { readClips } from './retro-clicks.js';
import { RETRO_SOUNDS } from './sounds-retro.js';
import { style } from './style.js';

const LEVELS = { low: 0.05, mid: 0.1, high: 0.18 };
registerExtra({ key: 'sounds', label: 'Soft sounds', hint: 'Quiet clicks and chimes when you switch pages, flip a switch or open a menu. Retromorphism has its own: recordings of real keys. Silent while a game runs', def: false });
registerExtra({ key: 'soundVol', label: 'Sound volume', def: 'low', parent: 'sounds', choices: [['low', 'Low'], ['mid', 'Medium'], ['high', 'High']] });
registerExtra({ key: 'welcomeSound', label: 'Welcome sound', hint: 'A soft shimmer of light when Aster starts, or an old television switched on in Retromorphism', def: true, parent: 'sounds' });
let ctx = null;
let last = 0;

// Give a taste of the sound as it is turned on or its volume changes.
window.addEventListener('aster:extras', (e) => {
  const { key, value } = e.detail ?? {};
  if (key === 'soundVol' || (key === 'sounds' && value)) setTimeout(() => play('tap'), 60);
  if (key === 'welcomeSound' && value) setTimeout(() => play('welcome'), 60);
});

// Retromorphism's are recordings: have them ready before the first press.
const ready = () => { if (style === 'retro' && extra('sounds')) readClips(); };
for (const e of ['aster:extras', 'aster:style']) window.addEventListener(e, ready);
ready();

// Each sound draws itself onto `out` from time `t`, at loudness `v`.
const CORE_SOUNDS = {
  // Page and tab changes: one crisp click with a faint release just after.
  tap: (out, t, v) => { click(out, t, { gain: v }); click(out, t + vary(0.032, 0.2), { pitch: 1.25, gain: v * 0.22, len: 0.01 }); },
  // Switches: press and release, brighter going on, deeper going off.
  on: (out, t, v) => { click(out, t, { pitch: 0.9, gain: v }); click(out, t + 0.05, { pitch: 1.3, gain: v * 0.7 }); },
  off: (out, t, v) => { click(out, t, { pitch: 1.2, gain: v }); click(out, t + 0.05, { pitch: 0.8, gain: v * 0.7 }); },
  open: (out, t, v) => { tone(out, t, { f: 523, len: 0.08, gain: v, type: 'triangle' }); tone(out, t + 0.04, { f: 784, len: 0.12, gain: v }); },
  close: (out, t, v) => { tone(out, t, { f: 784, len: 0.06, gain: v }); tone(out, t + 0.04, { f: 523, len: 0.09, gain: v, type: 'triangle' }); },
  done: (out, t, v) => [[523, 0, 0.5], [659, 0.12, 0.5], [784, 0.24, 0.7]].forEach(([f, at, len]) => tone(out, t + at, { f, len, gain: v })),
  star: (out, t, v) => [[1319, 0, 0.25], [1760, 0.08, 0.3], [2637, 0.16, 0.4]].forEach(([f, at, len]) => tone(out, t + at, { f, len, gain: v })),
  welcome,
};

// Light rays: a warm, airy chord blooms open while a breath of bright air rises
// through it and small glints of light sparkle upwards from side to side, then it all
// rings away through a soft echo. About three seconds, once, at start-up.
function welcome(out, t, v) {
  const ctx = out.context;
  // A soft echo, darkened on each pass, so the light seems to fill the room.
  const echo = ctx.createDelay(1);
  echo.delayTime.value = 0.19;
  const fb = ctx.createGain();
  fb.gain.value = 0.38;
  const dark = ctx.createBiquadFilter();
  dark.type = 'lowpass';
  dark.frequency.value = 3200;
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  const bus = ctx.createGain();
  bus.connect(out);
  bus.connect(echo).connect(dark).connect(fb).connect(echo);
  dark.connect(wet).connect(out);

  // The chord: D major with an added ninth, each note doubled and a hair out of tune for shimmer.
  for (const [f, g] of [[293.7, 0.5], [440, 0.6], [587.3, 0.55], [740, 0.45], [1318.5, 0.22]]) {
    for (const d of [-0.0025, 0.0025]) tone(bus, t, { f: f * (1 + d), len: 2.8, gain: v * g * 0.5, attack: 0.55, pan: d * 120 });
  }
  // The rising breath of air.
  const n = ctx.createBufferSource();
  n.buffer = noise(ctx);
  n.loop = true;
  const sweep = ctx.createBiquadFilter();
  sweep.type = 'bandpass';
  sweep.Q.value = 4;
  sweep.frequency.setValueAtTime(700, t);
  sweep.frequency.exponentialRampToValueAtTime(7000, t + 1.6);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0, t);
  ng.gain.linearRampToValueAtTime(v * 0.5, t + 0.9);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
  n.connect(sweep).connect(ng).connect(bus);
  n.start(t);
  n.stop(t + 2.3);
  // Glints climbing the scale, swapping sides as they go.
  const glints = [1174.7, 1480, 1760, 2217.5, 2349.3, 2960, 3520, 4434.9];
  glints.forEach((f, i) => tone(bus, t + 0.25 + i * 0.11, { f, len: 0.7, gain: v * 0.32 * (1 - i * 0.06), attack: 0.004, pan: i % 2 ? 0.6 : -0.6 }));
  // The echo feeds itself, so unhook it once the sound has rung out or it would linger.
  setTimeout(() => bus.disconnect(), 4500);
}

/** Play a named sound, if sounds are on. Quiet while a game runs, and never more than one every 40 ms.
 *  `key`: the key being pressed or let go in Retromorphism, which is never held back.
 *  `hidden`: also while Aster is minimised (the focus chime, which is there to call you back). */
export function play(name, { force = false, hidden = false, key = null } = {}) {
  // Quiet while a game runs, and in Dull mode unless asked for (the focus chime)
  if ((!force && (!extra('sounds') || document.getElementById('app')?.classList.contains('dull'))) || (document.hidden && !hidden) || isGaming()) return;
  const draw = (style === 'retro' && RETRO_SOUNDS[name]) || CORE_SOUNDS[name];
  if (!draw) return;
  const now = performance.now();
  if (!key) {
    if (now - last < 40) return;
    last = now;
  }
  try {
    ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') ctx.resume();
    if (document.hidden) setTimeout(() => { if (document.hidden) ctx.suspend(); }, 3000); // let the audio device go again
    draw(ctx.destination, ctx.currentTime + 0.005, LEVELS[extra('soundVol')] ?? LEVELS.low, key);
  } catch { /* no audio device: stay silent */ }
}

/** Once Aster has started, greet with the welcome sound if it's on. */
export function playWelcome() {
  if (extra('welcomeSound')) play('welcome');
}

// Let the audio device go when the window is hidden, so Aster holds nothing open.
document.addEventListener('visibilitychange', () => { if (document.hidden && ctx?.state === 'running') ctx.suspend(); });
