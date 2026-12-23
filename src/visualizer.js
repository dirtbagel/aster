// The visualizer around the album art and the glow that pulses with the music.
import { invoke } from '@tauri-apps/api/core';
import { extra, registerExtra } from './extras.js';
import { isGaming } from './launcher.js';
import './songinfo.js'; // runs before this module (load order: see main.js)
import { VIZ_LEVELS, breathOn, dull, mode, seen, setVizIntensityState, setVizOnState, snap, vizGradient, vizIntensity, vizOn, vizStyle } from './state.js';
import { calm, el } from './dom.js';
import { isCore } from './style.js';
import { retroVizFrame, retroVizRest, retroVizShow } from './retro-viz.js';
import { FX_STYLES, resetFx, vizFx } from './viz-fx.js';
import { clearFx } from './viz-paint.js';
import { moodListen } from './song-mood.js';
import { nudge } from './sky-clock.js';

// ---------- Visualizer ----------
// Bars of light (or a wave, rings, dust, an aurora or a constellation: see viz-fx.js and viz-sky.js) around the album art that move
// with whatever your speakers play. The app listens only while music plays and the window is visible.
// Four thin canvases around the art rather than one big one: the window only
// redraws what changed, so a ring of strips costs far less than the whole area.
const vizParts = [...el.viz.querySelectorAll('canvas')].map((c) => ({ c, ctx: c.getContext('2d'), x: -1, y: -1, drawn: false }));
const vizCtx = vizParts[0].ctx;
const nameRange = document.createRange(); // measures the song's name as written, not its whole line
let vizTarget = new Float32Array(40);
const vizShown = new Float32Array(40);
const waveShown = new Float32Array(40); // slower copy for the calm wave
let vizRaf = 0;
// Draw 30 times a second (as often as levels arrive), not at the screen's rate: on a 171 Hz
// screen every extra frame redrew the glow and the glass around it for nothing.
const VIZ_FRAME_MS = 1000 / 30;
// The easing below was tuned per frame on a ~171 Hz screen; scale it by real time.
const VIZ_TUNED_MS = 1000 / 171;
let vizLast = 0;
const ease = (k, dt) => 1 - Math.pow(1 - k, dt / VIZ_TUNED_MS);
// With Windows' animation effects off, Bars and Wave follow how loud the music is, swelling over
// half a second or more instead of jumping on each beat, with no trail and no turning colours.
// (The other styles have calm versions of their own: viz-fx.js, viz-sky.js.)
const CALM_UP = 0.012, CALM_DOWN = 0.006;
function vizNext() {
  if (vizRaf) return;
  // Half as often while a game runs, so the game keeps the graphics card.
  const wait = Math.max(0, (isGaming() ? 2 * VIZ_FRAME_MS : VIZ_FRAME_MS) - (performance.now() - vizLast));
  // A plain timer, not an animation frame: a tick that ends up drawing nothing then costs the
  // compositor nothing either. Canvas changes still show on the next screen refresh.
  vizRaf = setTimeout(vizDraw, wait);
}
let vizRunning = false;
let vizDrawn = null; // what the strips show now
// Motion trail: the last two frames drawn, newest first, shown faintly under the current one
// (without glow), so a fast move reads as a sweep rather than a jump at 30 frames a second.
const vizTrail = [];
const TRAIL_ALPHA = [0.35, 0.15];
const shapeDiff = (a, b) => {
  if (a.length !== b.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
};

export function setVizIntensity(k) {
  setVizIntensityState(k);
  localStorage.setItem('vizInt', k);
  vizUpdate();
}
export function setVizOn(on) {
  setVizOnState(on);
  localStorage.setItem('viz', on ? '1' : '0');
  vizUpdate();
}
// The desk clock covers the player, so nothing under it is drawn or listened for.
const covered = () => el.app.classList.contains('idle-on');
window.addEventListener('aster:idle', () => vizUpdate());
export function vizUpdate() {
  const want = vizOn && Boolean(snap?.playing) && !document.hidden && seen && mode === 1 && !covered();
  if (want !== vizRunning) {
    vizRunning = want;
    invoke('viz_enable', { on: want }).catch(console.error);
    if (!want) { vizTarget.fill(0); retroVizRest(); }
  }
  retroVizShow(!isCore() && vizOn);
  el.app.classList.toggle('viz-on', vizOn);
  el.app.dataset.vizInt = vizIntensity;
  // Breathing light: only while music plays and Aster can be seen, and never
  // while a game is running, so it costs nothing then.
  const breathe = breathOn && !dull && Boolean(snap?.playing) && !document.hidden && seen && !isGaming() && !covered() && isCore();
  if (el.app.classList.contains('breathing') !== breathe) el.app.classList.toggle('breathing', breathe);
  if (isCore()) vizNext();
}
window.addEventListener('aster:style', () => vizUpdate());
// Levels come about 30 times a second while there is sound, and one last frame of zeros when it
// stops. If they just end (listening failed), the bars settle instead of standing still.
const VIZ_LOST_MS = 1000;
let vizLost = 0;
export function vizFrame(levels) {
  if (!vizRunning) return;
  clearTimeout(vizLost);
  if (levels.some((v) => v > 0)) vizLost = setTimeout(() => vizFrame(new Array(levels.length).fill(0)), VIZ_LOST_MS);
  if (!isCore()) { retroVizFrame(levels.map((v) => v / 255), isGaming()); return; } // Retromorphism has a visualizer of its own
  moodListen(levels); // Song mood's guess for songs Spotify can't describe (song-mood.js)
  if (levels.length !== vizTarget.length) vizTarget = new Float32Array(levels.length);
  for (let i = 0; i < levels.length; i++) vizTarget[i] = levels[i] / 255;
  vizNext();
}

// Colours sampled from the album art, re-read a couple of times a second
// (they fade between songs).
let vizColors = { at: 0, list: ['#fff'] };
function vizPalette() {
  const now = performance.now();
  if (now - vizColors.at > 400) {
    const cs = getComputedStyle(el.app);
    const get = (k) => cs.getPropertyValue(k).trim();
    vizColors = { at: now, list: [get('--accent'), get('--c1'), get('--c3'), get('--c2')].filter(Boolean) };
  }
  return vizColors.list;
}

// Paint: one colour, or the art's colours swept slowly around it.
const vizAngle = () => (calm.matches ? 0 : (performance.now() / 1000) * 0.45); // about one turn every 14 s
function vizPaint(cx, cy, angle = vizAngle()) {
  const cols = vizPalette();
  if (!vizGradient || cols.length < 2) return cols[0] || '#fff';
  const g = vizCtx.createConicGradient(angle, cx, cy);
  cols.forEach((c, i) => g.addColorStop(i / cols.length, c));
  g.addColorStop(1, cols[0]);
  return g;
}

// A level between two bands, blended by how far between them `at` falls, so neighbouring bars
// and points ease into each other instead of stepping in pairs and threes.
function bandAt(list, at) {
  const n = list.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(at))), j = Math.min(n - 1, i + 1);
  const f = Math.min(1, Math.max(0, at - i));
  return list[i] * (1 - f) + list[j] * f;
}

