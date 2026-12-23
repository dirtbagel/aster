// The window and its look: Dull mode, keep on top, the clock, lock position,
// open at login and night dimming.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ambienceUpdate } from './ambience.js';
import { dragByButtons } from './drag-buttons.js';
import { lookChanged, moodDull } from './gaming.js';
import { toast } from './util.js';
import { isGaming } from './launcher.js';
import './visualizer.js'; // runs before this module (load order: see main.js)
import { dull, dullGaming, locked, nightDim, nightFrom, nightTo, setDullState, setLockedState, setNightDimState, setThemeState, theme } from './state.js';
import { el } from './dom.js';
import { vizUpdate } from './visualizer.js';
import { isCore, restyle, styleDull } from './style.js';

// ---------- Dull mode ----------
// A quiet look: no page colours, no album wash and no glow. (It replaces the
// old "Dark glass" switch: every card is dark glass now.)
export function setDull(on) {
  setDullState(on);
  localStorage.setItem('dull', on ? '1' : '0');
  applyDull();
  vizUpdate();
  window.dispatchEvent(new Event('aster:dull')); // the command layer (commands.js) listens
}
// ---------- Theme ----------
// Dark: the cards take the rail's dark glass. Light: the rail takes the cards'
// light glass, tinted with the page colour. Either way they match.
export function setTheme(t) {
  setThemeState(t === 'light' ? 'light' : 'dark');
  localStorage.setItem('theme', theme);
  restyle();
  applyTheme();
}
// Another style has a dark and a light of its own (style.js), so Aster Core's stays out of it.
function applyTheme() { el.app.classList.toggle('theme-light', theme === 'light' && isCore()); }
applyTheme();
window.addEventListener('aster:style', applyTheme);

export function applyDull() {
  // A game's mood (Settings › Gaming › Game moods) can choose Dull mode on or off while it runs.
  const gameDull = isGaming() ? (moodDull() ?? dullGaming) : false;
  el.app.classList.toggle('dull', dull || gameDull);
  styleDull(dull || gameDull);
  ambienceUpdate();
  lookChanged(el.app.classList.contains('dull'));
}

// ---------- Window ----------

const win = getCurrentWindow();
el.close.onclick = () => { window.dispatchEvent(new Event('pagehide')); win.close(); }; // save what is waiting first
el.minimize.onclick = () => win.minimize();
export let pinned = localStorage.getItem('pinned') === '1';
// Keep on top goes through Aster's own command (seen.rs), which tells Windows directly,
// checks it took, and puts it back if Windows drops it while pinned.
export const setPinned = (on, quiet = false) => {
  pinned = on;
  localStorage.setItem('pinned', on ? '1' : '0');
  el.pin.setAttribute('aria-pressed', String(on));
  invoke('window_pin', { on })
    .then((ok) => { if (!ok && !quiet) toast(on ? 'Windows wouldn’t keep Aster on top just now. It will keep trying.' : 'Windows wouldn’t let Aster go behind other windows just now'); })
    .catch(console.error);
  window.dispatchEvent(new Event('aster:pin'));
};
el.pin.onclick = () => setPinned(!pinned);
setPinned(pinned, true);

// ---------- Full screen ----------
// The button beside the pin, F11, or Settings › General. Esc or F11 leaves.
// A small pill says how; it shows on the way in and when the pointer nears the top.
export let fullscreen = false;
const fullPill = document.createElement('button');
fullPill.type = 'button';
fullPill.className = 'full-exit';
fullPill.hidden = true;
fullPill.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg><span>Exit full screen</span><kbd>Esc</kbd><span class="fe-or">or</span><kbd>F11</kbd>';
fullPill.onclick = () => setFullscreen(false);
el.app.append(fullPill);
let pillTimer = 0;
function showPill() {
  fullPill.hidden = false;
  fullPill.classList.add('on');
  clearTimeout(pillTimer);
  pillTimer = setTimeout(() => fullPill.classList.remove('on'), 3000);
}
document.addEventListener('pointermove', (e) => { if (fullscreen && e.clientY < 36) showPill(); }, { passive: true });
export async function setFullscreen(on) {
  try {
    await win.setFullscreen(on);
  } catch (e) {
    console.error('Full screen', e);
    toast('Full screen isn’t available');
    return;
  }
  fullscreen = on;
  el.app.classList.toggle('fullscreen', on);
  el.full.setAttribute('aria-pressed', String(on));
  el.full.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  el.full.title = on ? 'Exit full screen (F11)' : 'Full screen (F11)';
  if (on) showPill(); else { fullPill.classList.remove('on'); fullPill.hidden = true; }
  window.dispatchEvent(new Event('aster:full'));
}
el.full.onclick = () => setFullscreen(!fullscreen);

// The time large, AM/PM small beside it, and Windows' short date ("Fri, Dec 18")
// before it. Follows the system's 12 or 24 hour setting; never shows seconds.
const ckDate = el.clock.querySelector('.ck-date');
const ckTime = el.clock.querySelector('.ck-time');
const updateClock = () => {
  const now = new Date();
  // Made each time: one that is kept stays in the time zone it was made in.
  const timeFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
  const parts = timeFmt.formatToParts(now);
  const ap = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
  const hm = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  const ampm = document.createElement('span');
  ampm.className = 'ck-ap';
  ampm.textContent = ap;
  ckTime.replaceChildren(hm, ...(ap ? [' ', ampm] : []));
  ckDate.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  el.clock.setAttribute('aria-label', `${timeFmt.format(now)}, ${now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}. Open the desk clock`);
};
// Tick on the minute, so the clock never runs up to a few seconds behind.
let clockTimer = 0;
function clockLoop() {
  updateClock();
  clearTimeout(clockTimer);
  clockTimer = setTimeout(clockLoop, 60_000 - (Date.now() % 60_000) + 50);
}
clockLoop();
document.addEventListener('visibilitychange', () => { if (!document.hidden) clockLoop(); }); // back from sleep or minimised

// ---------- Lock position ----------
// Locked, the window can't be dragged or resized, so it stays put on the second screen.
// "deep": a press anywhere in the top bar or the rail drags, even on a label or
// the empty space around things (a bare attribute only counts a press on the
// element itself, so dragging seemed to fail at random). Buttons still click, and the top
// bar's own buttons drag it too when you press and pull (drag-buttons.js).
export function applyDrag() {
  for (const n of [el.top, el.rail]) {
    if (locked) n.removeAttribute('data-tauri-drag-region');
    else n.setAttribute('data-tauri-drag-region', 'deep');
  }
}
dragByButtons(el.top, () => locked || fullscreen);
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


