// The visualizer's two night-sky styles (1.8), drawn the same way as Rings and Dust (viz-fx.js
// hands them the frame; visualizer.js and the phone page own the loop and the skip-a-frame check):
// - Aurora: a soft ribbon of light flowing round the cover in the album's colours, a few layers
//   of faint bands under a thin bright line (no live blur). Louder parts lift it further
//   out and brighten it; it ripples slowly all the time.
// - Constellation: points of light in a band round the cover. On each beat they pull together
//   and thin lines join neighbours; between beats the lines fade and the points drift apart.
// Both follow Intensity (how far out and how bright), Gradient colours (the caller's paint),
// Dull mode (plain white, no glow layers) and Song mood (a calm song moves slower and softer,
// a lively one quicker). With reduced motion nothing drifts: only the brightness follows the music.
import { calm, el } from './dom.js';
import { moodMoves } from './sky-mood.js';
import { sprite, tintCols } from './viz-fx.js';

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const pace = () => { const m = moodMoves(); return m ? 0.6 + m.live * 0.9 : 1; }; // 0.6 calm … 1.5 lively
function loudOf(levels) {
  let m = 0;
  const n = Math.min(24, levels.length);
  for (let i = 0; i < n; i++) m += levels[i];
  return n ? m / n : 0;
}

// A point `o` out from the art's edge at `t` (0..1 round it, clockwise from the top left).
function around(x0, y0, aw, ah, t, o) {
  const per = 2 * (aw + ah);
  let p = (((t % 1) + 1) % 1) * per;
  if (p < aw) return [x0 + p, y0 - o];
  if ((p -= aw) < ah) return [x0 + aw + o, y0 + p];
  if ((p -= ah) < aw) return [x0 + aw - p, y0 + ah + o];
  p -= aw;
  return [x0 - o, y0 + ah - p];
}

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
// Rays of light standing out from the cover all the way round, their lengths rippling slowly
// along the ribbon. The band they make is drawn a few times, shorter and on top of itself, so the light is
// brightest at the cover and fades towards the tips, the way a real curtain fades upward.
let auLvl = 0, auPhase = 0;
function auroraFx(g) {
  const { x0, y0, aw, ah, dpr, vf, out, dt, shown, dull, quiet } = g;
  const still = calm.matches;
  auLvl += (loudOf(shown) - auLvl) * Math.min(1, dt / 380);
  if (!still) auPhase += (dt / 1000) * 0.35 * pace();
  const band = Math.min(34, 12 + 16 * vf) * dpr;
  const lift = (still ? 0.4 : auLvl) * band * 1.3; // held still: only its brightness follows the music
  const gap = 5 * dpr;
  const cr = Math.min(aw, ah) / 2 > 0 ? Math.min(artCorner(el.art) * dpr, Math.min(aw, ah) / 2) : 0;
  const n = Math.max(60, Math.round((2 * (aw + ah)) / gap));
  const base = out;
  const rays = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const wave = 0.5 + 0.3 * Math.sin(t * Math.PI * 2 * 5 + auPhase) + 0.2 * Math.sin(t * Math.PI * 2 * 9 - auPhase * 1.4 + 1.3);
    const len = (0.2 + 0.8 * wave) * (band * 0.6 + lift);
    const [bx, by, nx, ny] = aroundRound(x0, y0, aw, ah, cr, t, base);
    rays.push([[bx, by], [bx + nx * len, by + ny * len], len]);
  }
  const shape = [];
  for (let i = 0; i < rays.length; i += 4) shape.push(rays[i][1][0], rays[i][1][1]);
  const a = Math.min(1, 0.4 + auLvl * 0.9) * Math.min(1, vf + 0.2);
  shape.push(Math.round(a * 30));
  const draw = (ctx) => {
    const passes = dull ? [] : quiet ? [[1, 0.25]] : [[1, 0.09], [0.8, 0.1], [0.6, 0.11], [0.4, 0.12], [0.2, 0.13]];
    for (const [k, o] of passes) {
      ctx.globalAlpha = a * o;
      // One band, from the cover's edge out to `k` of each ray's length: filled whole, so the
      // rays don't come apart where they fan out round the corners.
      ctx.beginPath();
      rays.forEach(([[bx, by], [tx, ty]], i) => ctx[i ? 'lineTo' : 'moveTo'](bx + (tx - bx) * k, by + (ty - by) * k));
      ctx.closePath();
      rays.forEach(([[bx, by]], i) => ctx[i ? 'lineTo' : 'moveTo'](bx, by));
      ctx.closePath();
      ctx.fill('evenodd');
    }
    // The bright lower edge along the cover.
    ctx.globalAlpha = a * (dull ? 0.7 : 0.45);
    ctx.lineWidth = 1.4 * dpr;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    rays.forEach(([[bx, by]], i) => (i ? ctx.lineTo(bx, by) : ctx.moveTo(bx, by)));
    ctx.closePath();
    ctx.stroke();
  };
  return { shape, draw, reach: base + band * 0.6 + band * 1.3 + 8 * dpr };
}

