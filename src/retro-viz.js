// Retromorphism's visualizer: a strip of the main screen, between the song's name and its bar, in
// every layout and at every width. It hears what the visualizers of Aster Core hear (visualizer.js
// hands the sound's levels over) and shows them one of three ways, as hi-fis did:
// - Spectrum: columns of lit blocks, each with a loose cap that hangs a moment before it falls;
// - Needles: two dials, one for the low half of the sound and one for the high;
// - Trace: one bright line over a grid, bass at the left.
// Click the strip to go to the next one. It draws 15 times a second at most, and only the columns
// that gained or lost a block, so it costs very little; when the music stops it falls and is still.
import { calm, el } from './dom.js';
import { isGaming } from './launcher.js';

/** [key, name] of each display. */
export const DISPLAYS = [['spectrum', 'Spectrum'], ['needles', 'Needles'], ['trace', 'Trace']];
const known = (v) => DISPLAYS.some(([k]) => k === v);
export const display = () => { const v = localStorage.getItem('retroViz'); return known(v) ? v : 'spectrum'; };

const box = Object.assign(document.createElement('button'), { type: 'button', className: 'rviz' });
const canvas = box.appendChild(document.createElement('canvas'));
const g = canvas.getContext('2d');
const face = document.createElement('canvas'); // what doesn't move: the dials and the grid
const f = face.getContext('2d');

// The spectrum and the song's bar under it are cut from one grid: a column is as wide as two of the
// bar's blocks and the gap between them, and stands exactly over them. The grid is whole pixels of
// the display, whatever Windows scales it by: a block that ends partway into a pixel can't be wiped
// clean, and at 110% that left bright lines down the sides of the columns (fixed in 2.0.3).
const CELL = 8, GAP = 2, BLOCK = 4, HOLD = 9;
const grid = { pitch: 0, gap: 0, block: 0 }; // in the display's own pixels
function setGrid() {
  const dpr = window.devicePixelRatio || 1;
  grid.pitch = 2 * Math.round(CELL * dpr);
  grid.gap = Math.max(1, Math.round(GAP * dpr));
  grid.block = Math.max(2, Math.round(BLOCK * dpr));
  const root = document.documentElement.style;
  root.setProperty('--cell', `${grid.pitch / 2 / dpr}px`);
  root.setProperty('--cell-gap', `${grid.gap / dpr}px`);
}
setGrid();
window.addEventListener('resize', setGrid);

let w = 0, h = 0, n = 0, rows = 0, ink = '#fff', off = '#333';
let level = new Float32Array(0), lit = [], cap = [], held = []; // one for each column
let last = 0, falling = 0;
let needle = [0, 0], drawn = [-1, -1];

function label() {
  const name = DISPLAYS.find(([k]) => k === display())[1];
  box.setAttribute('aria-label', `Visualizer: ${name}. Show the next one`);
  box.title = `${name} (click for the next one)`;
}
export function setDisplay(v) {
  localStorage.setItem('retroViz', v);
  label();
  fresh();
}
box.addEventListener('click', () => {
  const at = DISPLAYS.findIndex(([k]) => k === display());
  setDisplay(DISPLAYS[(at + 1) % DISPLAYS.length][0]);
});

// Measures the strip, takes the screen's colours and draws everything again.
function fresh() {
  if (!box.isConnected) return;
  const dpr = window.devicePixelRatio || 1;
  setGrid();
  const cs = getComputedStyle(box), pad = (k) => parseFloat(cs[k]) || 0;
  w = box.clientWidth - pad('paddingLeft') - pad('paddingRight');
  h = box.clientHeight - pad('paddingTop') - pad('paddingBottom');
  if (w <= 0 || h <= 0) { w = h = 0; return; }
  canvas.width = face.width = Math.floor(w * dpr);
  canvas.height = face.height = Math.floor(h * dpr);
  w = canvas.width / dpr; h = canvas.height / dpr;
  // A size that is whole pixels of the display, or the browser stretches the picture and blurs it.
  canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
  for (const x of [g, f]) x.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  ink = cs.getPropertyValue('--lcdink').trim() || ink;
  off = cs.getPropertyValue('--offbar').trim() || off;
  n = Math.max(1, Math.floor((canvas.width + 1) / grid.pitch));
  rows = Math.max(1, Math.floor((canvas.height + grid.gap) / (grid.block + grid.gap)));
  if (level.length !== n) level = new Float32Array(n);
  lit = Array(n).fill(-1); cap = Array(n).fill(0); held = Array(n).fill(0);
  drawn = [-1, -1];
  drawFace();
  paint();
}
new ResizeObserver(fresh).observe(box);
// (The colours are set on <html> first, and read here a frame later.)
for (const e of ['aster:worn', 'aster:dull']) window.addEventListener(e, () => requestAnimationFrame(fresh));

