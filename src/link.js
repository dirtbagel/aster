// The phone link (1.7): Aster on your phone over home Wi-Fi. The listening is done by Aster Link,
// a separate program that only runs while the switch in Settings › Shortcuts and devices › Phone link is on
// (src-tauri/src/link.rs). This file keeps the page's side: the link's state for Settings and the
// top bar, what phones are sent (the song, the cover, the look) while a phone wants it, and
// phones' commands and questions, answered from what Aster already has. Phones never fetch
// anything themselves. Settings rows are in link-settings.js; the top bar and alert in link-ui.js.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { nowPlaying, onStatus } from './commands.js';
import { shrink } from './control.js';
import { theme, dull, breathOn, vizGradient, vizIntensity } from './state.js';
import { el, calm } from './dom.js';
import { extra } from './extras.js';
import { isGaming } from './launcher.js';
import { clockPrefs } from './clock-faces.js';
import { moodNow } from './song-mood.js';
import { coreClasses } from './theme-editor.js';
import { answer, initLinkCalls } from './link-calls.js';
import { readJson, toast } from './util.js';

export let link = { installed: false, bundled: false, on: false, running: false, paused: false, busy: false, port: null, url: null, code: null, codeLeft: 0, qr: null, connected: [], ruleLeft: false, error: null };
const fns = new Set();
/** Calls fn whenever the link's state changes; returns a function that stops it. */
export function onLink(fn) { fns.add(fn); return () => fns.delete(fn); }
const changed = () => { for (const f of fns) f(link); };
const set = (s) => { if (s && JSON.stringify(s) !== JSON.stringify(link)) { link = s; changed(); } };
export const refreshLink = async () => set(await invoke('link_state').catch(() => null));
export const errText = (e) => (typeof e === 'string' ? e : e?.message || 'That didn’t work just now.');

// ---------- Phone settings (Settings › Shortcuts and devices › Phone link › Phone) ----------
// Kept on the PC like every other setting; phones get them in the look.
export const phoneFx = () => localStorage.getItem('phoneFx') !== '0';
export const phoneFps = () => (['15', '30', '60'].includes(localStorage.getItem('phoneFps')) ? Number(localStorage.getItem('phoneFps')) : 30);
// Off by default: the link stays up while you play.
export const offWhileGaming = () => localStorage.getItem('linkGameOff') === '1';
export function setPhonePref(key, value) {
  localStorage.setItem(key, value);
  lastLook = '';
  if (key === 'linkGameOff') gamePause();
}

// ---------- Switching ----------
/** The switch in Settings. The only place that can turn the link on. */
export async function switchLink(on) {
  try {
    set(await invoke('link_switch', { on }));
    if (on) gamePause();
  } catch (e) { toast(errText(e)); await refreshLink(); }
}
/** Off and Disconnect all, for the top bar panel (the commands go through commands.js). */
export async function linkOff() {
  try { await invoke('link_off'); } catch (e) { toast(errText(e)); }
  await refreshLink();
}
export async function linkReset() {
  await invoke('link_reset').catch((e) => toast(errText(e)));
  toast('Every phone was disconnected and forgotten. A new code is showing.');
  await refreshLink();
}

// ---------- What phones are sent ----------
let want = {}; // topic → phones that want it
let stopStatus = null;
let lastCover = '';
let lastArt = '';
let lastLook = '';
let lookTimer = 0;

const push = (topic, msg) => invoke('link_push', { topic, msg }).catch(() => {});

async function pushCover() {
  if (!want.status) return;
  const src = lastArt;
  const png = src ? await shrink(src) : ''; // no picture: the last song's goes
  if (png == null || (src && !png) || src !== lastArt || png === lastCover || !want.status) return;
  lastCover = png;
  push('status', { type: 'cover', dataUrl: png });
}

/** The look: Aster's colours (from the album, a theme or a game), theme, Dull mode, glass and
 * corners (as #app's classes), effects, the living background's sky, Song mood, the clock face
 * and My page's card order. */
