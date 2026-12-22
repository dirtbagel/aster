// Retromorphism's level meter: ten columns of lit blocks on the main screen, in place of the
// visualizers. It hears what they hear (visualizer.js hands the sound's levels over) and moves
// in whole blocks, so a column is only redrawn when it gains or loses one.
import { calm, el } from './dom.js';

const COLUMNS = 10, BLOCKS = 9, BLOCK_PX = 6;
const meter = document.createElement('div');
meter.className = 'xmeter';
meter.setAttribute('aria-hidden', 'true');
const cols = Array.from({ length: COLUMNS }, () => meter.appendChild(document.createElement('i')));
const level = new Float32Array(COLUMNS); // what each column is easing from, 0..1
const lit = new Int8Array(COLUMNS).fill(-1);
let last = 0;

function show(c, blocks) {
  if (lit[c] === blocks) return;
  lit[c] = blocks;
  cols[c].style.setProperty('--h', `${blocks ? blocks * BLOCK_PX - 2 : 0}px`);
}

/** Puts the meter on the screen, or takes it off. */
export function meterShow(on) {
  if (!on) { meter.remove(); return; }
  if (!meter.isConnected) { el.metaRow.insertBefore(meter, el.trackActions); meterRest(); }
}
/** Nothing playing, or nobody looking: every block out. */
export function meterRest() {
  level.fill(0);
  for (let c = 0; c < COLUMNS; c++) show(c, 0);
}
/** The sound now, one level (0..1) for each band, low to high. `quiet` while a game runs. */
export function meterFrame(bands, quiet) {
  const now = performance.now();
  // 15 times a second is plenty for blocks this size; with animation effects off, a slow reading.
  if (now - last < (calm.matches ? 500 : quiet ? 130 : 64)) return;
  last = now;
  const per = bands.length / COLUMNS;
  for (let c = 0; c < COLUMNS; c++) {
    let top = 0;
    for (let i = Math.floor(c * per); i < (c + 1) * per; i++) top = Math.max(top, bands[i] ?? 0);
    level[c] = Math.max(top, level[c] * (calm.matches ? 0.5 : 0.78)); // up at once, down a little at a time
    show(c, Math.min(BLOCKS, Math.round(level[c] ** 0.75 * BLOCKS))); // quieter, higher sounds still show
  }
}
