// The visualizer around the cover on the phone: Bars, Wave, Rings, Dust, Aurora or Constellation, whichever the PC
// uses, drawn from the levels the PC streams (about 30 a second; the phone listens to nothing).
// Rings, Dust, Aurora and Constellation are the desktop's own (viz-fx.js, viz-sky.js); Bars and Wave are drawn here, in one canvas
// around the cover. Frames go at the PC's frame rate for phones, a frame that would move nothing
// by half a pixel is skipped, and nothing is drawn while the page is hidden, the effects are off
// or the music stops.
import { nudge } from '../sky-clock.js';
import { FX_STYLES, resetFx, vizFx } from '../viz-fx.js';
import { clearFx } from '../viz-paint.js';
import { dull, fps, on, ph, phoneFx } from './state.js';
import { wantViz } from './link.js';

const LEVELS = { subtle: 0.6, normal: 1, bold: 1.5 };
const TUNED_MS = 1000 / 171; // the desktop's easing was tuned per frame at 171 Hz; scaled by real time
const ease = (k, dt) => 1 - Math.pow(1 - k, dt / TUNED_MS);
const target = new Float32Array(40);
const shown = new Float32Array(40);
const waveShown = new Float32Array(40);
const hosts = new Set();
let timer = 0, last = 0, lastFrameAt = 0;
let drawn = new Map(); // canvas → shape last drawn
const light = document.querySelector('.album-light');
let beat = 0, beatSet = -1;

const wanted = () => phoneFx() && !document.hidden && !ph.gaming && ph.look?.viz?.on !== false;

function bandAt(list, at) {
  const n = list.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(at))), j = Math.min(n - 1, i + 1);
  const f = Math.min(1, Math.max(0, at - i));
  return list[i] * (1 - f) + list[j] * f;
}

let pal = { at: 0, list: ['#fff'] };
function colours() {
  const now = performance.now();
  if (now - pal.at > 500) {
    const cs = getComputedStyle(document.getElementById('app'));
    pal = { at: now, list: ['--accent', '--c1', '--c3', '--c2'].map((k) => cs.getPropertyValue(k).trim()).filter(Boolean) };
  }
  return pal.list;
}

function paint(ctx, cx, cy) {
  const cols = colours();
  if (dull()) return '#e8e8ee';
  if (ph.look?.viz?.grad === false || cols.length < 2) return cols[0] || '#fff';
  const g = ctx.createConicGradient((performance.now() / 1000) * 0.45, cx, cy);
  cols.forEach((c, i) => g.addColorStop(i / cols.length, c));
  g.addColorStop(1, cols[0]);
  return g;
}

function bars(g, level) {
  const { x0, y0, aw, ah, dpr, maxLen, out } = g;
  const bw = 3 * dpr, gap = 3.5 * dpr;
  const list = [];
  const edge = (len, place) => {
    const count = Math.max(4, Math.floor((len - 24 * dpr) / (bw + gap)));
    const first = (len - (count * (bw + gap) - gap)) / 2;
    for (let k = 0; k < count; k++) {
      const pos = (k + 0.5) / count;
      const v = level(pos);
      const e = Math.min(1, Math.min(pos, 1 - pos) / 0.16);
      if (v > 0) place(first + k * (bw + gap), v * maxLen + 2 * dpr, 0.55 + 0.45 * e * e * (3 - 2 * e));
    }
  };
  edge(aw, (p, l, f) => list.push([x0 + p, y0 + ah + out, bw, l, f]));
  edge(aw, (p, l, f) => list.push([x0 + p, y0 - out - l, bw, l, f]));
  edge(ah, (p, l, f) => list.push([x0 - out - l, y0 + p, l, bw, f]));
  edge(ah, (p, l, f) => list.push([x0 + aw + out, y0 + p, l, bw, f]));
  const draw = (ctx) => {
    const solid = 0.8 * Math.min(1, g.vf + 0.25);
    for (const [x, y, w, h, f] of list) {
      // A wider faint bar under each one reads as a glow without a live blur.
      if (!g.dull) { ctx.globalAlpha = solid * f * 0.22; ctx.beginPath(); ctx.roundRect(x - 2.5 * dpr, y - 2.5 * dpr, w + 5 * dpr, h + 5 * dpr, 4 * dpr); ctx.fill(); }
      ctx.globalAlpha = solid * f;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, bw / 2); ctx.fill();
    }
  };
  return { shape: list.flat(), draw };
}

