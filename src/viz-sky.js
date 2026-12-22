// The visualizer's two night-sky styles (1.8), drawn the same way as Rings and Dust (viz-fx.js
// hands them the frame; visualizer.js and the phone page own the loop and the skip-a-frame check):
// - Aurora: two soft curtains of light flowing round the cover in the album's colours, brightest at
//   its edge and thinning out to nothing (no live blur), with a few very faint stars beyond. It
//   follows how full the music is over a second or two, not the beat, so it breathes, never pulses.
// - Constellation: a field of small stars floating round the cover, each on its own slow way.
//   Neighbours are joined by thin lines that come and go as they pass. The bass spreads the field
//   and brings out the lines, a kick gives it a nudge, and each star glows with a part of the sound.
// Both follow Intensity (how far out and how bright), Gradient colours (the caller's paint),
// Dull mode (plain white, no glow layers) and Song mood (a calm song moves slower and softer,
// a lively one quicker). With reduced motion nothing drifts: only the brightness follows the music.
import { calm, el } from './dom.js';
import { moodMoves } from './sky-mood.js';
import { beatSensor } from './viz-beat.js';
import { clearOf, paleCols, sprite, tintCols } from './viz-fx.js';

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const pace = () => { const m = moodMoves(); return m ? 0.6 + m.live * 0.9 : 1; }; // 0.6 calm … 1.5 lively

// A point `o` out from a rounded outline (the art's corner radius `cr`) at `t` (0..1 round it),
// and the way straight out from there: corners turn smoothly instead of jumping.
function aroundRound(x0, y0, aw, ah, cr, t, o) {
  const sw = aw - 2 * cr, sh = ah - 2 * cr, arc = (Math.PI / 2) * cr;
  const per = 2 * (sw + sh) + 4 * arc;
  let p = (((t % 1) + 1) % 1) * per;
  const seg = [[sw, 0, -1], [arc, 1], [sh, 1, 0], [arc, 2], [sw, 0, 1], [arc, 3], [sh, -1, 0], [arc, 0]];
  const corners = [[x0 + cr, y0 + cr], [x0 + aw - cr, y0 + cr], [x0 + aw - cr, y0 + ah - cr], [x0 + cr, y0 + ah - cr]];
  const starts = [[x0 + cr, y0], null, [x0 + aw, y0 + cr], null, [x0 + aw - cr, y0 + ah], null, [x0, y0 + ah - cr], null];
  const dirs = [[1, 0], null, [0, 1], null, [-1, 0], null, [0, -1], null];
  for (let i = 0; i < 8; i++) {
    const len = seg[i][0];
    if (p > len && i < 7) { p -= len; continue; }
    if (i % 2 === 0) {
      const [sx, sy] = starts[i], [dx, dy] = dirs[i], nx = seg[i][1], ny = seg[i][2];
      return [sx + dx * p + nx * o, sy + dy * p + ny * o, nx, ny];
    }
    // Corners: top right, bottom right, bottom left, top left (the arc after each side).
    const c = corners[seg[i][1]];
    const a0 = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][(i - 1) / 2];
    const ang = a0 + (cr ? p / cr : 0);
    const nx = Math.cos(ang), ny = Math.sin(ang);
    return [c[0] + nx * (cr + o), c[1] + ny * (cr + o), nx, ny];
  }
  return [x0, y0, 0, -1];
}
let cornerAt = { at: -1e9, r: 22 };
function artCorner(el) {
  const now = performance.now();
  if (now - cornerAt.at > 2000) cornerAt = { at: now, r: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 22 };
  return cornerAt.r;
}