function lookMsg() {
  const css = el.app.style;
  const vars = {};
  for (const k of ['bg', 'c1', 'c2', 'c3', 'accent', 'on-accent', 'dim', 'my-accent', 'my-on-accent']) vars[k] = css.getPropertyValue(`--${k}`).trim();
  const fx = {};
  for (const k of ['livingBg', 'livingWx', 'coverMotion', 'songMood', 'beatAura', 'smoothChange']) fx[k] = extra(k) ?? null;
  const sky = document.querySelector('.sky-tint');
  const m = moodNow();
  const { face, hours, date, secs, smooth, song } = clockPrefs();
  return {
    type: 'look', theme, dull, calm: calm.matches, gaming: isGaming(),
    // The phone page is always in Aster Core, whichever style this window wears.
    classes: [...new Set([...el.app.classList, ...coreClasses(), theme === 'light' ? 'theme-light' : ''])].filter((c) => c && !c.startsWith('page-')),
    vars, fx, breath: breathOn,
    sky: sky && !sky.hidden ? { phase: sky.dataset.sky || '', wx: sky.dataset.wx || '' } : null,
    // Song mood eased on the PC; rounded so a look only goes out when it moved enough to see.
    mood: { on: m.on, live: Math.round(m.live * 20) / 20, bright: Math.round(m.bright * 20) / 20 },
    clock: { face, hours, date, secs, smooth, song },
    // My page's card order (names only), so the phone's My page follows it.
    mine: (Array.isArray(readJson('myCards')) ? readJson('myCards') : []).filter((id) => typeof id === 'string' && /^[a-z-]{1,20}$/.test(id)),
    viz: { style: localStorage.getItem('vizStyle') || 'bars', on: localStorage.getItem('viz') !== '0', grad: vizGradient, int: vizIntensity },
    phone: { effects: phoneFx(), fps: phoneFps() },
  };
}
// The look changes rarely; while a phone shows it, it's compared every two seconds and sent on a
// change. While a game runs the phone gets only the song and the controls, so the look waits.
function pushLook() {
  if (isGaming() || el.app.classList.contains('tinting')) return; // colours on their way: the next look has them
  const j = JSON.stringify(lookMsg());
  if (j !== lastLook) { lastLook = j; push('look', JSON.parse(j)); }
}

function wantChanged(topics) {
  want = topics ?? {};
  if (want.status && !stopStatus) {
    lastCover = null;
    stopStatus = onStatus((s) => push('status', { type: 'status', nowPlaying: s }));
    push('status', { type: 'status', nowPlaying: nowPlaying() });
    pushCover();
  } else if (!want.status && stopStatus) { stopStatus(); stopStatus = null; }
  clearInterval(lookTimer);
  lookTimer = 0;
  if (want.look) { lastLook = ''; pushLook(); lookTimer = setInterval(pushLook, 2000); }
}

// ---------- Games ----------
// Phones are told a game started (they show only the song and controls then), and with
// "Phone link off while gaming" Aster Link closes for the game and opens again after.
let gaming = false;
function gamePause() {
  invoke('link_gaming', { on: gaming }).catch(() => {});
  invoke('link_pause', { paused: gaming && offWhileGaming() }).catch(() => {});
}

/** Called once at start. */
export async function initLink() {
  await listen('link-state', (e) => set(e.payload));
  await listen('link-want', (e) => wantChanged(e.payload));
  await listen('link-call', (e) => answer(e.payload, lookMsg));
  await listen('link-paired', (e) => toast(`${e.payload?.name || 'A phone'} is paired.`));
  await listen('link-error', (e) => toast(e.payload?.reason || 'The phone link stopped.'));
  await listen('art', (e) => { lastArt = e.payload?.dataUrl || ''; pushCover(); });
  await listen('game', (e) => {
    const now = Boolean(e.payload);
    if (now === gaming) return;
    gaming = now;
    gamePause(); // also while the link is off, so a game that ended isn't remembered as running
  });
  gaming = isGaming();
  if (gaming) gamePause();
  await initLinkCalls();
  await refreshLink();
}