function wave(g) {
  const { x0, y0, aw, ah, dpr, maxLen, out } = g;
  const n = waveShown.length;
  const lvl = (pos) => {
    let sum = 0, ws = 0;
    for (let j = -4; j <= 4; j++) {
      const w = Math.exp(-(j * j) / 8);
      const v = bandAt(waveShown, 2 + Math.abs(pos + j * 0.03 - 0.5) * 2 * (n - 8));
      sum += Math.pow(Math.max(0, (v - 0.08) / 0.92), 1.2) * w; ws += w;
    }
    return sum / ws;
  };
  const pts = [];
  const step = 14 * dpr;
  const edge = (len, at) => { const c = Math.max(6, Math.round(len / step)); for (let k = 1; k < c; k++) at((k / c) * len, out + lvl(k / c) * maxLen * 1.35); };
  const d = out * 0.75;
  pts.push([x0 - d, y0 - d]); edge(aw, (p, o) => pts.push([x0 + p, y0 - o]));
  pts.push([x0 + aw + d, y0 - d]); edge(ah, (p, o) => pts.push([x0 + aw + o, y0 + p]));
  pts.push([x0 + aw + d, y0 + ah + d]); edge(aw, (p, o) => pts.push([x0 + aw - p, y0 + ah + o]));
  pts.push([x0 - d, y0 + ah + d]); edge(ah, (p, o) => pts.push([x0 - o, y0 + ah - p]));
  const draw = (ctx) => {
    const path = new Path2D();
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let m = mid(pts[pts.length - 1], pts[0]);
    path.moveTo(m[0], m[1]);
    for (let i = 0; i < pts.length; i++) { const p = pts[i]; m = mid(p, pts[(i + 1) % pts.length]); path.quadraticCurveTo(p[0], p[1], m[0], m[1]); }
    path.closePath();
    ctx.globalAlpha = 0.16 * Math.min(1, g.vf + 0.2);
    ctx.fill(path);
    ctx.lineJoin = 'round';
    if (!g.dull) { ctx.globalAlpha = 0.2; ctx.lineWidth = 8 * dpr; ctx.stroke(path); }
    ctx.globalAlpha = 0.75 * Math.min(1, g.vf + 0.25);
    ctx.lineWidth = 2.6 * dpr;
    ctx.stroke(path);
  };
  return { shape: pts.flat(), draw };
}

function frame() {
  timer = 0;
  const now = performance.now();
  const dt = Math.min(250, now - (last || now - 33));
  last = now;
  const kUp = ease(0.22, dt), kDown = ease(0.12, dt), wUp = ease(0.13, dt), wDown = ease(0.03, dt);
  // No levels for a while (paused, or the feed stopped): let everything fall.
  if (now - lastFrameAt > 400) target.fill(0);
  let alive = false;
  for (let i = 0; i < target.length; i++) {
    const t = target[i], v = shown[i];
    shown[i] = t > v ? v + (t - v) * kUp : v + (t - v) * kDown;
    const wd = shown[i] - waveShown[i];
    waveShown[i] += wd * (wd > 0 ? wUp : wDown);
    if (shown[i] > 0.004 || waveShown[i] > 0.004) alive = true;
  }
  beatStep();
  const on = wanted();
  for (const h of hosts) draw(h, on && alive, now, dt);
  if (alive && on) schedule();
  else { resetFx(); clearFx(); }
}

function beatStep() {
  let b = 0;
  if (ph.look?.fx?.beatAura !== false && !dull() && wanted()) b = (shown[0] + shown[1] + shown[2] + shown[3] + shown[4] + shown[5]) / 6;
  beat += (b - beat) * (b > beat ? 0.5 : 0.15);
  const q = Math.round(Math.min(1, beat * 1.4) * 20) / 20;
  if (q !== beatSet) { beatSet = q; light?.style.setProperty('--beat', q); }
}

