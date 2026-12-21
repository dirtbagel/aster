// Layouts (Settings › Appearance › Layout): how the Music page is arranged.
// Each one is a class on #app (lay-classic, lay-big, ...) and the CSS in
// layouts.css; every rule there is scoped to the Music page, so the docked
// player on other pages never changes. (The idle screen moved to idle.js in 1.6.)
import { el } from './dom.js';
import { mode } from './state.js';

export const LAYOUT_NAMES = [
  ['classic', 'Classic'], ['big', 'Big art'], ['minimal', 'Minimal'],
  ['strip', 'Strip'], ['room', 'Across the room'], ['custom', 'Custom'],
];
const pick = (key, allowed, def) => (allowed.includes(localStorage.getItem(key)) ? localStorage.getItem(key) : def);
const LAYOUT_KEYS = LAYOUT_NAMES.map(([k]) => k);

export let layout = pick('layout', LAYOUT_KEYS, 'classic');
// Custom: art size, controls under or beside the art, Up next shown or hidden.
export let layArt = pick('layoutArt', ['s', 'm', 'l'], 'm');
export let layCtrls = pick('layoutCtrls', ['under', 'beside'], 'under');
export let layQueue = localStorage.getItem('layoutQueue') !== '0';
// Across the room: whether the sidebar fades with the controls (on unless turned off).
export let roomRail = localStorage.getItem('roomHideRail') !== '0';

const onMusic = () => mode === 1;

// ---------- Layout ----------
function applyLayout() {
  for (const k of LAYOUT_KEYS) el.app.classList.toggle(`lay-${k}`, k === layout);
  const custom = layout === 'custom';
  for (const s of ['s', 'm', 'l']) el.app.classList.toggle(`lay-art-${s}`, custom && layArt === s);
  el.app.classList.toggle('lay-beside', custom && layCtrls === 'beside');
  el.app.classList.toggle('lay-under', custom && layCtrls === 'under');
  el.app.classList.toggle('lay-noq', custom && !layQueue);
  el.app.classList.toggle('room-keep-rail', !roomRail);
  roomCheck();
}

/** Changes one layout setting and saves it. */
export function setLayout(key, value) {
  if (key === 'layout') { layout = value; localStorage.setItem('layout', value); }
  if (key === 'art') { layArt = value; localStorage.setItem('layoutArt', value); }
  if (key === 'ctrls') { layCtrls = value; localStorage.setItem('layoutCtrls', value); }
  if (key === 'queue') { layQueue = value; localStorage.setItem('layoutQueue', value ? '1' : '0'); }
  if (key === 'roomRail') { roomRail = value; localStorage.setItem('roomHideRail', value ? '1' : '0'); }
  applyLayout();
}

// ---------- Across the room ----------
// The controls and the rail fade out after about three seconds with the mouse
// still, and come back when it moves or a key is pressed. One timer checks how
// long it has been, so a moving mouse doesn't set a new timer on every event.
const STILL_MS = 3000;
let roomOn = false;
let lastStir = 0;
let stillTimer = 0;
function stir() {
  lastStir = Date.now();
  if (el.app.classList.contains('room-still')) el.app.classList.remove('room-still');
  if (!stillTimer) stillTimer = setTimeout(settle, STILL_MS);
}
function settle() {
  stillTimer = 0;
  const left = STILL_MS - (Date.now() - lastStir);
  if (left > 50) { stillTimer = setTimeout(settle, left); return; }
  el.app.classList.add('room-still');
}
function roomCheck() {
  const want = layout === 'room' && onMusic();
  if (want === roomOn) return;
  roomOn = want;
  if (want) {
    document.addEventListener('pointermove', stir, { passive: true });
    document.addEventListener('keydown', stir, true);
    stir();
  } else {
    document.removeEventListener('pointermove', stir);
    document.removeEventListener('keydown', stir, true);
    clearTimeout(stillTimer);
    stillTimer = 0;
    el.app.classList.remove('room-still');
  }
}

// The desk clock (idle.js) swallows the key or click that closes it, so wake the controls here.
window.addEventListener('aster:idle', (e) => { if (!e.detail && roomOn) stir(); });
window.addEventListener('aster:page', () => setTimeout(roomCheck));

// ---------- Settings rows ----------
/** The Layout group's rows for Settings › Appearance, built with Settings' own helpers. */
export function layoutSettingsRows({ choice, sw }) {
  const main = choice('Layout', LAYOUT_NAMES, () => layout, (v) => { setLayout('layout', v); showCustom(); });
  main.dataset.desc = 'How the Music page is arranged. Other pages keep the small player.';
  main.classList.add('lay-pick');
  const art = choice('Art size', [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], () => layArt, (v) => setLayout('art', v));
  const ctrls = choice('Controls', [['under', 'Under the art'], ['beside', 'Beside the art']], () => layCtrls, (v) => setLayout('ctrls', v));
  const queue = choice('Up next', [['1', 'Shown'], ['0', 'Hidden']], () => (layQueue ? '1' : '0'), (v) => setLayout('queue', v === '1'));
  const custom = [art, ctrls, queue];
  const rail = sw('Hide the sidebar too', () => roomRail, (v) => setLayout('roomRail', v));
  rail.dataset.desc = 'The sidebar fades away with the controls while the mouse is still. Turn this off to keep it on screen.';
  for (const r of [...custom, rail]) r.classList.add('x-sub');
  function showCustom() {
    for (const r of custom) r.hidden = layout !== 'custom';
    rail.hidden = layout !== 'room';
  }
  showCustom();
  return [main, ...custom, rail];
}

applyLayout();