// ---------- Spectrum ----------
function column(c, blocks) {
  let top = cap[c];
  if (blocks >= top) { top = blocks; held[c] = HOLD; } else if (held[c] > 0) held[c]--; else top--;
  if (calm.matches) top = 0;
  if (blocks === lit[c] && top === cap[c]) return;
  lit[c] = blocks; cap[c] = top;
  const { pitch, gap, block } = grid, x = c * pitch, H = canvas.height;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(x, 0, pitch, H);
  for (let r = 0; r < rows; r++) {
    g.fillStyle = r < blocks || r === top - 1 ? ink : off;
    g.fillRect(x, H - r * (block + gap) - block, pitch - gap, block);
  }
}

// ---------- Needles ----------
// Each dial is a window with an arc of marks; the needle turns about a point below the glass.
const SWING = 0.72; // how far it leans each way, in radians
const dials = () => { const wide = Math.min(w / 2 - 6, h * 3.4); return [w / 2 - 6 - wide / 2, w / 2 + 6 + wide / 2].map((x) => ({ x, r: h * 1.18, y: h * 1.36, wide })); };
const at = (d, v, r) => { const a = (v * 2 - 1) * SWING; return [d.x + Math.sin(a) * r, d.y - Math.cos(a) * r]; };
function drawFace() {
  f.clearRect(0, 0, w, h);
  const kind = display();
  if (kind === 'trace') {
    f.fillStyle = off;
    for (let x = w / 2 % 32; x < w; x += 32) f.fillRect(Math.round(x), 0, 1, h);
    for (let i = 1; i < 4; i++) f.fillRect(0, Math.round(h * i / 4), w, 1);
  }
  if (kind !== 'needles') return;
  dials().forEach((d, i) => {
    f.strokeStyle = f.fillStyle = off;
    f.lineWidth = 1.5;
    f.beginPath(); f.roundRect(d.x - d.wide / 2 + 1, 1, d.wide - 2, h - 2, 6); f.stroke();
    f.strokeStyle = f.fillStyle = ink;
    for (let k = 0; k <= 10; k++) {
      const long = k % 5 === 0, a = at(d, k / 10, d.r), b = at(d, k / 10, d.r + (long ? 8 : 5));
      f.lineWidth = k > 7 ? 3 : 1.25;
      f.beginPath(); f.moveTo(...a); f.lineTo(...b); f.stroke();
    }
    f.lineWidth = 1.25;
    f.beginPath(); f.arc(d.x, d.y, d.r, -Math.PI / 2 - SWING, -Math.PI / 2 + SWING); f.stroke();
    if (h >= 44) {
      f.font = `600 10px ${getComputedStyle(box).fontFamily}`;
      f.textAlign = i ? 'right' : 'left';
      f.fillText(i ? 'HIGH' : 'LOW', d.x + (i ? 1 : -1) * (d.wide / 2 - 9), h - 9);
    }
  });
}
function needles() {
  if (needle.every((v, i) => Math.abs(v - drawn[i]) < 0.006)) return;
  drawn = [...needle];
  g.clearRect(0, 0, w, h);
  g.drawImage(face, 0, 0, w, h);
  g.strokeStyle = ink;
  g.lineWidth = 2;
  dials().forEach((d, i) => { g.beginPath(); g.moveTo(...at(d, needle[i], d.r - h * 0.95)); g.lineTo(...at(d, needle[i], d.r + 3)); g.stroke(); });
}