// ---------- Aurora ----------
// Each curtain is a band standing out from the cover all the way round, its depth rippling slowly
// along it. The band is filled several times, each a little shallower than the last, so its light is
// brightest at the cover and fades smoothly towards the tips, as a real curtain fades upward. The
// second curtain ripples the other way with its own folds, so the two never quite line up.
const CURTAINS = [
  { turns: [3, 5, 11], speed: [1, -1.4, 2.1], at: 0, deep: 1, a: 1 },
  { turns: [2, 7, 13], speed: [-0.8, 1.2, -1.9], at: 2.1, deep: 1.45, a: 0.6 },
];
const DEPTHS = 5; // fills per curtain
// Depth and strength of each fill: together they fall away as a smooth curve, not in steps.
const FILLS = Array.from({ length: DEPTHS }, (_, i) => [Math.pow((i + 1) / DEPTHS, 1.15), 0.15 - 0.062 * (i / DEPTHS)]);
let small = null; // the little canvas the curtains are painted on
let auHeld = null, auMs = 0; // the last frame, and the time passed since
let auLvl = 0, auPhase = 0, auStars = [];
// How full the music is above the bass: voices, chords, cymbals.
function bodyOf(levels) {
  let m = 0;
  const a = Math.min(7, levels.length), b = Math.min(32, levels.length);
  for (let i = a; i < b; i++) m += levels[i];
  return b > a ? m / (b - a) : 0;
}
function auroraFx(g) {
  const { x0, y0, aw, ah, W, H, dpr, vf, out, now, shown, dull, quiet, avoid } = g;
  let { dt } = g;
  const still = calm.matches;
  // It moves so slowly that 15 pictures a second look the same as 30: every other one is reused,
  // and the caller skips a frame that hasn't changed.
  const key = [x0, y0, aw, ah, W, H, dull, quiet, vf, out, g.cols, avoid].join();
  if (auHeld?.key === key && now - auHeld.at < 60) { auMs += dt; return auHeld.frame; }
  dt += auMs;
  auMs = 0;
  // Up over about a second, down over two: phrases move it, single beats don't.
  const body = Math.min(1, bodyOf(shown) * 1.5);
  auLvl += (body - auLvl) * (1 - Math.exp(-dt / (body > auLvl ? 1100 : 2200)));
  if (!still) auPhase += (dt / 1000) * 0.3 * pace();
  const band = Math.min(56, 22 + 24 * vf) * dpr;
  const lift = 0.62 + 0.38 * (still ? 0.5 : auLvl); // held still: only its brightness follows the music
  const cr = Math.min(artCorner(el.art) * dpr, Math.min(aw, ah) / 2);
  const n = Math.max(60, Math.round((2 * (aw + ah)) / (14 * dpr)));
  const base = out - 3 * dpr;
  const TAU = Math.PI * 2;
  const shape = [];
  const curtains = (dull || quiet ? CURTAINS.slice(0, 1) : CURTAINS).map((c) => {
    const rays = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * TAU;
      const wave = 0.5 + 0.26 * Math.sin(t * c.turns[0] + auPhase * c.speed[0] + c.at)
        + 0.16 * Math.sin(t * c.turns[1] + auPhase * c.speed[1] + c.at * 2)
        + 0.08 * Math.sin(t * c.turns[2] + auPhase * c.speed[2]);
      let len = (0.16 + 0.84 * wave) * band * c.deep * lift;
      const [bx, by, nx, ny] = aroundRound(x0, y0, aw, ah, cr, i / n, base);
      // The curtain draws in where the song's name sits under the cover.
      const k = clearOf(avoid, bx + nx * len, by + ny * len, 40 * dpr) * 0.6 + 0.4;
      const room = Math.min(W - bx, bx, H - by, by) - 9 * dpr; // and stops short of the edge of the drawing area
      len = Math.min(len, Math.max(0, room / Math.max(k, 0.01)));
      rays.push([bx, by, nx * len * k, ny * len * k]);
      if (i % 4 === 0) shape.push(bx + nx * len * k, by + ny * len * k);
    }
    return { a: c.a, rays };
  });
  const a = Math.round((0.5 + auLvl * 0.5) * Math.min(1, vf + 0.2) * 40) / 40;
  shape.push(a * 30);
  const reach = base + band * 1.45 + 10 * dpr;

  // A few very faint stars among and beyond the curtains, twinkling slowly in their places.
  if (!auStars.length) auStars = Array.from({ length: 46 }, () => ({ t: Math.random(), d: Math.random(), s: 0.45 + Math.pow(Math.random(), 3) * 0.6, p: Math.random() * TAU, v: 0.35 + Math.random() * 0.5 }));
  const stars = [];
  for (const s of quiet ? [] : auStars) {
    const [x, y] = aroundRound(x0, y0, aw, ah, cr, s.t, out + 5 * dpr + s.d * (reach - out - 12 * dpr));
    const tw = still ? 0.7 : 0.62 + 0.38 * Math.sin((now / 1000) * s.v + s.p);
    const o = Math.round(0.34 * tw * smooth(Math.min(x, y, W - x, H - y) / (12 * dpr)) * clearOf(avoid, x, y, 12 * dpr) * 40) / 40;
    stars.push([x, y, s.s * 1.5 * dpr, o]);
    shape.push(o * 20);
  }
  // The curtains are painted once a frame at about a seventh of the size and stretched back up, which
  // melts the fills into one smooth light for next to nothing (no blur filter). Made on the first of
  // the four strips round the cover, so a frame that is skipped makes none.
  let soft = null, rim = null;
  const line = (p, c, k) => { c.rays.forEach(([bx, by, dx, dy], i) => p[i ? 'lineTo' : 'moveTo'](bx + dx * k, by + dy * k)); p.closePath(); };
  const paint = (light) => {
    rim = new Path2D();
    rim.roundRect(x0 - base, y0 - base, aw + 2 * base, ah + 2 * base, cr + base);
    const q = 1 / (7 * dpr), w = Math.ceil(W * q), h = Math.ceil(H * q);
    if (!small || small.canvas.width !== w || small.canvas.height !== h) small = new OffscreenCanvas(w, h).getContext('2d');
    small.setTransform(1, 0, 0, 1, 0, 0);
    small.clearRect(0, 0, w, h);
    small.setTransform(q, 0, 0, q, 0, 0);
    small.fillStyle = light;
    for (const c of curtains) for (const [k, o] of quiet ? [[1, 0.14], [0.45, 0.16]] : FILLS) {
      const p = new Path2D();
      line(p, c, k);
      line(p, c, 0); // the cover's side of the band, cut out of it
      small.globalAlpha = a * c.a * o * (dull ? 0.6 : 1.45);
      small.fill(p, 'evenodd');
    }
    soft = small.canvas;
  };
  const draw = (ctx, sx, sy, sw, sh) => {
    if (!soft) paint(ctx.fillStyle);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    const q = 1 / (7 * dpr);
    ctx.drawImage(soft, sx * q, sy * q, sw * q, sh * q, sx, sy, sw, sh);
    // The bright lower edge along the cover: a thin line, and a soft one under it.
    ctx.lineJoin = 'round';
    if (!dull) { ctx.globalAlpha = a * 0.14; ctx.lineWidth = 4.5 * dpr; ctx.stroke(rim); }
    ctx.globalAlpha = a * (dull ? 0.6 : 0.22);
    ctx.lineWidth = 1.1 * dpr;
    ctx.stroke(rim);
    for (const [x, y, s, o] of stars) {
      if (o <= 0) continue;
      ctx.globalAlpha = o;
      ctx.drawImage(sprite('#ffffff', false), x - s, y - s, s * 2, s * 2);
    }
  };
  auHeld = { key, at: now, frame: { shape, draw, reach } };
  return auHeld.frame;
}

