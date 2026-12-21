// Layouts (Settings › Appearance › Layout): how the Music page is arranged.
// Each one is a class on #app (lay-classic, lay-big, ...) and the CSS in
// layouts.css; every rule there is scoped to the Music page, so the docked
// player on other pages never changes. Also the idle screen: a large clock over
// NASA's picture of the day after a while with nothing playing.
import { calm, el } from './dom.js';
import { mode, seen, snap } from './state.js';
import { isGaming } from './launcher.js';
import { spacePicture } from './world.js';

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
export let idleAfter = Number(pick('idleAfter', ['0', '5', '15', '30'], '0'));
// Across the room: whether the sidebar fades with the controls (on unless turned off).
export let roomRail = localStorage.getItem('roomHideRail') !== '0';

const onMusic = () => mode === 1;
const playing = () => Boolean(snap?.active && snap?.playing);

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

// ---------- Idle screen ----------
// Off by default. While on, a check every 30 seconds is all it costs until it shows.
const idle = document.createElement('div');
idle.className = 'idle';
idle.hidden = true;
idle.setAttribute('role', 'dialog');
idle.setAttribute('aria-label', 'Idle screen. Press any key to go back to the player');
idle.innerHTML = '<img class="idle-pic" alt=""><div class="idle-shade"></div>'
  + '<div class="idle-clock"><span class="idle-time"></span><span class="idle-date"></span></div>'
  + '<p class="idle-credit" hidden><span>Image: NASA</span><span class="idle-title"></span></p>';
el.app.append(idle);
const idlePic = idle.querySelector('.idle-pic');
const idleTime = idle.querySelector('.idle-time');
const idleDate = idle.querySelector('.idle-date');
const idleCredit = idle.querySelector('.idle-credit');
const timeFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });

let quietSince = Date.now();
let idleShown = false;
let idleCheck = 0;
let clockTimer = 0;

function idleClock() {
  const now = new Date();
  idleTime.textContent = timeFmt.format(now);
  idleDate.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  // Once a minute, on the minute.
  clockTimer = setTimeout(idleClock, 60_000 - (Date.now() % 60_000) + 50);
}

async function showIdle() {
  idleShown = true;
  idle.hidden = false;
  el.app.classList.add('idle-on');
  idleClock();
  if (!calm.matches) requestAnimationFrame(() => { if (idleShown) idle.classList.add('on'); });
  else idle.classList.add('on');
  // The picture fades in over the ambient background once it's here; without
  // one the ambient background is the backdrop.
  let pic = null;
  try { pic = await spacePicture(); } catch { /* keep the ambient background */ }
  if (!idleShown || !pic?.url) return;
  idlePic.onload = () => { if (idleShown) idle.classList.add('has-pic'); };
  idlePic.src = pic.url;
  idle.querySelector('.idle-title').textContent = pic.title || '';
  idleCredit.hidden = false;
}

function hideIdle() {
  quietSince = Date.now();
  if (!idleShown) return;
  idleShown = false;
  clearTimeout(clockTimer);
  idle.classList.remove('on', 'has-pic');
  el.app.classList.remove('idle-on');
  idle.hidden = true;
  idleCredit.hidden = true;
  idlePic.removeAttribute('src');
  // The key or click that closed it is swallowed, so wake Across the room's controls here.
  if (roomOn) stir();
}

function idleTick() {
  if (idleShown) {
    if (!onMusic() || isGaming()) hideIdle();
    return;
  }
  if (playing() || !onMusic()) { quietSince = Date.now(); return; }
  if (!idleAfter || !seen || document.hidden || isGaming()) return;
  if (Date.now() - quietSince >= idleAfter * 60_000) showIdle();
}

function idleSetup() {
  clearInterval(idleCheck);
  idleCheck = 0;
  quietSince = Date.now();
  if (idleAfter) idleCheck = setInterval(idleTick, 30_000);
  else hideIdle();
}

/** Sets how many minutes with nothing playing before the idle screen (0: never). */
export function setIdleAfter(min) {
  idleAfter = Number(min) || 0;
  localStorage.setItem('idleAfter', String(idleAfter));
  idleSetup();
}

// A click or a key brings the player back; that click or key does nothing else
// (without this, the click would land on whatever is under the idle screen).
let swallowUntil = 0;
idle.addEventListener('pointerdown', (e) => { e.preventDefault(); swallowUntil = Date.now() + 800; hideIdle(); });
document.addEventListener('click', (e) => {
  if (Date.now() > swallowUntil) return;
  swallowUntil = 0;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
window.addEventListener('keydown', (e) => {
  if (!idleShown) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  hideIdle();
}, true);
// Using Aster counts as activity, so the screen doesn't drop in while you browse.
for (const ev of ['pointerdown', 'wheel']) document.addEventListener(ev, () => { if (!idleShown) quietSince = Date.now(); }, { passive: true, capture: true });
window.addEventListener('aster:media', () => { if (playing()) hideIdle(); });
window.addEventListener('aster:game', () => { if (isGaming()) hideIdle(); });
// pages.js sends 'aster:page' just before it sets the new mode, so look after it has.
window.addEventListener('aster:page', () => setTimeout(() => { if (!onMusic()) hideIdle(); else quietSince = Date.now(); roomCheck(); }));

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
  const idleRow = choice('Idle screen', [['0', 'Off'], ['5', '5 min'], ['15', '15 min'], ['30', '30 min']], () => String(idleAfter), (v) => setIdleAfter(v));
  idleRow.dataset.desc = 'After this long with nothing playing on the Music page, a large clock shows over NASA’s picture of the day. Music, a click or a key brings the player back.';
  return [main, ...custom, rail, idleRow];
}

applyLayout();
idleSetup();
