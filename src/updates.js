// Updates (update.rs does the work): Aster looks for a newer tagged version
// shortly after it starts and then twice a day. With "Update automatically"
// on (Settings › About, the default), one found at start-up installs right away,
// before you've settled in; one found later waits for you as a small notice, so
// Aster never restarts in the middle of a song. Click it, or Settings › About ›
// Update now, to install. Aster closes, a small progress bar shows, and Aster
// opens again on the new version.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { notice } from './notice.js';
import { toast } from './util.js';
import { snap } from './state.js';
import { isGaming } from './launcher.js';
import { focusRunning } from './focus.js';

const START_WAIT = 20_000;          // let the first paint and start-up work settle
const EVERY = 12 * 60 * 60_000;     // then twice a day
// No answer (the internet is often not there yet when a PC starts): ask again after each of these.
const AGAIN = [2, 10, 30, 60].map((m) => m * 60_000);

export let autoUpdate = localStorage.getItem('autoUpdate') !== '0';
export function setAutoUpdate(on) { autoUpdate = on; localStorage.setItem('autoUpdate', on ? '1' : '0'); }

/** The last check: { available, version, notes, canInstall } or null. */
export let found = null;
/** True from the moment an install starts (the app is about to close). */
export let installing = false;
let progress = null; // 0 to 1 while downloading
let closeNotice = () => {}; // the "is ready" notice, if one is showing
const watchers = new Set();
/** Call fn whenever the update state changes (Settings › About redraws). */
export function onUpdateChange(fn) { watchers.add(fn); return () => watchers.delete(fn); }
const changed = () => watchers.forEach((fn) => fn());
export const updateProgress = () => progress;

listen('update-progress', (e) => { progress = e.payload?.share ?? null; changed(); }).catch(() => {});

export async function checkForUpdate() {
  found = await invoke('update_check');
  changed();
  return found;
}

export async function installUpdate() {
  if (installing) return;
  installing = true;
  progress = null;
  closeNotice();
  changed();
  // Save open notes and anything else waiting to be written: Aster closes next.
  window.dispatchEvent(new Event('pagehide'));
  try {
    await invoke('update_install');
  } catch (e) {
    toast(String(e));
  } finally {
    // Only reached when the install didn't go ahead (on Windows, a successful
    // install closes Aster before this runs).
    installing = false;
    progress = null;
    changed();
  }
}

let told = ''; // the version the notice was last shown for, this session
let tries = 0;
let retry = 0;
let atStart = true; // no check since Aster started has had an answer yet
let waiting = false; // a check is due as soon as Aster is on screen again
async function check() {
  if (installing) return;
  if (document.hidden) { waiting = true; return; }
  waiting = false;
  clearTimeout(retry);
  const first = atStart;
  const late = first && performance.now() > START_WAIT * 2;
  let u;
  try { u = await checkForUpdate(); } catch {
    if (tries < AGAIN.length) retry = setTimeout(check, AGAIN[tries++]);
    return;
  }
  atStart = false;
  tries = 0;
  if (!u?.available || installing) return;
  if (!u.canInstall) return; // this copy can't install it: Settings › About says where to get it
  // The start-up check, had later than usual: only while there is nothing to interrupt.
  const typing = document.activeElement?.matches?.('input, textarea');
  const busy = late && (snap?.playing || isGaming() || focusRunning() || typing);
  if (first && autoUpdate && !busy) {
    toast(`Updating to Aster ${u.version}…`);
    return installUpdate();
  }
  if (told === u.version) return;
  told = u.version;
  closeNotice = notice({
    id: 'update', kind: 'update', label: 'Update', ms: 60_000,
    title: `Aster ${u.version} is ready`,
    lines: ['Click to install it. Aster restarts in a few seconds.'],
    onOpen: installUpdate,
  });
}

export function initUpdates() {
  setTimeout(check, START_WAIT);
  setInterval(check, EVERY);
  document.addEventListener('visibilitychange', () => { if (waiting && !document.hidden) setTimeout(check, 2000); });
}
