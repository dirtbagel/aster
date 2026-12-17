// Listening history, kept only on this PC: minutes of music per hour of each
// day (for the heat map) and the first song played each day (for the morning
// card). Nothing is sent anywhere. Settings › Listening turns it off or clears it.
//
// main.js passes every media update to listenNote(); a 30-second tick adds the
// time played since the last one. It is saved at most once a minute.

import { esc, readJson } from './util.js';
import { pref } from './notice.js';

const KEEP_DAYS = 120;
let log = readJson('listenLog');
if (!log || typeof log !== 'object' || !log.days) log = { days: {}, first: null };
let playing = false;
let song = null;     // { title, artist }
let last = 0;        // when time was last added
let dirty = false;
let savedAt = 0;

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const listenOn = () => pref('listenOn', true);

function add() {
  const now = Date.now();
  if (playing && last && listenOn()) {
    const sec = Math.min(120, (now - last) / 1000); // a sleeping PC doesn't count
    const d = new Date(now);
    const k = dayKey(d);
    const row = (log.days[k] ??= new Array(24).fill(0));
    row[d.getHours()] = Math.round(row[d.getHours()] + sec);
    dirty = true;
  }
  last = now;
}
function save(force = false) {
  if (!dirty || (!force && Date.now() - savedAt < 60_000)) return;
  const cut = dayKey(new Date(Date.now() - KEEP_DAYS * 86_400_000));
  for (const k of Object.keys(log.days)) if (k < cut) delete log.days[k];
  localStorage.setItem('listenLog', JSON.stringify(log));
  dirty = false;
  savedAt = Date.now();
}

/** Every media update from main.js. */
export function listenNote(s) {
  add();
  playing = Boolean(s?.active && s.playing);
  song = s?.title ? { title: s.title, artist: s.artist || s.activeName || '' } : null;
  if (playing && song && listenOn() && log.first?.date !== dayKey()) {
    log.first = { date: dayKey(), ...song, at: Date.now() };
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
  localStorage.removeItem('listenLog');
  dirty = false;
  window.dispatchEvent(new Event('aster:listen'));
}

// ---------- Heat map ----------
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hourName = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
function hrs(sec) {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${(m / 60).toFixed(m < 600 ? 1 : 0)} h`;
}

/** Minutes per weekday (Mon first) and hour over the last `weeks` weeks. */
export function heatGrid(weeks = pref('heatWeeks', 4)) {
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

/** The heat map: 7 rows of 24 cells, darker to brighter with more listening. */
export function heatHtml(weeks = pref('heatWeeks', 4)) {
  if (!listenOn()) return '<p class="mp-wait">Listening history is off (Settings › Listening).</p>';
  const { grid, total } = heatGrid(weeks);
  if (total < 60) return '<p class="mp-wait">Play some music and your listening pattern shows up here.</p>';
  let max = 0, top = null;
  grid.forEach((row, d) => row.forEach((s, h) => { if (s > max) { max = s; top = { d, h }; } }));
  const cells = grid.map((row, d) => `<span class="hm-day">${DAYS[d]}</span>${row.map((s, h) => {
    const lv = s ? Math.max(1, Math.ceil((s / max) * 4)) : 0;
    return `<i class="hm-c hm-${lv}" title="${DAYS[d]} ${esc(hourName(h))}: ${esc(hrs(s))}"></i>`;
  }).join('')}`).join('');
  const ticks = [0, 6, 12, 18].map((h) => `<span style="grid-column:${h + 2}">${esc(hourName(h))}</span>`).join('');
  return `<div class="hm" role="img" aria-label="Listening by day and hour. Most on ${DAYS[top.d]} around ${esc(hourName(top.h))}.">${cells}<span></span>${ticks}</div>
    <span class="mp-s">${esc(hrs(total))} in ${weeks} weeks · most on ${DAYS[top.d]}s around ${esc(hourName(top.h))}</span>`;
}