// ---------- Trace ----------
function trace() {
  g.clearRect(0, 0, w, h);
  g.drawImage(face, 0, 0, w, h);
  g.strokeStyle = ink;
  g.lineJoin = 'round';
  const line = new Path2D(), y = (v) => h - 2 - v * (h - 5);
  line.moveTo(0, y(level[0]));
  for (let c = 0; c < n - 1; c++) {
    const x = (c + 0.5) / (n - 1) * w;
    line.quadraticCurveTo(c / (n - 1) * w, y(level[c]), x, (y(level[c]) + y(level[c + 1])) / 2);
  }
  line.lineTo(w, y(level[n - 1]));
  g.globalAlpha = 0.25; g.lineWidth = 5; g.stroke(line); // its glow
  g.globalAlpha = 1; g.lineWidth = 1.75; g.stroke(line);
}

function paint() {
  if (!w || !h) return;
  const kind = display();
  if (kind === 'needles') needles();
  else if (kind === 'trace') trace();
  else for (let c = 0; c < n; c++) column(c, Math.min(rows, Math.round(level[c] * rows)));
}

/** Puts the strip on the main screen, or takes it off. */
export function retroVizShow(on) {
  if (on === box.isConnected) return;
  if (!on) { box.remove(); return; }
  label();
  el.metaRow.after(box);
  retroVizRest(true);
  requestAnimationFrame(fresh);
}
/** Nothing playing, or nobody looking: everything falls back, then nothing moves. */
export function retroVizRest(now = calm.matches || document.hidden || isGaming()) {
  clearTimeout(falling);
  const k = now ? 0 : 0.72;
  let left = 0;
  for (let c = 0; c < n; c++) { level[c] = level[c] * k < 0.01 ? 0 : level[c] * k; left = Math.max(left, level[c], now ? 0 : cap[c]); }
  needle = needle.map((v) => (v * k < 0.01 ? 0 : v * k));
  if (now) { cap.fill(0); held.fill(0); lit.fill(-1); }
  paint();
  if (left || needle[0] || needle[1]) falling = setTimeout(() => retroVizRest(), 60);
}
// What column `c` shows. With fewer columns than bands, the loudest of its own, so none goes
// missing; with more, a blend of the two it lies between, so a wide strip has no pairs of twins.
function heard(bands, c) {
  const all = bands.length;
  if (n < all) {
    let v = 0;
    for (let k = Math.floor(c * all / n); k < Math.ceil((c + 1) * all / n); k++) v = Math.max(v, bands[k]);
    return v;
  }
  const p = c / Math.max(1, n - 1) * (all - 1), i = Math.floor(p), s = p - i;
  return bands[i] * (1 - s) + (bands[i + 1] ?? bands[i]) * s;
}
/** The sound now, one level (0..1) for each band, low to high. `quiet` while a game runs. */
export function retroVizFrame(bands, quiet) {
  const now = performance.now();
  // With animation effects off, a slow reading twice a second.
  if (now - last < (calm.matches ? 500 : quiet ? 130 : 64)) return;
  last = now;
  clearTimeout(falling);
  if (!n) return;
  const fall = calm.matches ? 0.5 : 0.78; // up at once, down a little at a time
  for (let c = 0; c < n; c++) {
    const v = heard(bands, c);
    level[c] = Math.max(v ** 0.75, level[c] * fall); // (the power lifts quieter, higher sounds into view)
  }
  const half = bands.length >> 1;
  [[0, half], [half, bands.length]].forEach(([a, b], i) => {
    let sum = 0;
    for (let k = a; k < b; k++) sum += bands[k];
    const v = Math.min(1, (sum / (b - a)) ** 0.75 * 1.15);
    needle[i] += (v - needle[i]) * (v > needle[i] ? 0.5 : 0.22); // a needle has weight
  });
  paint();
}
