// What Aster's sounds are made of: a soft tone, a click and a second of noise. Each draws itself
// onto `out`, any node of a Web Audio context. sounds.js and sounds-retro.js build with them.

const noises = new WeakMap(); // context -> a second of noise, made once, that every click is cut from
export function noise(ctx) {
  let b = noises.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.round(ctx.sampleRate), ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noises.set(ctx, b);
  }
  return b;
}

// A little random spread, so a run of clicks sounds like a real switch and not a machine gun.
export const vary = (x, by) => x * (1 + (Math.random() * 2 - 1) * by);

// A gentle tone that swells in and fades away.
export function tone(out, t, { f, len, gain, type = 'sine', attack = 0.008, glide = 0, pan = 0 }) {
  const ctx = out.context;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(f * glide, t + len);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  let node = o.connect(g);
  if (pan) {
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    node = node.connect(p);
  }
  node.connect(out);
  o.start(t);
  o.stop(t + len + 0.02);
}

// A click the way a real one is made: a tiny snap of noise for the contact, and a
// short "tock" from the body that drops in pitch as it dies away.
export function click(out, t, { pitch = 1, gain = 1, len = 0.016 }) {
  const ctx = out.context;
  const n = ctx.createBufferSource();
  n.buffer = noise(ctx);
  n.playbackRate.value = vary(1, 0.15);
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = vary(3800 * pitch, 0.08);
  band.Q.value = 1.2;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(gain * 3.4, t);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(band).connect(ng).connect(out);
  n.start(t, Math.random() * 0.02, len + 0.01);
  tone(out, t, { f: vary(1500 * pitch, 0.05), len: len * 1.6, gain, attack: 0.0008, glide: 0.55 });
}