// ---------- Constellation ----------
let pts = [];
const beat = beatSensor();
let spread = 0, push = 0, lineLvl = 0;
function seed(n) {
  pts = Array.from({ length: n }, (_, i) => {
    const near = Math.pow(Math.random(), 1.7); // 0 far (small, slow) .. 1 near
    return {
      t: (i + Math.random()) / n, d: Math.random(),   // round the cover, and how far out
      vt: (Math.random() < 0.5 ? -1 : 1) * (4 + 7 * Math.random() + 5 * near), // css px a second round it
      a: Math.random() * 7, b: Math.random() * 7, w: 0.1 + Math.random() * 0.16, // its slow wandering in and out
      near, size: 0.62 + near * 1.05, hue: i % 4, band: 3 + Math.floor(Math.random() * 24), glow: 0, kick: 0,
    };
  });
}
function constellationFx(g) {
  const { x0, y0, aw, ah, W, H, dpr, vf, out, now, dt, shown, raw, dull, quiet, avoid } = g;
  const cols = dull ? g.cols : paleCols(tintCols(g.cols), 0.3);
  const still = calm.matches;
  const per = 2 * (aw + ah);
  // About one star for every 24 px round the art, in steps of 12 so resizing doesn't reshuffle them all.
  const n = quiet ? 28 : Math.min(84, Math.max(36, Math.round(per / dpr / 24 / 12) * 12));
  if (pts.length !== n) seed(n);
  const sp = pace(), s = dt / 1000;
  const k = (ms) => 1 - Math.exp(-dt / ms);
  const { bass, hit } = beat.hear(raw, now, dt);
  // The bass opens the field out; a strike nudges it, and the nudge settles over half a second.
  spread += ((still ? 0 : bass) - spread) * k(110);
  push = still ? 0 : Math.max(push * Math.exp(-dt / 260), hit);
  lineLvl += (Math.max(bass * 0.75, push) - lineLvl) * (Math.max(bass * 0.75, push) > lineLvl ? k(50) : k(420));
  if (hit && !still) for (const p of pts) if (Math.random() < 0.45) p.kick = Math.max(p.kick, hit * (0.5 + Math.random() * 0.5));
  const band = Math.min(60, 26 + 24 * vf) * dpr;
  const swell = 13 * dpr * Math.min(1.3, vf + 0.2);
  const reach = out + 4 * dpr + band + swell * 1.4 + 8 * dpr;
  const edge = 16 * dpr;
  const at = [];
  for (const p of pts) {
    if (!still) {
      // Always floating; a little quicker while the bass is up.
      p.t = (p.t + ((p.vt * dpr) / per) * s * sp * (1 + bass * 1.2 + p.kick * 2.5) + 1) % 1;
      p.a += s * p.w * sp * 2.2; p.b += s * p.w * sp * 1.4;
      p.kick *= Math.exp(-dt / 420);
    }
    const lvl = shown[Math.min(p.band, shown.length - 1)] ?? 0;
    p.glow += (Math.min(1, lvl * 1.3) - p.glow) * (lvl > p.glow ? k(70) : k(320));
    const d = 0.5 + (p.d - 0.5) * 0.7 + 0.24 * Math.sin(p.a) + 0.1 * Math.sin(p.b * 2.3);
    const o = out + 4 * dpr + Math.max(0, Math.min(1, d)) * band + (spread * 0.7 + push * 0.5) * swell * (0.45 + 0.75 * p.near);
    const [x, y] = aroundRound(x0, y0, aw, ah, Math.min(aw, ah) * 0.12, p.t, o);
    at.push([x, y, smooth(Math.min(x, y, W - x, H - y) / edge) * clearOf(avoid, x, y, 14 * dpr)]);
  }
  // Lines between stars that are near each other, fading in as they come together and out as they
  // part, so the figures are always quietly changing. At most three to a star.
  const far = Math.min(78, 44 + 24 * vf) * dpr;
  const strength = (0.16 + 0.62 * (still ? Math.min(1, bass) * 0.6 : lineLvl)) * Math.min(1, vf + 0.25);
  const links = [];
  const count = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const dx = at[i][0] - at[j][0], dy = at[i][1] - at[j][1];
      if (Math.abs(dx) > far || Math.abs(dy) > far) continue;
      const near = 1 - Math.hypot(dx, dy) / far;
      if (near > 0) links.push([i, j, near]);
    }
  }
  const lines = [[], [], [], []]; // by strength, so each group is one stroke
  for (const [i, j, near] of links) {
    // A star with many neighbours shares its light between them, so no line pops in or out.
    count[i]++; count[j]++;
    const a = smooth(near * 1.5) * Math.min(at[i][2], at[j][2]) * Math.min(1, 3.2 / Math.max(count[i], count[j]));
    if (a > 0.06) lines[Math.min(3, Math.floor(a * 4))].push(i, j);
  }
  const shape = at.flatMap(([x, y]) => [x, y]);
  shape.push(strength * 40);
  const draw = (ctx, sx, sy, sw, sh) => {
    ctx.lineWidth = 0.85 * dpr;
    lines.forEach((list, k) => {
      if (!list.length) return;
      ctx.globalAlpha = strength * ((k + 0.6) / 4);
      ctx.beginPath();
      for (let m = 0; m < list.length; m += 2) {
        ctx.moveTo(at[list[m]][0], at[list[m]][1]);
        ctx.lineTo(at[list[m + 1]][0], at[list[m + 1]][1]);
      }
      ctx.stroke();
    });
    pts.forEach((p, i) => {
      const [x, y, fade] = at[i];
      const lit = Math.min(1, p.glow * 0.6 + p.kick * 0.7);
      const size = (p.size + lit * 0.55) * 1.35 * dpr, h = size * 3.4;
      if (fade <= 0.01 || x + h < sx || x - h > sx + sw || y + h < sy || y - h > sy + sh) return;
      const a = (0.42 + 0.2 * p.near + 0.38 * lit) * fade * Math.min(1, vf + 0.3);
      // A soft halo in the album's colour round a small bright core, like a star.
      if (!dull && !quiet) {
        ctx.globalAlpha = a * (0.22 + 0.4 * lit);
        ctx.drawImage(sprite(cols[p.hue % cols.length], true), x - h, y - h, h * 2, h * 2);
      }
      ctx.globalAlpha = a;
      ctx.drawImage(sprite(dull ? cols[0] : '#ffffff', false), x - size, y - size, size * 2, size * 2);
    });
  };
  return { shape, draw, reach };
}

/** Aurora or Constellation: what this frame draws ({ shape, draw, reach }). */
export function skyFx(style, g) {
  return style === 'aurora' ? auroraFx(g) : constellationFx(g);
}
export function resetSkyFx() {
  small = null; auHeld = null; auMs = 0;
  auLvl = 0; spread = 0; push = 0; lineLvl = 0;
  beat.reset();
  for (const p of pts) { p.glow = 0; p.kick = 0; }
}
