// Retromorphism's own sounds (2.0.1): key switches, a tape deck's keys, relays and the plain
// beeps of an early computer's speaker. All made on the spot (sound-kit.js), like Aster Core's,
// and named the same, so whatever plays a sound needn't know which style is on.
import { noise, tone, vary } from './sound-kit.js';

// A burst of noise through one band: the body of every knock and clack here.
function knock(out, t, { f, q = 1, gain, len, type = 'bandpass' }) {
  const ctx = out.context, n = ctx.createBufferSource(), band = ctx.createBiquadFilter(), g = ctx.createGain();
  n.buffer = noise(ctx);
  band.type = type;
  band.frequency.value = vary(f, 0.06);
  band.Q.value = q;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(band).connect(g).connect(out);
  n.start(t, Math.random() * 0.5, len + 0.01);
}
// A keyboard's switch: the cap lands, the plate under it answers, and the spring sings a little.
function clack(out, t, v, pitch = 1) {
  knock(out, t, { f: 2300 * pitch, q: 0.9, gain: v * 2.6, len: 0.018 });
  tone(out, t, { f: vary(310 * pitch, 0.04), len: 0.05, gain: v * 1.1, type: 'triangle', attack: 0.001, glide: 0.6 });
  tone(out, t + 0.002, { f: vary(3350 * pitch, 0.02), len: 0.045, gain: v * 0.09, attack: 0.001 });
}
// Something heavier, with a mechanism behind it.
function thunk(out, t, v) {
  knock(out, t, { f: 620, type: 'lowpass', gain: v * 3.4, len: 0.045 });
  tone(out, t, { f: vary(128, 0.04), len: 0.11, gain: v * 1.9, attack: 0.001, glide: 0.5 });
}
// The small speaker: a square wave with its edges rounded off by the cardboard cone.
function speaker(out) {
  const cone = out.context.createBiquadFilter();
  cone.type = 'lowpass';
  cone.frequency.value = 2300;
  cone.connect(out);
  return cone;
}
const beeps = (out, t, v, notes) => {
  const cone = speaker(out);
  for (const [f, at, len, g = 1] of notes) tone(cone, t + at, { f, len, gain: v * 0.42 * g, type: 'square', attack: 0.002 });
};

export const RETRO_SOUNDS = {
  tap: (out, t, v) => { clack(out, t, v); clack(out, t + vary(0.062, 0.12), v * 0.28, 1.35); },
  // A rocker switch closing a relay: low then high going on, high then low going off
  on: (out, t, v) => { thunk(out, t, v * 0.55); clack(out, t + 0.048, v * 0.95, 1.2); },
  off: (out, t, v) => { clack(out, t, v * 0.8, 1.05); thunk(out, t + 0.046, v * 0.6); },
  open: (out, t, v) => beeps(out, t, v, [[440, 0, 0.05], [660, 0.055, 0.05], [880, 0.11, 0.09]]),
  close: (out, t, v) => beeps(out, t, v, [[880, 0, 0.045], [660, 0.05, 0.045], [440, 0.1, 0.08]]),
  done: (out, t, v) => beeps(out, t, v, [[659, 0, 0.12], [659, 0.15, 0.12], [988, 0.3, 0.2], [1319, 0.48, 0.5]]),
  star: (out, t, v) => beeps(out, t, v, [[659, 0, 0.04], [988, 0.05, 0.04], [1319, 0.1, 0.04], [1976, 0.15, 0.04], [2637, 0.2, 0.16, 0.8]]),
  // A tape deck's key: down with a thunk, then the latch catches
  key: (out, t, v) => { thunk(out, t, v * 0.8); clack(out, t + 0.034, v * 0.6, 0.8); },
  turn,
  welcome,
};

// The set turns round on its stand, and knocks home (styles/retro/motion.css times the picture).
function turn(out, t, v) {
  const ctx = out.context, o = ctx.createOscillator(), low = ctx.createBiquadFilter(), g = ctx.createGain();
  o.type = 'sawtooth';
  o.frequency.setValueAtTime(62, t);
  o.frequency.linearRampToValueAtTime(104, t + 0.26);
  o.frequency.linearRampToValueAtTime(70, t + 0.58);
  low.type = 'lowpass';
  low.frequency.value = 420;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(v * 0.5, t + 0.12);
  g.gain.setValueAtTime(v * 0.5, t + 0.4);
  g.gain.linearRampToValueAtTime(0, t + 0.6);
  o.connect(low).connect(g).connect(out);
  o.start(t);
  o.stop(t + 0.62);
  thunk(out, t + 0.6, v * 0.7);
}

// Switched on: the power key goes in, the transformer hums, the tube's whine climbs out of
// hearing, the drive looks for its disk, and the speaker plays the machine's own little tune.
function welcome(out, t, v) {
  thunk(out, t, v);
  clack(out, t + 0.04, v * 0.8, 0.85);
  for (const [f, g] of [[60, 0.9], [120, 0.55], [180, 0.2]]) tone(out, t + 0.06, { f, len: 1.9, gain: v * g, attack: 0.35 });
  tone(out, t + 0.08, { f: 2400, len: 0.9, gain: v * 0.1, attack: 0.25, glide: 3.4 });
  for (const at of [0.5, 0.57, 0.64, 0.78, 0.85]) knock(out, t + at, { f: 900, q: 5, gain: v * 1.5, len: 0.028 });
  const tune = [[330, 1.02, 0.2], [494, 1.16, 0.2], [740, 1.3, 0.2], [831, 1.44, 0.9]];
  beeps(out, t, v, tune);
  // The last note rings on, with a softer one an octave below
  tone(out, t + 1.44, { f: 415.5, len: 1.3, gain: v * 0.5, type: 'triangle', attack: 0.01 });
}
