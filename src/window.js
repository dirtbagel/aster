// The window and its look: Dull mode, keep on top, the clock, lock position,
// open at login and night dimming.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ambienceUpdate } from './ambience.js';
import { lookChanged, moodDull } from './gaming.js';
import { toast } from './util.js';
import { isGaming } from './launcher.js';
import './visualizer.js'; // runs before this module (load order: see main.js)
import { dull, dullGaming, locked, mini, nightDim, nightFrom, nightTo, setDullState, setLockedState, setNightDimState, setThemeState, theme } from './state.js';
import { el } from './dom.js';
import { vizUpdate } from './visualizer.js';

// ---------- Dull mode ----------
// A quiet look: no page colours, no album wash and no glow. (It replaces the
// old "Dark glass" switch: every card is dark glass now.)
export function setDull(on) {
  setDullState(on);
  localStorage.setItem('dull', on ? '1' : '0');
  applyDull();
  vizUpdate();
}
// ---------- Theme ----------
// Dark: the cards take the rail's dark glass. Light: the rail takes the cards'
// light glass, tinted with the page colour. Either way they match.
export function setTheme(t) {
  setThemeState(t === 'light' ? 'light' : 'dark');
  localStorage.setItem('theme', theme);
  applyTheme();
}
export function applyTheme() { el.app.classList.toggle('theme-light', theme === 'light'); }
applyTheme();

export function applyDull() {
  // A game's mood (Settings › Game moods) can choose Dull mode on or off while it runs.
  const gameDull = isGaming() ? (moodDull() ?? dullGaming) : false;
  el.app.classList.toggle('dull', dull || gameDull);
  ambienceUpdate();
  lookChanged(el.app.classList.contains('dull'));
}

// ---------- Window ----------

const win = getCurrentWindow();
el.close.onclick = () => { window.dispatchEvent(new Event('pagehide')); win.close(); }; // save open notes first
el.minimize.onclick = () => win.minimize();
let pinned = localStorage.getItem('pinned') === '1';
const setPinned = (on) => {
  pinned = on;
  localStorage.setItem('pinned', on ? '1' : '0');
  el.pin.setAttribute('aria-pressed', String(on));
  win.setAlwaysOnTop(on).catch(console.error);
};
el.pin.onclick = () => setPinned(!pinned);
setPinned(pinned);

// The time large, AM/PM small beside it, and Windows' short date ("Fri, Dec 18")
// before it. Follows the system's 12 or 24 hour setting; never shows seconds.
const ckDate = el.clock.querySelector('.ck-date');
const ckTime = el.clock.querySelector('.ck-time');
const timeFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const updateClock = () => {
  const now = new Date();
  const parts = timeFmt.formatToParts(now);
  const ap = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
  const hm = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  const ampm = document.createElement('span');
  ampm.className = 'ck-ap';
  ampm.setAttribute('data-tauri-drag-region', '');
  ampm.textContent = ap;
  ckTime.replaceChildren(hm, ...(ap ? [' ', ampm] : []));
  ckDate.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  el.clock.setAttribute('aria-label', `${timeFmt.format(now)}, ${now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}`);
};
// Tick on the minute, so the clock never runs up to a few seconds behind.
(function clockLoop() {
  updateClock();
  setTimeout(clockLoop, 60_000 - (Date.now() % 60_000) + 50);
})();

// ---------- Lock position ----------
// Locked, the window can't be dragged or resized, so it stays put on the second screen.
export function applyDrag() {
  const always = [el.top, el.topRight, el.clock, el.rail, ...el.rail.querySelectorAll('.rail-mark, .rail-gap')];
  const inMini = [el.layout, el.panel, el.metaRow, el.meta];
  for (const n of always) n.toggleAttribute('data-tauri-drag-region', !locked);
  for (const n of inMini) n.toggleAttribute('data-tauri-drag-region', !locked && mini);
}
export async function setLocked(on) {
  setLockedState(on);
  localStorage.setItem('locked', on ? '1' : '0');
  applyDrag();
  el.app.classList.toggle('locked', on);
  await win.setResizable(!on).catch(console.error);
}

// ---------- Open at login ----------
export let autostart = false;
export function setAutostartState(v) { autostart = v; }
export async function setAutostart(on) {
  try {
    autostart = await invoke('autostart_set', { on });
    toast(autostart ? 'Aster will open when you sign in' : 'Aster won\'t open at sign-in');
  } catch (e) {
    toast(String(e));
  }
}

// ---------- Night dimming ----------
// Between the chosen hours the whole player dims, so it isn't glaring in a
// dark room. Moving the mouse over it or pressing a key lights it up for a minute.
let dimWakeUntil = 0;
function inNightHours(d = new Date()) {
  const h = d.getHours();
  if (nightFrom === nightTo) return false;
  return nightFrom < nightTo ? h >= nightFrom && h < nightTo : h >= nightFrom || h < nightTo;
}
export function nightCheck() {
  const dim = nightDim && inNightHours() && Date.now() > dimWakeUntil;
  el.app.classList.toggle('dimmed', dim);
}
export function setNightDim(on) {
  setNightDimState(on);
  localStorage.setItem('nightDim', on ? '1' : '0');
  nightCheck();
  if (on && inNightHours()) toast('Dimmed until ' + new Date(2000, 0, 1, nightTo).toLocaleTimeString([], { hour: 'numeric' }));
}
function nightWake() {
  if (!nightDim || !inNightHours()) return;
  const wasDim = el.app.classList.contains('dimmed');
  dimWakeUntil = Date.now() + 60_000;
  if (wasDim) nightCheck();
}
document.addEventListener('pointermove', nightWake, { passive: true });
document.addEventListener('keydown', nightWake);
setInterval(nightCheck, 15_000);
nightCheck();
applyDull();


