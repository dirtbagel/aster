// Listening history, kept only on this PC: minutes of music per hour of each
// day (for the heat map), the first song played each day (for the morning
// card) and, from 1.5, seconds per song (for the Listening recap card). Nothing
// is sent anywhere. Settings › Music › Listening history turns it off or clears it.
//
// Only apps made for music count (2.3): not browsers, Discord, or video and game players.
//
// player.js passes every media update to listenNote(); a 30-second tick adds the
// time played since the last one. It is saved at most once a minute.

import { esc, readJson } from './util.js';
import { pref } from './notice.js';
import { dayKey, hrs, monthKey } from './stats.js';

export { dayKey };
const KEEP_DAYS = 120;
const SONG_DAYS = 40;     // songs per day this long, then per month
const SONG_MONTHS = 13;   // and the months this long
let log = readJson('listenLog');
if (!log || typeof log !== 'object' || !log.days) log = { days: {}, first: null };
let songs = readJson('listenSongs');
// typeof null is 'object' too, and a bad row would stop the app starting, so check each part.
if (!songs || !Array.isArray(songs.s) || !songs.s.every(Array.isArray) || !songs.d || typeof songs.d !== 'object') songs = { s: [], d: {} };
// Time taken off by a clock that was put back, before 2.0.4.
for (const row of Object.values(log.days)) if (Array.isArray(row)) row.forEach((v, h) => { if (v < 0) row[h] = 0; });
for (const map of Object.values(songs.d)) for (const id of Object.keys(map ?? {})) if (map[id] < 0) delete map[id];
let ids = new Map(songs.s.map((t, i) => [t.join('\u0001'), i]));
let playing = false;
let song = null;     // { title, artist, album }
let last = 0;        // when time was last added
let dirty = false;
let savedAt = 0;
let prunedOn = '';

export const listenOn = () => pref('listenOn', true);
/** The live logs (newer than what's saved by up to a minute), for the recap. */
export const listenData = () => ({ days: log.days, songs });

function songId(t) {
  const row = [t.title.slice(0, 200), t.artist.slice(0, 120), (t.album ?? '').slice(0, 200)];
  const k = row.join('\u0001');
  let id = ids.get(k);
  if (id == null) { id = songs.s.push(row) - 1; ids.set(k, id); }
  return id;
}

function add() {
  const now = Date.now();
  if (playing && last && listenOn()) {
    const sec = Math.max(0, Math.min(120, (now - last) / 1000)); // a sleeping PC doesn't count, nor does a clock put back
    const d = new Date(now);
    const k = dayKey(d);
    const row = (log.days[k] ??= new Array(24).fill(0));
    // Kept as fractions while running (updates can come more than once a second); rounded when saved.
    row[d.getHours()] += sec;
    if (song) {
      const map = (songs.d[k] ??= {});
      const id = songId(song);
      map[id] = (map[id] ?? 0) + sec;
    }
    dirty = true;
  }
  last = now;
}
function save(force = false) {
  if (!dirty || (!force && Date.now() - savedAt < 60_000)) return;
  const cut = dayKey(new Date(Date.now() - KEEP_DAYS * 86_400_000));
  for (const k of Object.keys(log.days)) if (k < cut) delete log.days[k];
  if (prunedOn !== dayKey()) { pruneSongs(); prunedOn = dayKey(); }
  const whole = (_k, v) => (typeof v === 'number' ? Math.round(v) : v);
  try {
    localStorage.setItem('listenLog', JSON.stringify(log, whole));
    localStorage.setItem('listenSongs', JSON.stringify(songs, whole));
  } catch (e) { console.error('Listening history', e); }
  dirty = false;
  savedAt = Date.now();
}

// Once a day: fold old days into their month, drop months past 13, and drop
// songs nobody counts any more (renumbering the rest so the table stays small).
function pruneSongs() {
  const now = new Date();
  const dayCut = dayKey(new Date(Date.now() - SONG_DAYS * 86_400_000));
  const monthCut = monthKey(new Date(now.getFullYear(), now.getMonth() - SONG_MONTHS + 1, 1));
  for (const k of Object.keys(songs.d)) {
    if (k.length === 10 && k < dayCut) {
      const m = (songs.d[k.slice(0, 7)] ??= {});
      for (const [id, sec] of Object.entries(songs.d[k])) m[id] = (m[id] ?? 0) + sec;
      delete songs.d[k];
    }
  }
  for (const k of Object.keys(songs.d)) if (k.length === 7 && k < monthCut) delete songs.d[k];
  const used = new Set(Object.values(songs.d).flatMap((m) => Object.keys(m).map(Number)));
  if (used.size === songs.s.length) return;
  const remap = new Map();
  const table = [];
  songs.s.forEach((t, i) => { if (used.has(i)) { remap.set(i, table.length); table.push(t); } });
  for (const k of Object.keys(songs.d)) {
    const m = {};
    for (const [id, sec] of Object.entries(songs.d[k])) if (remap.has(Number(id))) m[remap.get(Number(id))] = sec;
    songs.d[k] = m;
  }
  songs.s = table;
  ids = new Map(table.map((t, i) => [t.join('\u0001'), i]));
}