function draw(h, show, now, dt) {
  const c = h.canvas;
  const ctx = c.getContext('2d');
  const art = h.art.getBoundingClientRect();
  const box = c.getBoundingClientRect();
  if (!show || !art.width || !box.width) {
    if (drawn.get(c)) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height); drawn.set(c, null); }
    return;
  }
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; drawn.set(c, null); }
  const vf = LEVELS[ph.look?.viz?.int] ?? 1;
  const style = ['bars', 'wave', ...FX_STYLES].includes(ph.look?.viz?.style) ? ph.look.viz.style : 'bars';
  const n = shown.length;
  const g = {
    x0: (art.left - box.left) * dpr, y0: (art.top - box.top) * dpr, aw: art.width * dpr, ah: art.height * dpr,
    W, H, dpr, vf, out: 6 * dpr, now, dt, shown, raw: target, dull: dull(), quiet: false,
    maxLen: Math.min(20, Math.max(10, art.width * 0.05)) * dpr * vf,
  };
  const level = (pos) => { const v = bandAt(shown, 2 + Math.abs(pos - 0.5) * 2 * (n - 8)); return v < 0.16 ? 0 : Math.pow((v - 0.16) / 0.84, 1.4); };
  let r;
  if (FX_STYLES.includes(style)) {
    const cols = dull() ? ['#e8e8ee'] : ph.look?.viz?.grad === false ? [colours()[0] || '#fff'] : colours();
    // Clear of the song's name, as on the PC. Full-screen views keep it elsewhere.
    const m = c.closest('.mu')?.querySelector('.mu-meta')?.getBoundingClientRect();
    const avoid = m?.width ? [(m.left - box.left) * dpr, (m.top - box.top) * dpr, (m.right - box.left) * dpr, (m.bottom - box.top) * dpr] : null;
    r = vizFx(style, { ...g, cols, avoid });
  } else r = style === 'wave' ? wave(g) : bars(g, level);
  // Skip a frame nobody could see: nothing moved by more than half a pixel.
  const prev = drawn.get(c);
  const key = `${W}x${H}|${style}|${colours().join()}|${dull()}`;
  if (prev && prev.key === key && prev.shape.length === r.shape.length && (style !== 'bars' && style !== 'wave' && style !== 'rings' || ph.look?.viz?.grad === false || dull())) {
    let d = 0;
    for (let i = 0; i < r.shape.length; i++) d = Math.max(d, Math.abs(prev.shape[i] - r.shape[i]));
    if (d < 0.5 * dpr) return;
  }
  drawn.set(c, { key, shape: r.shape });
  nudge();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const p = paint(ctx, g.x0 + g.aw / 2, g.y0 + g.ah / 2);
  ctx.fillStyle = p;
  ctx.strokeStyle = p;
  r.draw(ctx, 0, 0, W, H);
  ctx.globalAlpha = 1;
}

function schedule() {
  if (timer || document.hidden) return;
  timer = setTimeout(frame, Math.max(0, 1000 / fps() - (performance.now() - last)));
}

/** Draws around `art` in `canvas` while both are on screen. Returns a function that stops it. */
export function vizOn(canvas, art) {
  const h = { canvas, art };
  hosts.add(h);
  feed();
  return () => { hosts.delete(h); drawn.delete(canvas); canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height); feed(); };
}
// The PC streams levels only while a visualizer here could show them.
function feed() {
  wantViz(hosts.size > 0 && wanted());
  schedule();
}

on('viz', (bands) => {
  lastFrameAt = performance.now();
  for (let i = 0; i < target.length; i++) target[i] = (bands[i] ?? 0) / 255;
  if (hosts.size && wanted()) schedule();
});
on('look', () => { drawn = new Map(); feed(); });
on('gaming', feed);
on('link', feed);
document.addEventListener('visibilitychange', feed);
