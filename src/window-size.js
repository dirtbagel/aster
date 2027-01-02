// Settings › About › Test tools › Window size: sets the main window's size by hand, in pixels, in inches
// or by its shape (ratio). Pixels are the screen's own, so 640 × 1080 is a third of a 1920 × 1080 screen
// whatever Windows' scaling is. The window never gets smaller than its pages need, or bigger than the
// screen's free space, and it slides back into view if growing took an edge off the screen.
import { invoke } from '@tauri-apps/api/core';
import { PhysicalPosition, PhysicalSize, currentMonitor, getCurrentWindow } from '@tauri-apps/api/window';
import { locked } from './state.js';
import { mk, toast } from './util.js';
import { fullscreen, setFullscreen } from './window.js';

const MIN = [320, 520]; // tauri.conf.json's minWidth and minHeight, before Windows' scaling
const RATIOS = ['9:16', '3:4', '1:1', '4:3', '16:9', '21:9'];
const win = getCurrentWindow();

/**
 * The size nearest to w × h that the window can have, and why it isn't the one asked for: 'small', 'big' or ''.
 * With `shape` both sides change together, so the ratio holds; 'shape' means no size of that ratio fits.
 */
export function fitSize(w, h, min, max, shape = false) {
  const top = [Math.max(min[0], max[0]), Math.max(min[1], max[1])];
  const small = w < min[0] || h < min[1], big = w > top[0] || h > top[1];
  let why = small && big ? 'shape' : small ? 'small' : big ? 'big' : '';
  if (shape && why) {
    const up = Math.max(min[0] / w, min[1] / h), down = Math.min(top[0] / w, top[1] / h);
    if (up > down) why = 'shape';
    const k = small ? up : down;
    w *= k; h *= k;
  }
  const side = (v, i) => Math.round(Math.min(top[i], Math.max(min[i], v)));
  return { w: side(w, 0), h: side(h, 1), why };
}

// ---------- The screen ----------
const typed = new Map(); // a screen's size in inches, corner to corner, where you typed it
async function screenNow() {
  const [mon, scale] = await Promise.all([currentMonitor(), win.scaleFactor()]);
  const min = MIN.map((v) => Math.ceil(v * scale));
  if (!mon) return { name: '', min, max: [Infinity, Infinity], area: null, px: 0, inches: null };
  const px = Math.hypot(mon.size.width, mon.size.height), name = mon.name ?? '';
  let inches = typed.get(name) ?? null;
  if (!inches) {
    const ppi = await invoke('screen_ppi').catch(() => null); // what the screen tells Windows about itself
    if (ppi) inches = px / ppi;
  }
  const { position: p, size: s } = mon.workArea;
  return { name, min, max: [s.width, s.height], area: { x: p.x, y: p.y, w: s.width, h: s.height }, px, inches };
}

/** Gives the window a size in pixels; `shape` keeps the ratio if it has to differ. */
async function resizeTo(w, h, shape) {
  if (locked) { toast('Turn off “Lock position and size” in Settings › General first'); return; }
  if (fullscreen) await setFullscreen(false);
  if (await win.isMaximized()) await win.unmaximize();
  const scr = await screenNow();
  const to = fitSize(w, h, scr.min, scr.max, shape);
  await win.setSize(new PhysicalSize(to.w, to.h));
  if (scr.area) {
    const [inner, outer] = await Promise.all([win.innerPosition(), win.outerPosition()]);
    const inside = (v, from, room) => Math.max(from, Math.min(v, from + room));
    const dx = inside(inner.x, scr.area.x, scr.area.w - to.w) - inner.x, dy = inside(inner.y, scr.area.y, scr.area.h - to.h) - inner.y;
    if (dx || dy) await win.setPosition(new PhysicalPosition(outer.x + dx, outer.y + dy));
  }
  const size = `${to.w} × ${to.h} pixels`;
  toast({ small: `${size}, the smallest that works`, big: `${size}, the biggest that fits this screen`, shape: `That shape doesn’t fit this screen. Set to ${size}` }[to.why] ?? `Aster is ${size}`);
}

// ---------- The rows ----------
let by = 'px', keep = 'w', ratio = [9, 16]; // until Aster closes
const inch = (v) => String(Math.round(v * 100) / 100);

function field(label, value, step, min) {
  const i = mk('input', 'ws-in');
  Object.assign(i, { type: 'number', inputMode: 'decimal', min: String(min), step, value });
  i.setAttribute('aria-label', label);
  return i;
}
const good = (...fields) => fields.every((f) => Number(f.value) > 0);