// The apps whose playing counts as listening, by the names they are shown under
// (src-tauri/src/players.rs; an app it doesn't know goes by its program's name).
const MUSIC_APPS = new Set([
  'spotify', 'apple music', 'itunes', 'tidal', 'deezer', 'amazon music', 'qobuz', 'pandora', 'soundcloud', 'youtube music', 'youtube-music',
  'foobar2000', 'musicbee', 'winamp', 'aimp', 'mediamonkey', 'plexamp', 'cider', 'roon',
]);
export const isMusicApp = (name) => MUSIC_APPS.has(String(name ?? '').trim().toLowerCase());

/** Every media update from player.js. */
export function listenNote(s) {
  add();
  const music = isMusicApp(s?.activeName);
  playing = Boolean(music && s.active && s.playing);
  song = music && s.title ? { title: s.title, artist: s.artist || s.activeName || '', album: s.album && s.album !== s.title ? s.album : '' } : null;
  if (playing && song && listenOn() && log.first?.date !== dayKey()) {
    log.first = { date: dayKey(), title: song.title, artist: song.artist, at: Date.now() };
    dirty = true;
    save(true);
    window.dispatchEvent(new Event('aster:first-song'));
  }
}
setInterval(() => { add(); save(); }, 30_000);
window.addEventListener('pagehide', () => { add(); save(true); });

/** Today's first song, or null. */
export const firstSong = () => (log.first?.date === dayKey() ? log.first : null);

export function listenClear() {
  log = { days: {}, first: null };
  songs = { s: [], d: {} };
  ids = new Map();
  localStorage.removeItem('listenLog');
  localStorage.removeItem('listenSongs');
  dirty = false;
  window.dispatchEvent(new Event('aster:listen'));
}

// ---------- Heat map ----------
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hourName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });

/** Minutes per weekday (Mon first) and hour over the last `weeks` weeks. */
function heatGrid(weeks = pref('heatWeeks', 4)) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const cut = dayKey(new Date(Date.now() - weeks * 7 * 86_400_000));
  let total = 0;
  for (const [k, row] of Object.entries(log.days)) {
    if (k <= cut) continue;
    const wd = (new Date(`${k}T12:00`).getDay() + 6) % 7;
    row.forEach((s, h) => { grid[wd][h] += s; total += s; });
  }
  return { grid, total };
}

/** The heat map (7 rows of 24 cells, darker to brighter with more listening) and when you listen
    most, or why there is none: { map, most } or { none }. */
export function heatMap(weeks = pref('heatWeeks', 4)) {
  if (!listenOn()) return { none: 'Listening history is off (Settings › Music › Listening history).' };
  const { grid, total } = heatGrid(weeks);
  if (total < 60) return { none: 'Play something in a music app, such as Spotify, and your listening pattern shows up here.' };
  let max = 0, top = null;
  grid.forEach((row, d) => row.forEach((s, h) => { if (s > max) { max = s; top = { d, h }; } }));
  const cells = grid.map((row, d) => `<span class="hm-day">${DAYS[d]}</span>${row.map((s, h) => {
    const lv = s ? Math.max(1, Math.ceil((s / max) * 4)) : 0;
    return `<i class="hm-c hm-${lv}" title="${DAYS[d]} ${esc(hourName(h))}: ${esc(hrs(s))}"></i>`;
  }).join('')}`).join('');
  const ticks = [0, 6, 12, 18].map((h) => `<span style="grid-column:${h + 2}">${esc(hourName(h))}</span>`).join('');
  const most = `most on ${DAYS[top.d]}s around ${esc(hourName(top.h))}`;
  return { weeks, total, most, map: `<div class="hm" role="img" aria-label="Listening by day and hour, ${most}.">${cells}<span></span>${ticks}</div>` };
}

/** My page's card. */
export function heatHtml() {
  const h = heatMap();
  return h.none ? `<p class="mp-wait">${h.none}</p>` : `${h.map}<span class="mp-s">${esc(hrs(h.total))} in ${h.weeks} weeks · ${h.most}</span>`;
}
