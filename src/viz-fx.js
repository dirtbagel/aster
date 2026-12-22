// The visualizer's two softer styles: Rings (soft rings that pulse out from the album art
// with the beat) and Dust (slow specks around the art that the beat lifts). visualizer.js
// owns the frame loop, the strips and the skip-a-frame check; this module only works out
// what to draw. Each style returns the numbers it draws (`shape`) so an unchanged frame is
// skipped, and draws only small sprites and plain strokes (no live blur), so a frame stays cheap.
import { calm, el } from './dom.js';
import { moodMoves, moodTint } from './sky-mood.js';
import { resetSkyFx, skyFx } from './viz-sky.js';

const RING_LIFE = 1700; // ms a ring takes to reach its widest and fade
const RING_GAP = 260;   // ms between rings at the most, so a fast beat doesn't stack them up
const RING_SOFT = [[13, 0.07], [8, 0.1], [4, 0.16]]; // each glow stroke's width (css px) and strength
const rings = [];
let kickAvg = 0, kickLast = 0, midLast = 0, ringAt = 0;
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

// The deep bass only, below about 60 Hz: the levels' first two bands (about 23 and 47 Hz) in
// full and the third (about 70 Hz) at a third, which is where a kick drum's thump sits.
// Guitars, bass lines and synths live higher up, so they no longer set off a ring.
function kickOf(levels) {
  if (levels.length < 3) return 0;
  return (levels[0] + levels[1] + levels[2] / 3) / (7 / 3);
}
// The average of bands a..b-1.
function avgOf(levels, a, b) {
  a = Math.min(a, levels.length); b = Math.min(b, levels.length);
  let m = 0;
  for (let i = a; i < b; i++) m += levels[i];
  return b > a ? m / (b - a) : 0;
}

