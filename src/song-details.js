// When a song's details are looked up (2.1). Aster waits until a song has played for 5 seconds, so
// skipping through songs asks nobody anything; time paused doesn't count. Then 'aster:settled' says
// so, once per song, and song info (songinfo.js) and Song mood (song-mood.js) ask Windows' side,
// which remembers the answers and asks each service only once (src-tauri/src/info.rs, info/kept.rs).
// While Aster is hidden or a game runs it holds back, and catches up if the song is still on after.

import { invoke } from '@tauri-apps/api/core';
import { extra, registerExtra } from './extras.js';
import { isGaming } from './launcher.js';
import { snap } from './state.js';

registerExtra({ key: 'songDetails', label: 'Look up songs as they play', def: true,
  hint: 'Credits, tempo, key and feel, ready before you turn the cover over. Aster asks MusicBrainz and ReccoBeats once a song has played for 5 seconds, never while it’s hidden or a game runs, and never for a browser’s videos. Off: only when you turn the cover over' });
registerExtra({ key: 'songKeep', label: 'Remember them for', def: 30, choices: [[1, '1 day'], [7, '7 days'], [14, '14 days'], [30, '30 days']],
  hint: 'A song heard again needs no lookup. Kept on this PC, about half a kilobyte a song' });

const WAIT = 5000;
const nameOf = (s) => (s?.active && s.title ? `${s.title}|${s.artist ?? ''}` : null);
let song = null, played = 0, since = 0, timer = 0, ripe = false, told = false;

/** Whether the song that is on has played long enough to be looked up. */
export const settled = () => told && song === nameOf(snap);

function tell() {
  if (!ripe || told || document.hidden || isGaming()) return;
  told = true;
  window.dispatchEvent(new Event('aster:settled'));
}
window.addEventListener('aster:media', () => {
  const now = performance.now(), name = nameOf(snap);
  if (since) played += now - since;
  since = 0;
  clearTimeout(timer);
  if (name !== song) { song = name; played = 0; ripe = told = false; }
  if (!song || ripe || !snap.playing) return;
  since = now;
  timer = setTimeout(() => { since = 0; ripe = true; tell(); }, Math.max(0, WAIT - played));
});
document.addEventListener('visibilitychange', tell);
window.addEventListener('aster:game', tell);

/** Forgets every song looked up. */
export const detailsClear = () => invoke('song_details_clear').then(() => { window.dispatchEvent(new Event('aster:details-clear')); });
const keep = () => invoke('song_details_keep', { days: Number(extra('songKeep')) || 30 }).catch(() => {});
window.addEventListener('aster:extras', (e) => { if (e.detail?.key === 'songKeep') keep(); });
keep();