// Two numbers and the button that uses them; Enter does the same.
function pair(label, [a, sign, b], go, refresh) {
  const row = mk('div', 'choice-row set-action ws-row');
  const set = mk('button', 'set-btn', 'Resize');
  set.type = 'button';
  const run = async () => {
    if (!good(a, b)) { toast('Type two numbers above zero'); return; }
    set.disabled = true;
    try { await go(Number(a.value), Number(b.value)); await refresh(true); } catch (e) { console.error('Window size', e); toast('Windows wouldn’t resize Aster just now'); }
    set.disabled = false;
  };
  set.onclick = run;
  for (const i of [a, b]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } };
  const box = mk('span', 'ws-box');
  box.append(a, mk('span', 'ws-x', sign), b, set);
  row.append(mk('span', '', label), box);
  return row;
}

/** The Window size group. `signal` ends when the settings page goes. */
export function windowSizeGroup(group, { choice, value }, redraw, signal) {
  const rows = [choice('Set by', [['px', 'Pixels'], ['in', 'Inches'], ['ratio', 'Aspect ratio']], () => by, (v) => { by = v; redraw(); })];
  const now = value('Size now', '–');
  now.classList.add('ws-now');
  let shown = () => {}; // fills the fields with the size now
  const refresh = async (fields) => {
    const [s, scr] = await Promise.all([win.innerSize(), screenNow()]);
    if (signal.aborted) return;
    const inches = scr.inches ? ` · ${inch((s.width * scr.inches) / scr.px)} × ${inch((s.height * scr.inches) / scr.px)} in` : '';
    now.querySelector('.set-val').textContent = `${s.width} × ${s.height} px${inches}`;
    if (fields) shown(s, scr);
  };

  if (by === 'ratio') {
    const a = field('Ratio, width', String(ratio[0]), 'any', 0), b = field('Ratio, height', String(ratio[1]), 'any', 0);
    const shapes = choice('Shape', RATIOS.map((r) => [r, r]), () => `${Number(a.value)}:${Number(b.value)}`, (v) => { ratio = v.split(':').map(Number); [a.value, b.value] = ratio; });
    for (const i of [a, b]) i.oninput = () => { if (good(a, b)) ratio = [Number(a.value), Number(b.value)]; shapes.sync(); };
    const side = choice('Keep the same', [['w', 'Width'], ['h', 'Height']], () => keep, (v) => { keep = v; });
    side.dataset.desc = 'The other side changes to make the shape.';
    rows.push(shapes, side, pair('Width to height', [a, ':', b], async (rw, rh) => {
      const s = await win.innerSize();
      await (keep === 'w' ? resizeTo(s.width, (s.width * rh) / rw, true) : resizeTo((s.height * rw) / rh, s.height, true));
    }, refresh));
  } else if (by === 'in') {
    const a = field('Width in inches', '', 'any', 0), b = field('Height in inches', '', 'any', 0), d = field('Screen size in inches', '', 'any', 0);
    const size = mk('div', 'choice-row ws-row');
    size.dataset.desc = 'Corner to corner. Filled in when your screen tells Windows its size; correct it if it’s wrong.';
    const box = mk('span', 'ws-box');
    box.append(d, mk('span', 'ws-x', 'in'));
    size.append(mk('span', '', 'Screen size'), box);
    d.onchange = async () => {
      const scr = await screenNow();
      if (good(d)) typed.set(scr.name, Number(d.value)); else typed.delete(scr.name);
      refresh(true);
    };
    rows.push(size, pair('Width and height', [a, '×', b], async (w, h) => {
      const { px, inches } = await screenNow();
      if (!px || !inches) { toast('Type your screen’s size first'); d.focus(); return; }
      await resizeTo((w * px) / inches, (h * px) / inches, false);
    }, refresh));
    shown = (s, scr) => {
      d.value = scr.inches ? inch(scr.inches) : '';
      if (scr.inches) { a.value = inch((s.width * scr.inches) / scr.px); b.value = inch((s.height * scr.inches) / scr.px); }
    };
  } else {
    const a = field('Width in pixels', '', '1', 1), b = field('Height in pixels', '', '1', 1);
    rows.push(pair('Width and height', [a, '×', b], (w, h) => resizeTo(w, h, false), refresh));
    shown = (s) => { a.value = s.width; b.value = s.height; };
  }
  let wait = 0;
  window.addEventListener('resize', () => { clearTimeout(wait); wait = setTimeout(() => refresh(false).catch(console.error), 150); }, { signal });
  refresh(true).catch(console.error);
  return group('Window size', [...rows, now], 'For the main window. Aster opens at this size next time, as it does when you drag its edge.');
}
