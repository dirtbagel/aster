// Retromorphism's own sounds: recordings of real keys and switches (retro-clicks.js), with the
// style's first clicks, made in code, laid quietly under them for a rounder knock. No beeps. Named as Aster Core's are, so whatever plays a sound needn't know which style is on;
// any that is missing here (the timer's chime) is Core's.
import { card, strike } from './retro-clicks.js';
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

// How loud the recording is. Kept low: these should be felt more than noticed.
const LOUD = 1;
// What lies under each: [thunk, clack, the clack's pitch, how long after the thunk it comes]
const UNDER = {
  deckDown: [0.5, 0.36, 0.8, 0.03], deckUp: [0, 0.2, 1.1, 0],
  latchDown: [0.18, 0.45, 0.95, 0], latchUp: [0, 0.18, 1.3, 0],
  keyDown: [0, 0.45, 1, 0], keyUp: [0, 0.14, 1.35, 0],
  slideOn: [0.25, 0.45, 1.2, 0.02], slideOff: [0.3, 0.4, 1.05, 0.02],
};
function hit(out, t, v, kind, pitch = 1) {
  const [low, high, note, after] = UNDER[kind];
  strike(out, t, { kind, pitch, gain: v * LOUD });
  if (low) thunk(out, t, v * low);
  clack(out, t + after, v * high, note * pitch);
}
let heard = -1e4; // when a key was last pressed or let go
// A key asked for by name: heard already if a finger is on it, else pressed and let go here
const whole = (kind) => (out, t, v) => {
  if (performance.now() - heard < 400) return;
  hit(out, t, v, `${kind}Down`);
  hit(out, t + vary(0.12, 0.12), v, `${kind}Up`);
};

export const RETRO_SOUNDS = {
  press: (out, t, v, { kind, pitch }) => { heard = performance.now(); hit(out, t, v, `${kind}Down`, pitch); },
  release: (out, t, v, { kind, pitch }) => { heard = performance.now(); hit(out, t, v, `${kind}Up`, pitch); },
  tap: whole('key'),
  open: whole('key'),
  close: whole('key'),
  on: (out, t, v) => hit(out, t, v, 'slideOn'),
  off: (out, t, v) => hit(out, t, v, 'slideOff'),
  // The Shelf's save cards
  plug: (out, t, v) => card(out, t, { gain: v * LOUD, which: 0 }),
  eject: (out, t, v) => card(out, t, { gain: v * LOUD, which: 1 }),
  // The set turns round on its stand (styles/retro/motion.css times the picture), and knocks home
  turn: (out, t, v) => hit(out, t + 0.57, v * 0.8, 'deckDown', 0.92),
  // Switched on: the television's own button, and its transformer humming as it warms
  welcome: (out, t, v) => {
    hit(out, t, v, 'slideOff', 0.9);
    for (const [f, g] of [[60, 0.7], [120, 0.4], [180, 0.12]]) tone(out, t + 0.12, { f, len: 2.2, gain: v * g * 0.5, attack: 0.5 });
  },
};
