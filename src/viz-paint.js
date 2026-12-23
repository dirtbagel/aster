// What the drawn visualizers share: soft dots and glints made once and stamped, keeping clear of
// the song's name, and the album's colours made paler or tinted by the song's mood.
import { moodTint } from './sky-mood.js';

export const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

// A level between two bands, blended by how far between them `at` falls, so neighbouring bars
// and points ease into each other instead of stepping in pairs and threes.
export function bandAt(list, at) {
  const n = list.length;
  const i = Math.min(n - 1, Math.max(0, Math.floor(at))), j = Math.min(n - 1, i + 1);
  const f = Math.min(1, Math.max(0, at - i));
  return list[i] * (1 - f) + list[j] * f;
}

// The Bars style along one edge of the cover: `place` gets each bar's position, length and
// strength. Bars toward the corners are a little fainter, so an edge tapers off rather than
// stopping at a hard last bar.
export const BAR = 3;
const BAR_GAP = 3.5;
export function barsAlong(len, dpr, level, maxLen, place) {
  const step = (BAR + BAR_GAP) * dpr;
  const count = Math.max(4, Math.floor((len - 24 * dpr) / step));
  const first = (len - (count * step - BAR_GAP * dpr)) / 2;
  for (let k = 0; k < count; k++) {
    const pos = (k + 0.5) / count;
    const v = level(pos);
    if (v > 0) place(first + k * step, v * maxLen + 2 * dpr, 0.55 + 0.45 * smooth(Math.min(pos, 1 - pos) / 0.16));
  }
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

// ---------- Colours ----------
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
