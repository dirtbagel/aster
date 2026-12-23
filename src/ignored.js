// Apps the player ignores (Settings › Music › Ignored apps), so a video in a browser doesn't take
// over from your music. They are kept by the name people see, and Windows' side does the ignoring
// (src-tauri/src/media.rs): an ignored app is never shown, listened to or counted.
//
// Windows only says which app plays, not which page of a browser, so a browser is ignored whole.
import { invoke } from '@tauri-apps/api/core';
import { snap } from './state.js';
import { readJson } from './util.js';

const MOST = 24; // apps remembered, so one that is closed now can still be picked
const names = (key) => { const l = readJson(key); return Array.isArray(l) ? l.filter((n) => n && typeof n === 'string') : []; };
let ignored = names('ignoredApps');
/** Browsers, by the names they are shown under (src-tauri/src/players.rs). */
const BROWSERS = ['Firefox', 'Chrome', 'Edge', 'Brave', 'Opera', 'Vivaldi', 'Browser'];
let met = names('playerApps');

const tell = () => invoke('media_command', { cmd: { type: 'ignore', names: ignored } }).catch(console.error);
tell(); // before main.js asks for the first song

export const isIgnored = (name) => ignored.includes(name);
export const ignoredApps = () => [...ignored];
/** Every app that has played something, and any that is ignored, by name. */
export const playerApps = () => [...new Set([...met, ...ignored.filter((n) => !BROWSERS.includes(n))])].sort((a, b) => a.localeCompare(b));

export const browsersIgnored = () => BROWSERS.every(isIgnored);
export const ignoreBrowsers = (on) => setIgnored(BROWSERS, on);

export function setIgnored(name, on) {
  const those = [name].flat();
  ignored = ignored.filter((n) => !those.includes(n));
  if (on) ignored.push(...those);
  localStorage.setItem('ignoredApps', JSON.stringify(ignored));
  tell();
}

window.addEventListener('aster:media', () => {
  const fresh = [...(snap?.sources ?? []).map((s) => s.name), ...(snap?.ignored ?? [])].filter((n) => n && !met.includes(n));
  if (!fresh.length) return;
  met = [...new Set([...fresh, ...met])].slice(0, MOST);
  localStorage.setItem('playerApps', JSON.stringify(met));
  window.dispatchEvent(new Event('aster:player-apps'));
});
