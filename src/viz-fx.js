// The visualizer's two softer styles: Rings (soft rings that pulse out from the album art
// with the beat) and Dust (slow specks around the art that the beat lifts). visualizer.js
// owns the frame loop, the strips and the skip-a-frame check; this module only works out
// what to draw. Each style returns the numbers it draws (`shape`) so an unchanged frame is
// skipped, and draws only small sprites and plain strokes (no live blur), so a frame stays cheap.
import { calm, el } from './dom.js';

const RING_LIFE = 1700; // ms a ring takes to reach its widest and fade
const RING_GAP = 260;   // ms between rings at the most, so a fast beat doesn't stack them up
const rings = [];
let bassAvg = 0, bassLast = 0, ringAt = 0;
let calmLvl = 0;

// The art's rounded corner, re-read now and then (it changes only with the window's size).
let corner = { at: -1e9, r: 22 };
function artCorner() {
  const now = performance.now();
  if (now - corner.at > 2000) corner = { at: now, r: parseFloat(getComputedStyle(el.art).borderTopLeftRadius) || 22 };
  return corner.r;
}

// The bass end of the levels: what the rings and the dust follow.
function bassOf(shown) {
  const m = Math.min(6, shown.length);
  let b = 0;
  for (let i = 0; i < m; i++) b += shown[i];
  return m ? b / m : 0;
}

// One soft dot per colour, made once and stamped, rather than blurred live every frame.
const sprites = new Map();
function sprite(color, soft) {
  const key = `${color}|${soft}`;
  let s = sprites.get(key);
  if (!s) {
    if (sprites.size > 12) clearFx();
    const c = new OffscreenCanvas(32, 32);
    const x = c.getContext('2d');
    const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, color);
    g.addColorStop(soft ? 0.25 : 0.55, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 32, 32);
    s = c.transferToImageBitmap();
    sprites.set(key, s);
  }
  return s;
}

/** Let go of the cached sprites (the music stopped or the colours changed a lot). */
export function clearFx() {
  for (const s of sprites.values()) s.close();
  sprites.clear();
}

// ---------- Rings ----------
// A new ring starts when the bass jumps above its recent average; each one grows outward
// from just off the art's edge, its corners rounding into a circle as it goes, and fades.
// With reduced motion there is one still ring whose brightness follows the beat instead.
function ringsFx(g) {
  const { x0, y0, aw, ah, dpr, vf, out, now, dt, shown, dull, quiet } = g;
  const bass = bassOf(shown);
  const span = Math.min(40, 18 + 20 * vf) * dpr;
  const r0 = artCorner() * dpr;
  const shape = [];
  const list = [];
  if (calm.matches) {
    rings.length = 0;
    calmLvl += (bass - calmLvl) * Math.min(1, dt / 400);
    const a = Math.round(Math.min(1, calmLvl * 1.6) * 20) / 20;
    if (a > 0.05) list.push([out + span * 0.4, a * 0.6]);
  } else {
    // A slow average to rise above, so a loud song doesn't fire on every frame.
    bassAvg += (bass - bassAvg) * Math.min(1, dt / 600);
    const jump = bass - bassLast;
    bassLast = bass;
    if (bass > 0.2 && bass > bassAvg * 1.18 && jump > 0.02 && now - ringAt > RING_GAP && rings.length < 6) {
      ringAt = now;
      rings.push({ born: now, k: Math.min(1, 0.4 + bass) });
    }
    while (rings.length && now - rings[0].born > RING_LIFE) rings.shift();
    for (const r of rings) {
      const p = (now - r.born) / RING_LIFE;
      const ease = 1 - Math.pow(1 - p, 2.2);
      list.push([out + ease * span, r.k * Math.pow(1 - p, 1.5) * 0.75 * Math.min(1, vf + 0.2)]);
    }
  }
  for (const [o, a] of list) shape.push(o, a * 40);
  const draw = (ctx) => {
    for (const [o, a] of list) {
      if (a <= 0.01) continue;
      // The corners round out toward a circle as the ring grows.
      const r = Math.min(r0 + o * 1.6, (Math.min(aw, ah) + 2 * o) / 2);
      ctx.beginPath();
      ctx.roundRect(x0 - o, y0 - o, aw + 2 * o, ah + 2 * o, r);
      // A wide faint stroke under a thin one reads as a soft ring, without a live blur.
      if (!dull && !quiet) {
        ctx.globalAlpha = a * 0.22;
        ctx.lineWidth = 9 * dpr;
        ctx.stroke();
      }
      ctx.globalAlpha = a;
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();
    }
  };
  return { shape, draw, reach: out + span + 6 * dpr };
}