// One soft dot per colour, made once and stamped, rather than blurred live every frame.
const sprites = new Map();
export function sprite(color, soft) {
  const key = `${color}|${soft}`;
  let s = sprites.get(key);
  if (!s) {
    if (sprites.size > 16) clearFx();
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

// A small star-shaped glint: two thin crossed rays that fade towards their tips, over a soft core.
export function glint() {
  let s = sprites.get('glint');
  if (!s) {
    const c = new OffscreenCanvas(64, 64);
    const x = c.getContext('2d');
    const blob = (sx, sy, a) => {
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 32);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.3, `rgba(255,255,255,${a * 0.4})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.setTransform(sx, 0, 0, sy, 32, 32);
      x.fillStyle = g;
      x.fillRect(-32, -32, 64, 64);
    };
    blob(1, 0.045, 0.95);
    blob(0.045, 1, 0.95);
    blob(0.3, 0.3, 0.7);
    s = c.transferToImageBitmap();
    sprites.set('glint', s);
  }
  return s;
}

/**
 * How clear a point is of the song's name (`avoid`: left, top, right, bottom on the canvas), 0 to 1,
 * so nothing is drawn over the words. Everything is clear where the caller gives no `avoid`.
 */
export function clearOf(avoid, x, y, soft) {
  if (!avoid) return 1;
  const d = Math.max(avoid[0] - x, x - avoid[2], avoid[1] - y, y - avoid[3]);
  return smooth(d / soft);
}

/** Let go of the cached sprites (the music stopped or the colours changed a lot). */
export function clearFx() {
  for (const s of sprites.values()) s.close();
  sprites.clear();
}

// ---------- Rings ----------
// A new ring starts on a kick: the deep bass (kickOf) jumps well above its recent average,
// and jumps more than the rest of the music does, so a guitar chord or a synth swell that
// lifts everything at once doesn't count. Each ring grows outward from just off the art's
// edge, its corners rounding into a circle and its line thinning as it goes, and fades.
// With reduced motion there is one still ring whose brightness follows the beat instead.
function ringsFx(g) {
  const { x0, y0, aw, ah, dpr, vf, out, now, dt, shown, raw, dull, quiet } = g;
  const span = Math.min(40, 18 + 20 * vf) * dpr;
  const r0 = artCorner() * dpr;
  const shape = [];
  const list = [];
  if (calm.matches) {
    rings.length = 0;
    calmLvl += (kickOf(shown) - calmLvl) * Math.min(1, dt / 400);
    const a = Math.round(Math.min(1, calmLvl * 1.6) * 20) / 20;
    if (a > 0.05) list.push([out + span * 0.4, a * 0.6, 0]);
  } else {
    // The levels as they arrive, not the eased copy the bars use: a kick is over in a few
    // frames, and easing smears its attack into everything around it.
    // kick: the deep bass. mid: the body of the music (about 150 Hz to 1 kHz). deep and upper:
    // below 60 Hz against about 95 to 165 Hz, where a bass guitar or a synth's low notes sit.
    const kick = kickOf(raw), mid = avgOf(raw, 8, 20);
    const deep = avgOf(raw, 0, 2), upper = avgOf(raw, 4, 7);
    const jump = kick - kickLast, midJump = mid - midLast;
    kickLast = kick; midLast = mid;
    // A slow average to rise above, so a loud song doesn't fire on every frame.
    kickAvg += (kick - kickAvg) * Math.min(1, dt / 500);
    // A kick: the deep bass jumps, jumps more than the rest of the music, and is the loudest part
    // of the low end. (Tried against made-up kicks, guitars, synth bass, hi-hats and pads:
    // the old test fired on nearly every guitar strum and synth note; this one almost never does.)
    if (kick > 0.3 && kick > kickAvg * 1.15 + 0.04 && jump > 0.09 && jump > midJump * 1.5 + 0.02
        && kick > mid && deep > upper - 0.05
        && now - ringAt > RING_GAP && rings.length < 6) {
      ringAt = now;
      rings.push({ born: now, k: Math.min(1, 0.45 + kick * 0.7) });
    }
    while (rings.length && now - rings[0].born > RING_LIFE) rings.shift();
    for (const r of rings) {
      const p = (now - r.born) / RING_LIFE;
      const ease = 1 - Math.pow(1 - p, 2.6);
      // Fade in over the first few frames, so a ring grows out of the art rather than popping on.
      const fadeIn = Math.min(1, p * 9);
      list.push([out + ease * span, r.k * fadeIn * Math.pow(1 - p, 1.6) * 0.75 * Math.min(1, vf + 0.2), p]);
    }
  }
  for (const [o, a] of list) shape.push(o, a * 40);
  const draw = (ctx) => {
    for (const [o, a, p] of list) {
      if (a <= 0.01) continue;
      // The corners round out toward a circle as the ring grows.
      const r = Math.min(r0 + o * 1.6, (Math.min(aw, ah) + 2 * o) / 2);
      ctx.beginPath();
      ctx.roundRect(x0 - o, y0 - o, aw + 2 * o, ah + 2 * o, r);
      // Wide faint strokes under a thin one read as a soft ring of light, without a live blur.
      if (!dull && !quiet) {
        for (const [w, o] of RING_SOFT) {
          ctx.globalAlpha = a * o;
          ctx.lineWidth = (w + w * 0.7 * p) * dpr;
          ctx.stroke();
        }
      }
      ctx.globalAlpha = a * (dull || quiet ? 1 : 0.7);
      ctx.lineWidth = (1.7 - 0.9 * p) * dpr;
      ctx.stroke();
    }
  };
  return { shape, draw, reach: out + span + 8 * dpr };
}

// ---------- Dust ----------
// Fine grains scattered in a band around the art, like dust in a beam of light. Each drifts slowly
// upward and a little away from the art, sways, and glimmers softly; the beat, smoothed over about
// half a second, lifts them a little faster and brightens them gently (a soft swell, not a flash).
// About one in seven is a flake that now and then turns and catches the light: it flares into a
// small glint and settles again, more often when the music is bright. Grains nearer the edge of the
// area the visualizer may draw in fade out, so they feather away instead of being cut off by a hard
// line. Reduced motion keeps them still.
let specks = [];
let dustLvl = 0;
const FEATHER = 22; // css px over which a speck fades out near the edge of the drawing area
const GLINT_MS = 900; // how long a flake's flare lasts
function seed(n) {
  specks = Array.from({ length: n }, (_, i) => {
    const near = Math.pow(Math.random(), 1.5); // 0 far (small, dim, slow) .. 1 near: a hint of depth
    return {
      t: Math.random(),            // where around the art, 0..1 of the way round
      d: Math.pow(Math.random(), 1.3), // how far out, 0..1 of the band: thicker near the art
      lift: Math.random(),         // how far up it has drifted, 0..1 of its climb
      near,
      size: 0.72 + near * 0.95 + Math.random() * 0.2,
      speed: 0.55 + near * 0.6 + Math.random() * 0.3,
      phase: Math.random() * Math.PI * 2,
      glim: 0.6 + Math.random() * 0.8, // how fast it glimmers
      hue: Math.floor(Math.random() * 4),
      flake: i % 7 === 0,          // one that can glint
      flare: -1e9,                 // when it last did
    };
  });
}
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
// Song mood (sky-mood.js) shapes the dust: a calm song drifts slowly with soft swells and long
// fades and fewer bright specks; a lively one rises quicker, lifts sharply on the beat and
// sparkles more. In the middle (or with Song mood off) it is exactly as before.
function dustMood() {
  const m = moodMoves();
  const l = m ? m.live : 0.5;
  const lo = Math.min(1, l * 2), hi = Math.max(0, l * 2 - 1); // 0..1 toward calm's middle, middle..lively
  const mix = (calmV, midV, livelyV) => (l < 0.5 ? calmV + (midV - calmV) * lo : midV + (livelyV - midV) * hi);
  return { speed: mix(0.6, 1, 1.5), swell: mix(760, 450, 230), glim: mix(0.1, 0.18, 0.3), beat: mix(0.12, 0.2, 0.32), fadeIn: mix(2.6, 5, 6), fadeOut: mix(1.8, 3.5, 4.5), bright: mix(0.15, 0.22, 0.26) };
}
// Each colour nudged toward the mood's warm or cool tint (cached: the colours change slowly).
let tinted = { key: '', list: [] };
let paled = { key: '', list: [] };
// Each colour part of the way to white: dust is lit by the album's light, and a dark cover's own
// colours would leave it all but invisible on the dark backdrop.
export function paleCols(cols, k = 0.45) {
  const key = `${cols.join()}|${k}`;
  if (paled.key !== key) paled = { key, list: cols.map((c) => mixHex(c, '#ffffff', k)) };
  return paled.list;
}
export function tintCols(cols) {
  const t = moodTint();
  if (!t.amt) return cols;
  const key = `${cols.join()}|${t.color}|${t.amt}`;
  if (tinted.key !== key) tinted = { key, list: cols.map((c) => mixHex(c, t.color, t.amt)) };
  return tinted.list;
}
function rgbOf(c) {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (h) { const x = h[1].length === 3 ? h[1].replace(/./g, '$&$&') : h[1]; return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); }
  const r = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(c.trim());
  return r ? [Number(r[1]), Number(r[2]), Number(r[3])] : null;
}
function mixHex(a, b, k) {
  const x = rgbOf(a), y = rgbOf(b);
  if (!x || !y) return a;
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * k)).join(',')})`;
}

function dustFx(g) {
  const { x0, y0, aw, ah, W, H, dpr, vf, out, now, dt, shown, dull, quiet, avoid } = g;
  const cols = dull ? g.cols : paleCols(tintCols(g.cols));
  const md = dustMood();
  const per = 2 * (aw + ah);
  // About one grain for every 6 px round the art, in steps of 40 so resizing doesn't reshuffle them all.
  const n = quiet ? 60 : Math.min(280, Math.max(120, Math.round(per / dpr / 6 / 40) * 40));
  if (specks.length !== n) seed(n);
  // The beat eases in and out rather than jumping frame to frame.
  dustLvl += (bassOf(shown) - dustLvl) * Math.min(1, dt / md.swell);
  const bass = dustLvl;
  const band = Math.min(52, 22 + 22 * vf) * dpr;
  const climb = 26 * dpr;
  const still = calm.matches;
  const reach = out + band + climb + 6 * dpr;
  const feather = FEATHER * dpr;
  const shape = [];
  const pts = [], glints = [];
  // How likely a flake is to catch the light this frame: about one flare a second in all when the
  // music is quiet, four or five when its top end is bright.
  const top = avgOf(shown, 20, 34);
  const chance = (dt / 1000) * (1 + 5 * Math.min(1, top * 1.6)) * (md.bright / 0.22) / Math.max(1, n / 7);
  for (const s of specks) {
    if (!still) {
      // About 30 s for a full climb when it's quiet, about half that on a strong beat.
      s.lift += (dt / 1000) * s.speed * md.speed * (0.03 + bass * 0.1 * vf);
      if (s.lift >= 1) { s.lift -= 1; s.t = Math.random(); s.d = Math.random(); }
    }
    // A point on the art's outline, pushed out by the speck's distance (and a little further
    // as it climbs, so the dust drifts off the art rather than straight up its sides).
    let p = s.t * per, x, y;
    const o = out + (s.d + s.lift * 0.35) * band;
    if (p < aw) { x = x0 + p; y = y0 - o; }
    else if ((p -= aw) < ah) { x = x0 + aw + o; y = y0 + p; }
    else if ((p -= ah) < aw) { x = x0 + aw - p; y = y0 + ah + o; }
    else { p -= aw; x = x0 - o; y = y0 + ah - p; }
    y -= s.lift * climb;
    if (!still) x += Math.sin(now / 2600 + s.phase) * 2.5 * dpr;
    // Fade in at the start of the climb and out at the end, so nothing pops.
    let fade = smooth(Math.min(1, s.lift * md.fadeIn, (1 - s.lift) * md.fadeOut));
    // Feather: fade out toward the edge of the area drawn (how far the strips reach around the
    // art) and toward the edge of the visualizer's box, where it would otherwise be cut off.
    const away = Math.max(x0 - x, x - (x0 + aw), y0 - y, y - (y0 + ah), 0);
    fade *= smooth((reach - away) / feather) * smooth(Math.min(x, y, W - x, H - y) / feather) * clearOf(avoid, x, y, 16 * dpr);
    // A slow glimmer, a little stronger on the beat.
    const glim = still ? 1 : 1 - md.glim + md.glim * Math.sin(now / 1000 * s.glim + s.phase * 3);
    const a = Math.round((0.46 + md.bright * 1.5 * s.near + md.beat * Math.min(1, bass * 1.5)) * glim * fade * Math.min(1, vf + 0.25) * 24) / 24;
    const size = (s.size + bass * 0.15) * 2 * dpr * (dull ? 0.8 : 1);
    pts.push([x, y, size, a, cols[s.hue % cols.length]]);
    shape.push(x, y, size, a * 40);
    if (!s.flake || still) continue;
    if (!quiet && now - s.flare > GLINT_MS * 3 && Math.random() < chance) s.flare = now;
    const q = (now - s.flare) / GLINT_MS;
    if (q >= 1) { shape.push(0); continue; }
    // Up quickly, down slowly, never brighter than its surroundings allow.
    const f = (q < 0.25 ? smooth(q / 0.25) : smooth((1 - q) / 0.75)) * fade * Math.min(1, vf + 0.25);
    glints.push([x, y, (3.2 + 3.6 * s.near) * dpr * (0.7 + 0.3 * f), f * 0.85]);
    shape.push(f * 40);
  }
  const draw = (ctx, sx, sy, sw, sh) => {
    for (const [x, y, size, a] of glints) {
      if (a <= 0.02 || x + size < sx || x - size > sx + sw || y + size < sy || y - size > sy + sh) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(glint(), x - size, y - size, size * 2, size * 2);
    }
    for (const [x, y, size, a, c] of pts) {
      if (a <= 0 || x + size < sx || x - size > sx + sw || y + size < sy || y - size > sy + sh) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(sprite(c, !dull && !quiet), x - size, y - size, size * 2, size * 2);
    }
  };
  return { shape, draw, reach };
}

/** The styles drawn here or in viz-sky.js (Bars and Wave are the caller's own). */
export const FX_STYLES = ['rings', 'dust', 'aurora', 'constellation'];
/** What a Rings, Dust, Aurora or Constellation frame draws: { shape, draw(ctx, x, y, w, h), reach }. */
export function vizFx(style, g) {
  if (style === 'aurora' || style === 'constellation') return skyFx(style, g);
  return style === 'rings' ? ringsFx(g) : dustFx(g);
}

/** Forget the beat and the rings when the music stops, so nothing replays on resume. */
export function resetFx() {
  rings.length = 0;
  kickAvg = 0; kickLast = 0; midLast = 0; calmLvl = 0; dustLvl = 0;
  resetSkyFx();
}
