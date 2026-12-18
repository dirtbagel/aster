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

const START_WAIT = 20_000;          // let the first paint and start-up work settle
const EVERY = 12 * 60 * 60_000;     // then twice a day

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
async function check(atStart) {
  if (installing || document.hidden) return;
  const u = await checkForUpdate().catch(() => null);
  if (!u?.available) return;
  if (!u.canInstall) return; // this copy can't install it: Settings › About says where to get it
  if (atStart && autoUpdate) {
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
  setTimeout(() => check(true), START_WAIT);
  setInterval(() => check(false), EVERY);
}