// ---------- Dust ----------
// Fine specks scattered in a band around the art. Each drifts slowly upward and sways a little;
// the beat, smoothed over about half a second, lifts them a little faster and brightens them
// gently (a soft swell, not a flash). Reduced motion keeps them still.
let specks = [];
let dustLvl = 0;
function seed(n) {
  specks = Array.from({ length: n }, () => ({
    t: Math.random(),            // where around the art, 0..1 of the way round
    d: Math.random(),            // how far out, 0..1 of the band
    lift: Math.random(),         // how far up it has drifted, 0..1 of its climb
    size: 0.5 + Math.random() * 0.7,
    speed: 0.6 + Math.random() * 0.8,
    phase: Math.random() * Math.PI * 2,
    hue: Math.floor(Math.random() * 4),
  }));
}
function dustFx(g) {
  const { x0, y0, aw, ah, dpr, vf, out, now, dt, shown, dull, quiet, cols } = g;
  const n = quiet ? 36 : 90;
  if (specks.length !== n) seed(n);
  // The beat eases in and out rather than jumping frame to frame.
  dustLvl += (bassOf(shown) - dustLvl) * Math.min(1, dt / 450);
  const bass = dustLvl;
  const band = Math.min(40, 16 + 18 * vf) * dpr;
  const climb = 28 * dpr;
  const still = calm.matches;
  const per = 2 * (aw + ah);
  const shape = [];
  const pts = [];
  for (const s of specks) {
    if (!still) {
      // About 30 s for a full climb when it's quiet, about half that on a strong beat.
      s.lift += (dt / 1000) * s.speed * (0.03 + bass * 0.1 * vf);
      if (s.lift >= 1) { s.lift -= 1; s.t = Math.random(); s.d = Math.random(); }
    }
    // A point on the art's outline, pushed out by the speck's distance.
    let p = s.t * per, x, y;
    const o = out + s.d * band;
    if (p < aw) { x = x0 + p; y = y0 - o; }
    else if ((p -= aw) < ah) { x = x0 + aw + o; y = y0 + p; }
    else if ((p -= ah) < aw) { x = x0 + aw - p; y = y0 + ah + o; }
    else { p -= aw; x = x0 - o; y = y0 + ah - p; }
    y -= s.lift * climb;
    if (!still) x += Math.sin(now / 2400 + s.phase) * 3 * dpr;
    // Fade in at the start of the climb and out at the end, so nothing pops.
    const fade = Math.min(1, s.lift * 5, (1 - s.lift) * 4);
    const a = Math.round((0.4 + 0.25 * Math.min(1, bass * 1.5)) * fade * Math.min(1, vf + 0.25) * 20) / 20;
    const size = (s.size + bass * 0.2) * 2.2 * dpr * (dull ? 0.8 : 1);
    pts.push([x, y, size, a, cols[s.hue % cols.length]]);
    shape.push(x, y, size, a * 40);
  }
  const draw = (ctx, sx, sy, sw, sh) => {
    for (const [x, y, size, a, c] of pts) {
      if (a <= 0 || x + size < sx || x - size > sx + sw || y + size < sy || y - size > sy + sh) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(sprite(c, !dull && !quiet), x - size, y - size, size * 2, size * 2);
    }
  };
  return { shape, draw, reach: out + band + 8 * dpr };
}

/** What a Rings or Dust frame draws: { shape, draw(ctx, x, y, w, h), reach }. */
export function vizFx(style, g) {
  return style === 'rings' ? ringsFx(g) : dustFx(g);
}

/** Forget the beat and the rings when the music stops, so nothing replays on resume. */
export function resetFx() {
  rings.length = 0;
  bassAvg = 0; bassLast = 0; calmLvl = 0; dustLvl = 0;
}