// ---------- Constellation ----------
let pts = [], pairs = [], beatAt = -1e9, kickAvg = 0, kickLast = 0, joinLvl = 0;
function seed(n) {
  pts = Array.from({ length: n }, (_, i) => {
    const a = Math.random() * Math.PI * 2;
    return { t: (i + Math.random() * 0.8) / n, d: Math.random(), dx: Math.cos(a), dy: Math.sin(a), size: 0.8 + Math.pow(Math.random(), 2) * 1.2, hue: i % 4, spread: 0 };
  });
  // Each point joins its two nearest neighbours round the cover (by place, not by screen distance,
  // so the figure is the same whatever the window's size).
  pairs = [];
  for (let i = 0; i < n; i++) {
    // Distance in a band about 1/25 as deep as it is long; now and then a third, longer link.
    const near = pts.map((q, j) => [j, Math.hypot(Math.min(Math.abs(q.t - pts[i].t), 1 - Math.abs(q.t - pts[i].t)), (q.d - pts[i].d) / 25)])
      .filter(([j]) => j !== i).sort((a, b) => a[1] - b[1]).slice(0, Math.random() < 0.35 ? 3 : 2);
    for (const [j] of near) if (!pairs.some(([a, b]) => (a === j && b === i))) pairs.push([i, j]);
  }
}
function constellationFx(g) {
  const { x0, y0, aw, ah, W, H, dpr, vf, out, now, dt, shown, raw, dull, quiet } = g;
  const cols = dull ? g.cols : tintCols(g.cols);
  const still = calm.matches;
  const n = quiet ? 18 : 30;
  if (pts.length !== n) seed(n);
  const sp = pace();
  // A beat: the deep bass jumps well above its recent average.
  const kick = raw.length > 2 ? (raw[0] + raw[1] + raw[2]) / 3 : 0;
  const jump = kick - kickLast;
  kickLast = kick;
  kickAvg += (kick - kickAvg) * Math.min(1, dt / 500);
  if (!still && kick > 0.28 && kick > kickAvg * 1.12 + 0.04 && jump > 0.07 && now - beatAt > 280) beatAt = now;
  // How joined up it is: 1 on the beat, easing back to 0 (quicker for a lively song).
  const since = now - beatAt;
  const join = still ? Math.min(1, loudOf(shown) * 1.4) : Math.max(0, 1 - since / (1100 / sp));
  joinLvl += (join - joinLvl) * Math.min(1, dt / (still ? 400 : 60));
  const band = Math.min(56, 24 + 24 * vf) * dpr;
  const drift = 22 * dpr * vf;
  const reach = out + band + drift + 8 * dpr;
  const at = [];
  for (const p of pts) {
    // Pulled home on the beat, drifting out along its own direction as the beat fades.
    if (!still) p.spread += ((1 - joinLvl) - p.spread) * Math.min(1, (dt / 1000) * (joinLvl > 0.6 ? 9 : 0.9 * sp));
    const [hx, hy] = around(x0, y0, aw, ah, p.t, out + 4 * dpr + p.d * band);
    const x = hx + p.dx * p.spread * drift, y = hy + p.dy * p.spread * drift;
    const edge = smooth(Math.min(x, y, W - x, H - y) / (18 * dpr));
    at.push([x, y, edge]);
  }
  const lineA = Math.round(joinLvl * 0.55 * Math.min(1, vf + 0.25) * 30) / 30;
  const shape = at.flatMap(([x, y]) => [x, y]);
  shape.push(lineA * 40);
  const draw = (ctx) => {
    if (lineA > 0.02) {
      ctx.globalAlpha = lineA;
      ctx.lineWidth = 0.9 * dpr;
      ctx.beginPath();
      for (const [i, j] of pairs) {
        ctx.moveTo(at[i][0], at[i][1]);
        ctx.lineTo(at[j][0], at[j][1]);
      }
      ctx.stroke();
    }
    pts.forEach((p, i) => {
      const [x, y, edge] = at[i];
      const size = (p.size + joinLvl * 0.4) * 1.6 * dpr;
      const a = (0.6 + 0.4 * joinLvl) * edge * Math.min(1, vf + 0.3);
      // A soft halo in the album's colour round a small bright core, like a star.
      if (!dull && !quiet) {
        const h = size * 3.2;
        ctx.globalAlpha = a * 0.45;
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
  auLvl = 0; beatAt = -1e9; kickAvg = 0; kickLast = 0; joinLvl = 0;
  for (const p of pts) p.spread = 0;
}
