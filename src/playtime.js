// Play time (1.5), kept only on this PC: seconds played per game per day, for
// the Launcher's Most played and Recently played order, the Play time card on
// My page and the dashboard. Settings › Gaming › Play time turns it off or clears it.
//
// launcher.js says when the game tracker sees a game start or stop (playSet). A
// 30-second tick adds the time since the last one, so a sleeping PC doesn't
// count. Saved at most once a minute in localStorage 'playLog' (shape in stats.js).

import { registerExtra } from './extras.js';
import { pref } from './notice.js';
import { esc, readJson } from './util.js';
import { dayKey, hrs, playSince, playWeek, spanFrom } from './stats.js';
import './recap.css';

registerExtra({ key: 'playOn', label: 'Keep play time', def: true, hint: 'How long you play each game, kept only on this PC. Sorts the Launcher page and fills the Play time card' });

const KEEP_DAYS = 400;
let log = readJson('playLog');
if (!log || !log.d || typeof log.d !== 'object') log = { d: {}, n: {}, l: {} };
log.n ??= {};
log.l ??= {};
// Time taken off by a clock that was put back, before 2.0.4.
for (const day of Object.values(log.d)) for (const k of Object.keys(day ?? {})) if (day[k] < 0) delete day[k];
let now = null;      // { name } while a game runs
let last = 0;
let dirty = false;
let savedAt = 0;
let keyOf = (name) => `~${name.toLowerCase()}`;

export const playOn = () => pref('playOn', true);
/** The live log, for the status fields and the cards. */
export const playData = () => log;
/** launcher.js: how a running game's name maps to its Launcher key (its path). */
export function setPlayKey(fn) { keyOf = fn; }

function add() {
  const t = Date.now();
  if (now && last && playOn()) {
    const sec = Math.max(0, Math.min(120, (t - last) / 1000)); // a sleeping PC doesn't count, nor does a clock put back
    const k = keyOf(now.name);
    const day = (log.d[dayKey(new Date(t))] ??= {});
    day[k] = (day[k] ?? 0) + sec;
    log.n[k] = now.name;
    log.l[k] = t;
    dirty = true;
  }
  last = t;
}
function save(force = false) {
  if (!dirty || (!force && Date.now() - savedAt < 60_000)) return;
  const cut = dayKey(new Date(Date.now() - KEEP_DAYS * 86_400_000));
  for (const k of Object.keys(log.d)) if (k < cut) delete log.d[k];
  const since = Date.now() - KEEP_DAYS * 86_400_000;
  for (const k of Object.keys(log.l)) if (log.l[k] < since) { delete log.l[k]; delete log.n[k]; }
  try { localStorage.setItem('playLog', JSON.stringify(log, (_k, v) => (typeof v === 'number' ? Math.round(v) : v))); } catch (e) { console.error('Play time', e); }
  dirty = false;
  savedAt = Date.now();
  window.dispatchEvent(new Event('aster:playtime'));
}

/** A game started (its tracker name) or stopped (null). */
export function playSet(name) {
  add();
  if (name && playOn()) log.l[keyOf(name)] = Date.now(); // Recently played moves it up straight away
  now = name ? { name } : null;
  if (!name) save(true);
}
setInterval(() => { add(); save(); }, 30_000);
window.addEventListener('pagehide', () => { add(); save(true); });

export function playClear() {
  log = { d: {}, n: {}, l: {} };
  localStorage.removeItem('playLog');
  dirty = false;
  window.dispatchEvent(new Event('aster:playtime'));
}

// ---------- The Launcher's order ----------
const SORTS = [['recent', 'Recently played'], ['most', 'Most played'], ['az', 'A to Z']];
// A to Z was the only order before 1.5, so it stays the default.
const gameSort = () => (SORTS.some(([k]) => k === localStorage.getItem('gamesSort')) ? localStorage.getItem('gamesSort') : 'az');

// A game's time may be under its path, or under its name if the library wasn't loaded when it ran.
// Each only once: the name and the folder are often the same.
const keys = (g) => [...new Set([g.path, `~${g.name.toLowerCase()}`, `~${(g.folder ?? '').toLowerCase()}`])];

/** What each of these games' tiles says about this week: [game, "Played 42 minutes this week" or '']. */
export function playedThisWeek(list) {
  const per = playOn() ? playSince(log, dayKey(spanFrom('week'))) : new Map();
  return new Map(list.map((g) => {
    const min = Math.round(keys(g).reduce((a, k) => a + (per.get(k) ?? 0), 0) / 60);
    return [g, min ? `Played ${min.toLocaleString()} ${min === 1 ? 'minute' : 'minutes'} this week` : ''];
  }));
}

/** The library in the chosen order (A to Z as found, otherwise by play time; unplayed games after, A to Z). */
export function sortGames(list) {
  const how = gameSort();
  if (how === 'az') return list;
  let val;
  if (how === 'most') {
    const per = playSince(log, '');
    val = (g) => keys(g).reduce((a, k) => a + (per.get(k) ?? 0), 0);
  } else {
    val = (g) => Math.max(0, ...keys(g).map((k) => log.l[k] ?? 0));
  }
  const v = new Map(list.map((g) => [g, val(g)]));
  return [...list].sort((a, b) => v.get(b) - v.get(a)); // stable, so ties stay A to Z
}

/** The order switch for the Games heading. `changed` redraws the grid. */
export function sortControl(changed) {
  const el = document.createElement('span');
  el.className = 'pt-sort';
  el.setAttribute('role', 'radiogroup');
  el.setAttribute('aria-label', 'Order games by');
  const draw = () => {
    el.innerHTML = SORTS.map(([k, n]) => `<button type="button" class="lr-b" role="radio" aria-checked="${k === gameSort()}" data-sort="${k}">${n}</button>`).join('');
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sort]');
    if (!b || b.dataset.sort === gameSort()) return;
    localStorage.setItem('gamesSort', b.dataset.sort);
    draw();
    el.querySelector(`[data-sort="${b.dataset.sort}"]`)?.focus({ preventScroll: true });
    changed();
  });
  draw();
  return el;
}

// ---------- The Play time card on My page ----------
export function playCardHtml(head) {
  if (!playOn()) return `${head('Play time', 'This week')}<p class="mp-wait">Play time is off (Settings › Gaming).</p>`;
  const w = playWeek(log, 5);
  if (w.sec < 60) return `${head('Play time', 'This week')}<p class="mp-wait">Nothing played yet this week. Aster counts the time while a game runs.</p>`;
  return `${head('Play time', 'This week')}<span class="mp-big2">${esc(hrs(w.sec))}</span>
    <ol class="lr-list">${w.games.map((g) => `<li><span class="lr-n">${esc(g.name)}</span><span class="lr-m">${esc(hrs(g.sec))}</span></li>`).join('')}</ol>`;
}
