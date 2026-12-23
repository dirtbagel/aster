// Retromorphism's keys and switches are recordings of real ones (2.0.3): the tape keys of a Sony
// CFD-9 boombox, and the power button of an old television for the switches. Both were given to the
// public domain (CC0); SOURCES.md says where they came from. src/audio/keys.ogg holds nine clips,
// one every quarter of a second. It is read once, the first time a sound may be needed, and kept.
// (It travels inside a script of its own, as Aster's page may fetch nothing, itself included.)

const SLOT = 0.25;
const CLIPS = ['snap', 'press1', 'press2', 'press3', 'up1', 'up2', 'up3', 'on', 'off'];
// The same machine at three sizes: slowed a little a key sounds bigger and thicker, sped up
// smaller. [clips to choose from, speed, loudness]
const KINDS = {
  deckDown: [['press1', 'press2', 'press3'], 0.84, 1],
  deckUp: [['up1', 'up2', 'up3'], 0.86, 1],
  latchDown: [['press2', 'press3', 'press1'], 0.98, 0.8],
  latchUp: [['up2', 'up3', 'up1'], 0.96, 0.85],
  keyDown: [['snap', 'press2', 'press3'], 1.1, 0.6],
  keyUp: [['up1', 'up3', 'up2'], 1.08, 0.65],
  slideOn: [['on'], 0.94, 0.75],
  slideOff: [['off'], 0.94, 0.75],
};

const read = (file) => file
  .then((m) => Uint8Array.from(atob(m.default.split(',')[1]), (c) => c.charCodeAt(0)).buffer)
  .then((data) => new OfflineAudioContext(1, 1, 48000).decodeAudioData(data));
let clips = null, asked = null;
/** Reads the recordings, without opening the sound device. */
export function readClips() {
  asked ??= read(import('./audio/keys.ogg?inline'))
    .then((b) => { clips = b; })
    .catch(() => { asked = null; }); // try again at the next press
  return asked;
}

// The Shelf's save cards (2.1): a real game cartridge going in and coming out, on the same terms.
// Read with the Shelf page, as nothing else plays them.
const CARD = 0.55; // seconds each
let cards = null;
export function readCards() {
  if (!cards) read(import('./audio/cards.ogg?inline')).then((b) => { cards = b; }, () => {});
}
export function card(out, t, { gain, which }) {
  if (!cards) return;
  const s = out.context.createBufferSource(), g = out.context.createGain();
  s.buffer = cards;
  g.gain.value = gain;
  s.connect(g).connect(out);
  s.start(t, which * CARD, CARD - 0.005);
}

let take = 0;
/** Plays `kind` onto `out` at time `t`. `pitch` lets each key on a panel be itself. */
export function strike(out, t, { kind, gain, pitch = 1 }) {
  if (!clips) { // the very first press: a few thousandths of a second late, not silent
    const from = performance.now();
    readClips().then(() => { if (clips && performance.now() - from < 150) strike(out, out.context.currentTime, { kind, gain, pitch }); });
    return;
  }
  const [names, speed, loud] = KINDS[kind], ctx = out.context;
  take += 1 + (Math.random() < 0.4); // never the same take twice running, where there are three
  const s = ctx.createBufferSource(), g = ctx.createGain();
  s.buffer = clips;
  s.playbackRate.value = speed * pitch * (0.985 + Math.random() * 0.03);
  g.gain.value = gain * loud * (0.92 + Math.random() * 0.16);
  s.connect(g).connect(out);
  s.start(t, CLIPS.indexOf(names[take % names.length]) * SLOT, SLOT - 0.005);
}
