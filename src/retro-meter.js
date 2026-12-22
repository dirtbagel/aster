// Retromorphism's level meter: ten columns of lit blocks on the main screen, in place of the
// visualizers. It hears what they hear (visualizer.js hands the sound's levels over) and moves
// in whole blocks, so a column is only redrawn when it gains or loses one.
import { calm, el } from './dom.js';
import { isGaming } from './launcher.js';

const COLUMNS = 10, BLOCKS = 9, BLOCK_PX = 6;
const meter = document.createElement('div');
meter.className = 'xmeter';
meter.setAttribute('aria-hidden', 'true');
const cols = Array.from({ length: COLUMNS }, () => meter.appendChild(document.createElement('i')));
const level = new Float32Array(COLUMNS); // what each column is easing from, 0..1
const lit = new Int8Array(COLUMNS).fill(-1);
const cap = new Int8Array(COLUMNS);  // the block each column's cap rests on, 0 for none
const held = new Int8Array(COLUMNS); // readings left before a cap drops a block
const HOLD = 9;
let last = 0;
let falling = 0;

function show(c, blocks) {
  if (lit[c] === blocks) return;
  lit[c] = blocks;
  cols[c].style.setProperty('--h', `${blocks ? blocks * BLOCK_PX - 2 : 0}px`);
}
// The cap jumps up with the column, waits, then comes down a block at a time.
function showCap(c, blocks) {
  let to = cap[c];
  if (blocks >= to) { to = blocks; held[c] = HOLD; } else if (held[c] > 0) held[c]--; else to--;
  if (to === cap[c]) return;
  cap[c] = to;
  cols[c].style.setProperty('--pk', to);
}

/** Puts the meter on the screen, or takes it off. */
export function meterShow(on) {
  if (!on) { meter.remove(); return; }
  if (!meter.isConnected) { el.metaRow.insertBefore(meter, el.trackActions); meterRest(true); }
}
/** Nothing playing, or nobody looking: the lit blocks drop out, then everything is still. */
export function meterRest(now = calm.matches || document.hidden || isGaming()) {
  level.fill(0);
  held.fill(0);
  clearTimeout(falling);
  let left = 0;
  for (let c = 0; c < COLUMNS; c++) {
    show(c, now ? 0 : Math.max(0, lit[c] - 1));
    if (now && cap[c]) cols[c].style.setProperty('--pk', cap[c] = 0);
    else if (!now) showCap(c, lit[c]);
    left = Math.max(left, lit[c], cap[c]);
  }
  if (left) falling = setTimeout(() => meterRest(), 45);
}
/** The sound now, one level (0..1) for each band, low to high. `quiet` while a game runs. */
export function meterFrame(bands, quiet) {
  const now = performance.now();
  // 15 times a second is plenty for blocks this size; with animation effects off, a slow reading.
  if (now - last < (calm.matches ? 500 : quiet ? 130 : 64)) return;
  last = now;
  clearTimeout(falling);
  const per = bands.length / COLUMNS;
  for (let c = 0; c < COLUMNS; c++) {
    let top = 0;
    for (let i = Math.floor(c * per); i < (c + 1) * per; i++) top = Math.max(top, bands[i] ?? 0);
    level[c] = Math.max(top, level[c] * (calm.matches ? 0.5 : 0.78)); // up at once, down a little at a time
    const blocks = Math.min(BLOCKS, Math.round(level[c] ** 0.75 * BLOCKS)); // quieter, higher sounds still show
    show(c, blocks);
    if (!calm.matches) showCap(c, blocks);
  }
}