// A smooth level for a point along an edge (0..1): bass in the middle, and
// each point blends its neighbours (a bell curve) so the line rolls.
function waveLevel(pos) {
  const n = waveShown.length;
  const raw = (p) => {
    const v = bandAt(waveShown, 2 + Math.abs(p - 0.5) * 2 * (n - 8));
    return Math.pow(Math.max(0, (v - 0.08) / 0.92), 1.2);
  };
  let sum = 0, wsum = 0;
  for (let j = -4; j <= 4; j++) {
    const w = Math.exp(-(j * j) / 8);
    sum += raw(pos + j * 0.03) * w;
    wsum += w;
  }
  return sum / wsum;
}

// A bar's glow is the same soft shape for a given length, so it is blurred once and reused:
// blurring ~300 bars every frame was most of the visualizer's cost. Each copy keeps the
// bar's sub-pixel offset, so it lands on the same pixels the live blur did.
const barGlows = { key: '', map: new Map() };
function barGlow(w, h, fx, fy, r, blur, color) {
  const key = `${blur}|${r}|${color}`;
  if (barGlows.key !== key || barGlows.map.size > 800) {
    for (const g of barGlows.map.values()) g.close();
    barGlows.map.clear();
    barGlows.key = key;
  }
  const id = `${w}|${h}|${fx}|${fy}`;
  let g = barGlows.map.get(id);
  if (!g) {
    const pad = Math.ceil(1.5 * blur) + 2;
    const c = new OffscreenCanvas(Math.ceil(w) + 2 * pad + 1, Math.ceil(h) + 2 * pad + 1);
    const x = c.getContext('2d');
    const off = c.width + 50; // the bar itself sits off to the side; only its glow lands here
    x.shadowColor = color;
    x.shadowBlur = blur;
    x.shadowOffsetX = off;
    x.fillStyle = '#000';
    x.beginPath(); x.roundRect(pad + fx - off, pad + fy, w, h, r); x.fill();
    g = c.transferToImageBitmap();
    g.pad = pad;
    barGlows.map.set(id, g);
  }
  return g;
}

// ---- Glow that pulses with the music (Extras): the bass end of the visualizer's levels
// gently swells the aura's bright core. Only a CSS variable changes, a few steps per beat.
registerExtra({ key: 'beatAura', label: 'Glow pulses with the music', def: true,
  hint: 'The glow behind the player swells with the beat while the Music page is open' });
registerExtra({ key: 'smoothChange', label: 'Smooth song changes', def: true,
  hint: 'The cover cross-fades and the colours ease into the next song' });
const lightEl = document.querySelector('.album-light');
let beatLvl = 0, beatSet = -1;
function beatStep(n, dt) {
  let b = 0;
  if (extra('beatAura') && !dull && !isGaming() && !calm.matches) {
    const m = Math.min(6, n);
    for (let i = 0; i < m; i++) b += vizShown[i];
    b = m ? b / m : 0;
  }
  beatLvl += (b - beatLvl) * (b > beatLvl ? ease(0.5, dt) : ease(0.1, dt));
  const q = Math.round(Math.min(1, beatLvl * 1.4) * 30) / 30;
  if (q !== beatSet) { beatSet = q; lightEl?.style.setProperty('--beat', q); }
}

function vizDraw() {
  vizRaf = 0;
  const now = performance.now();
  const dt = Math.min(250, now - (vizLast || now - VIZ_FRAME_MS));
  vizLast = now;
  // A rise covers ~3/4 of the way each frame at 30 fps (it used to land in one frame, which
  // read as a jump), so it reaches a new level over two or three frames; the fall is unchanged.
  const still = calm.matches;
  const kUp = ease(still ? CALM_UP : 0.22, dt), kDown = ease(still ? CALM_DOWN : 0.12, dt), wUp = ease(0.13, dt), wDown = ease(0.03, dt);
  const n = vizTarget.length;
  let alive = false;
  for (let i = 0; i < n; i++) {
    // Rise fast, fall slowly, so it breathes instead of flickering.
    const t = vizTarget[i], v = vizShown[i] ?? 0;
    vizShown[i] = t > v ? v + (t - v) * kUp : v + (t - v) * kDown;
    // The wave rises with the music and lets each swell linger as it fades.
    const wd = vizShown[i] - waveShown[i];
    waveShown[i] += wd * (wd > 0 ? wUp : wDown);
    if (waveShown[i] > 0.004) alive = true;
    if (vizShown[i] > 0.004) alive = true;
  }
  beatStep(n, dt);
  const dpr = window.devicePixelRatio || 1;
  const a = el.art.getBoundingClientRect();
  if (!alive || !vizOn || !a.width) {
    // Clear once, then leave the strips alone: an unchanged canvas costs nothing.
    for (const p of vizParts) {
      if (!p.drawn) continue;
      p.ctx.setTransform(1, 0, 0, 1, 0, 0);
      p.ctx.clearRect(0, 0, p.c.width, p.c.height);
      p.drawn = false;
    }
    vizDrawn = null;
    vizTrail.length = 0;
    if (!alive && barGlows.map.size) { for (const g of barGlows.map.values()) g.close(); barGlows.map.clear(); }
    if (!alive) { resetFx(); clearFx(); }
    if (alive) vizNext(); // new levels schedule the next frame themselves
    return;
  }
  const box = el.viz.getBoundingClientRect();
  const W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
  const x0 = (a.left - box.left) * dpr, y0 = (a.top - box.top) * dpr;
  const aw = a.width * dpr, ah = a.height * dpr;
  const vf = VIZ_LEVELS[vizIntensity];
  const maxLen = Math.min(20, Math.max(10, a.width * 0.05)) * dpr * vf;
  const out = 6 * dpr; // start just outside the art's edge
  const wave = vizStyle === 'wave';
  const fx = FX_STYLES.includes(vizStyle);
  const blur = (wave ? 24 : 14) * dpr;
  // Bass in the middle of each edge, treble toward the corners.
  const level = (pos) => {
    const v = bandAt(vizShown, 2 + Math.abs(pos - 0.5) * 2 * (n - 8));
    return v < 0.16 ? 0 : Math.pow((v - 0.16) / 0.84, 1.4);
  };

  // shape: every coordinate drawn, to tell whether this frame differs from the last; item: the
  // points or bars themselves, kept for the trail.
  let draw, shape, item, fxReach = 0;
  if (fx) {
    // Rings, Dust, Aurora or Constellation (viz-fx.js, viz-sky.js). Dull mode draws them in plain white, without the soft halo.
    // The song's name, where it sits near the art: the softer styles fade out before reaching it.
    const m = el.meta.getBoundingClientRect();
    nameRange.selectNodeContents(el.title);
    const words = [nameRange, el.artist, el.album].map((n) => n.getBoundingClientRect()).filter((r) => r.width);
    const avoid = m.height && words.length ? [(Math.min(...words.map((r) => r.left)) - box.left) * dpr, (m.top - box.top) * dpr, (Math.min(m.right, Math.max(...words.map((r) => r.right))) - box.left) * dpr, (m.bottom - box.top) * dpr] : null;
    const cols = dull ? ['#e8e8ee'] : vizGradient ? vizPalette() : [vizPalette()[0] || '#fff'];
    ({ shape, draw, reach: fxReach } = vizFx(vizStyle, { x0, y0, aw, ah, W, H, dpr, vf, out, now, dt, shown: vizShown, raw: vizTarget, dull, quiet: isGaming(), cols, avoid }));
  } else if (wave) {
    // One smooth line around the art that swells with the music.
    const pts = [];
    const step = 14 * dpr;
    const edge = (len, at) => {
      const count = Math.max(6, Math.round(len / step));
      for (let k = 1; k < count; k++) {
        const pos = k / count;
        // Average with neighbours so the line rolls rather than spikes.
        at(pos * len, out + waveLevel(pos) * maxLen * 1.35);
      }
    };
    const d = out * 0.75; // corners sit just off the art's rounded corners
    pts.push([x0 - d, y0 - d]);
    edge(aw, (p, o) => pts.push([x0 + p, y0 - o]));               // top, left → right
    pts.push([x0 + aw + d, y0 - d]);
    edge(ah, (p, o) => pts.push([x0 + aw + o, y0 + p]));          // right, top → bottom
    pts.push([x0 + aw + d, y0 + ah + d]);
    edge(aw, (p, o) => pts.push([x0 + aw - p, y0 + ah + o]));     // bottom, right → left
    pts.push([x0 - d, y0 + ah + d]);
    edge(ah, (p, o) => pts.push([x0 - o, y0 + ah - p]));          // left, bottom → top
    shape = pts.flat();
    // Closed curve through the midpoints, so it has no sharp joints.
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const curve = (pts) => {
      const path = new Path2D();
      let m = mid(pts[pts.length - 1], pts[0]);
      path.moveTo(m[0], m[1]);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        m = mid(p, q);
        path.quadraticCurveTo(p[0], p[1], m[0], m[1]);
      }
      path.closePath();
      return path;
    };
    const path = curve(pts);
    item = pts;
    let ghostPaths = null; // built once, shared by the four strips
    draw = (ctx, sx, sy, sw, sh, glow, ghosts) => {
      ghostPaths ??= ghosts.map(curve);
      ctx.globalAlpha = 0.16 * Math.min(1, vf + 0.2);
      ctx.fill(path); // soft glow between the art and the line
      const line = 0.75 * Math.min(1, vf + 0.25);
      ctx.lineWidth = 2.6 * dpr;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // The trail: where the line just was, faint and without glow, under the line itself.
      const blur = ctx.shadowBlur;
      ctx.shadowBlur = 0;
      ghostPaths.forEach((g, k) => { ctx.globalAlpha = line * TRAIL_ALPHA[k]; ctx.stroke(g); });
      ctx.shadowBlur = blur;
      ctx.globalAlpha = line;
      ctx.stroke(path);
    };
  } else {
    const bw = 3 * dpr, gap = 3.5 * dpr;
    const bars = [];
    const edge = (len, place) => {
      const count = Math.max(4, Math.floor((len - 24 * dpr) / (bw + gap)));
      const first = (len - (count * (bw + gap) - gap)) / 2;
      for (let k = 0; k < count; k++) {
        const pos = (k + 0.5) / count;
        const v = level(pos);
        // Bars toward the corners are a little fainter, so each edge tapers off rather than
        // stopping at a hard last bar.
        const e = Math.min(1, Math.min(pos, 1 - pos) / 0.16);
        if (v > 0) place(first + k * (bw + gap), v * maxLen + 2 * dpr, 0.55 + 0.45 * e * e * (3 - 2 * e));
      }
    };
    // The fifth value says which end is pinned to the art (0 top, 1 bottom, 2 right, 3 left),
    // the sixth how strongly the bar is drawn.
    edge(aw, (p, l, f) => bars.push([x0 + p, y0 + ah + out, bw, l, 0, f]));       // bottom
    edge(aw, (p, l, f) => bars.push([x0 + p, y0 - out - l, bw, l, 1, f]));        // top
    edge(ah, (p, l, f) => bars.push([x0 - out - l, y0 + p, l, bw, 2, f]));        // left
    edge(ah, (p, l, f) => bars.push([x0 + aw + out, y0 + p, l, bw, 3, f]));       // right
    shape = bars.flat();
    item = bars;
    const pad = 1.5 * blur; // how far a bar's glow reaches
    const q = (v) => Math.round(v * 16) / 16;
    draw = (ctx, sx, sy, sw, sh, glow, ghosts) => {
      const solid = 0.8 * Math.min(1, vf + 0.25);
      // The trail: each bar's length a frame or two ago, faint and without glow. A falling bar
      // leaves a fading tip; a rising one hides its trail under itself.
      ghosts.forEach((g, k) => {
        ctx.globalAlpha = solid * TRAIL_ALPHA[k];
        ctx.beginPath();
        for (const [x, y, w, hh] of g) {
          if (x + w < sx || x > sx + sw || y + hh < sy || y > sy + sh) continue;
          ctx.roundRect(x, y, w, hh, bw / 2);
        }
        ctx.fill();
      });
      for (const [x, y, w, hh, pin, f] of bars) {
        // Only the bars whose glow lands on this strip.
        if (x + w + pad < sx || x - pad > sx + sw || y + hh + pad < sy || y - pad > sy + sh) continue;
        // The glow, from the cache: its length rounded to a whole pixel from the art's side.
        const across = pin < 2;
        const gw = across ? w : Math.max(1, Math.round(w)), gh = across ? Math.max(1, Math.round(hh)) : hh;
        const gx = pin === 2 ? x + w - gw : x, gy = pin === 1 ? y + hh - gh : y;
        const ix = Math.floor(gx), iy = Math.floor(gy);
        const g = barGlow(gw, gh, q(gx - ix), q(gy - iy), bw / 2, blur, glow);
        ctx.globalAlpha = solid * f;
        ctx.drawImage(g, ix - g.pad, iy - g.pad);
        ctx.beginPath(); ctx.roundRect(x, y, w, hh, bw / 2); ctx.fill();
      }
    };
  }

  // Where anything can land: the longest bar or swell, its line, and its glow (3 sigma).
  const reach = fx ? fxReach : out + maxLen * (wave ? 1.35 : 1) + 5 * dpr + 1.5 * blur;
  const inner = 24 * dpr; // under the art's rounded corners, where the glow shows too
  const L = Math.max(0, Math.floor(x0 - reach)), T = Math.max(0, Math.floor(y0 - reach));
  const R = Math.min(W, Math.ceil(x0 + aw + reach)), B = Math.min(H, Math.ceil(y0 + ah + reach));
  const ix0 = Math.ceil(x0 + inner), iy0 = Math.ceil(y0 + inner);
  const ix1 = Math.max(ix0, Math.floor(x0 + aw - inner)), iy1 = Math.max(iy0, Math.floor(y0 + ah - inner));
  const rects = [[L, T, R - L, iy0 - T], [L, iy1, R - L, B - iy1], [L, iy0, ix0 - L, iy1 - iy0], [ix1, iy0, R - ix1, iy1 - iy0]];
  // Skip a frame nobody could see: every point within 0.4 px of where it is now, the same
  // colours, and the colour sweep moved less than ~2°. Each frame shown has a fixed cost in the
  // compositor, so holding still through sustained notes and slow fades saves real work.
  const angle = vizAngle();
  const look = `${W},${H},${x0},${y0},${aw},${ah},${vizStyle},${vizIntensity},${vizGradient},${dull},${vizPalette().join()}`;
  const last = vizDrawn;
  if (!last || last.look !== look) vizTrail.length = 0; // a new layout or look: no trail across it
  // The trail must have caught up too, or a held note would keep a stale smear on screen.
  if (last && last.look === look && vizParts.every((p) => p.drawn)
      && (!vizGradient || Math.abs(angle - last.angle) < 0.035)
      && shapeDiff(last.shape, shape) < 0.4 * dpr
      // A ghost this close sits under the line (or the bar's tip), so it needs no frame of its own.
      && vizTrail.every((t) => shapeDiff(t.shape, shape) < (wave ? 1.5 : 1) * dpr)) {
    vizNext();
    return;
  }
  vizDrawn = { look, shape, angle };
  const ghosts = vizTrail.map((t) => t.item);
  const paint = fx && dull ? '#e8e8ee' : vizPaint(x0 + aw / 2, y0 + ah / 2, angle);
  const glow = vizPalette()[0];
  rects.forEach(([x, y, w, h], i) => {
    const p = vizParts[i];
    w = Math.max(0, w); h = Math.max(0, h);
    if (p.c.width !== w || p.c.height !== h) {
      p.c.width = w; p.c.height = h;
      p.c.style.width = `${w / dpr}px`; p.c.style.height = `${h / dpr}px`;
    }
    if (p.x !== x || p.y !== y) {
      p.x = x; p.y = y;
      p.c.style.left = `${x / dpr}px`; p.c.style.top = `${y / dpr}px`;
    }
    if (!w || !h) return;
    const ctx = p.ctx;
    ctx.setTransform(1, 0, 0, 1, -x, -y);
    ctx.clearRect(x, y, w, h);
    ctx.fillStyle = paint;
    ctx.strokeStyle = paint;
    ctx.shadowColor = glow;
    ctx.shadowBlur = wave ? blur : 0; // bars bring their own glow
    draw(ctx, x, y, w, h, glow, ghosts);
    ctx.globalAlpha = 1;
    p.drawn = true;
  });
  if (!fx && !still) vizTrail.unshift({ shape, item }); // the softer styles leave no trail
  vizTrail.length = Math.min(vizTrail.length, TRAIL_ALPHA.length);
  nudge(); // the window is redrawn now anyway: the backdrop moves with it
  vizNext();
}

