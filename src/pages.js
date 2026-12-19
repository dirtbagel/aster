// Pages: the side menu (rail), where the player sits on each page, and the clocks.
import { $, setText } from './util.js';
import { sysUpdate } from './pcstats.js';
import { weatherCheck } from './weather.js';
import { notesShown } from './notes.js';
import { newsShown } from './news.js';
import { worldShown } from './world.js';
import { mineShown } from './mypage.js';
import { launcherShown, renderGame } from './launcher.js';
import { searchOpen } from './search.js';
import { play } from './sounds.js';
import './window.js'; // runs before this module (load order: see main.js)
import { booted, flipped, mode, setModeState } from './state.js';
import { el } from './dom.js';
import { closeMenu, tick } from './player.js';
import { closePlaylists } from './spotify.js';
import { renderSettings } from './settings.js';
import { setFlipped } from './songinfo.js';
import { vizUpdate } from './visualizer.js';
import { applyDull } from './window.js';
import { railShown } from './sidebar.js';

// ---------- Pages ----------
// The side menu switches pages. Music shows the big player; on every other
// page the player docks underneath as a compact card.

const PAGES = ['music', 'weather', 'pc', 'launcher', 'notes', 'news', 'world', 'mine', 'settings'];
export const railBtns = [...el.rail.querySelectorAll('[data-page]')];
export const viewEls = { launcher: $('launcher'), thumb: $('np-thumb-img') };
export let page = PAGES.includes(localStorage.getItem('page')) ? localStorage.getItem('page') : 'music';

// The launcher's app picker, closed from places that run before it is set up.
function hidePicker() { const p = document.getElementById('app-picker'); if (p) p.hidden = true; }

// Where the player goes: big on the Music page; elsewhere a bar across the
// bottom of the window, or a mini player at the foot of the labelled menu.
const wideMenu = matchMedia('(min-width: 900px)');
const panelHome = { parent: el.panel.parentElement, next: el.panel.nextElementSibling };
const mineSlot = document.querySelector('.mp-player');
function placePlayer() {
  const where = page === 'music' ? 'page' : page === 'mine' ? 'mine' : wideMenu.matches ? 'rail' : 'bar';
  el.app.classList.toggle('bar-bottom', where === 'bar');
  el.app.classList.toggle('bar-rail', where === 'rail');
  el.app.classList.toggle('bar-mine', where === 'mine');
  const target = where === 'page' ? panelHome.parent : where === 'rail' ? el.rail : where === 'mine' ? mineSlot : el.app;
  if (el.panel.parentElement === target) return;
  closePlaylists();
  if (where === 'page') panelHome.parent.insertBefore(el.panel, panelHome.next);
  else if (where === 'rail') el.rail.append(el.panel);
  else if (where === 'mine') mineSlot.append(el.panel);
  else el.app.insertBefore(el.panel, $('app-picker'));
}
wideMenu.addEventListener('change', placePlayer);

// The new page fades up and its cards follow one after another (CSS: .pg-enter)
let enterTimer = 0;
let railInd = null; // the sliding page marker in the side menu
function enterAnim() {
  el.app.classList.remove('pg-enter');
  void el.app.offsetWidth;
  el.app.classList.add('pg-enter');
  clearTimeout(enterTimer);
  enterTimer = setTimeout(() => el.app.classList.remove('pg-enter'), 900);
}
window.addEventListener('aster:game', applyDull); // applyDull → ambienceUpdate sets .gaming

export function setPage(p) {
  p = PAGES.includes(p) ? p : 'music';
  const changed = p !== page;
  page = p;
  localStorage.setItem('page', p);
  if (changed) { hidePicker(); closeMenu(); closePlaylists(); if (booted) play('tap'); window.dispatchEvent(new Event('aster:page')); }
  setModeState(p === 'music' ? 1 : 3);
  for (const k of PAGES) el.app.classList.toggle(`page-${k}`, k === p);
  for (const k of [1, 3]) el.app.classList.toggle(`mode-${k}`, k === mode);
  el.app.classList.toggle('compact', mode !== 1);
  placePlayer();
  for (const b of railBtns) {
    const on = b.dataset.page === p;
    b.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  // The song info card belongs to the Music page.
  if (changed && p !== 'music' && flipped) setFlipped(false);
  if (p === 'settings') renderSettings();
  if (changed && booted && !el.app.classList.contains('gaming')) enterAnim();
  requestAnimationFrame(placeRailInd);
  if (p === 'launcher') launcherShown();
  if (p === 'notes') notesShown();
  if (p === 'news') newsShown();
  if (p === 'world') worldShown();
  if (p === 'mine') mineShown();
  updateClocks();
  sysUpdate();
  weatherCheck();
  vizUpdate();
}
for (const b of railBtns) b.onclick = () => setPage(b.dataset.page);
// Buttons elsewhere that open a page (for example "Open Settings" on an empty state)
document.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) setPage(g.dataset.go); });
// Other modules ask for a page without importing this one (Settings › Sidebar, the logo)
window.addEventListener('aster:go', (e) => setPage(e.detail));
// One lit marker that slides to the active page instead of each item having its own
railInd = Object.assign(document.createElement('span'), { className: 'rail-ind' });
el.rail.append(railInd);
function placeRailInd() {
  const b = railInd && railBtns.find((x) => x.dataset.page === page);
  if (!b) return;
  railInd.style.transform = `translateY(${b.offsetTop + b.offsetHeight / 2 - 9}px)`;
  railInd.style.setProperty('--pc', getComputedStyle(b).getPropertyValue('--pc'));
}
window.addEventListener('resize', () => requestAnimationFrame(placeRailInd));
window.addEventListener('aster:rail', () => requestAnimationFrame(placeRailInd));
el.rail.addEventListener('scroll', () => requestAnimationFrame(placeRailInd), { passive: true });
document.addEventListener('keydown', (e) => {
  if (searchOpen() || e.target.closest('input, textarea, select, .menu, .setup, .keys-ov, .mp-sheet, [aria-modal="true"]') || e.ctrlKey || e.altKey || e.metaKey) return;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  if (!m) return;
  // 1–8 follow the sidebar's order (Settings › Sidebar); 9 is always Settings.
  const n = Number(m[1]);
  const p = n === 9 ? 'settings' : railShown()[n - 1];
  if (p) setPage(p);
});

// ---------- Clocks ----------
const hmFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
function updateClocks() {
  if (document.hidden) return;
  const now = new Date();
  const parts = hmFmt.formatToParts(now);
  const hm = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  const ampm = parts.find((p) => p.type === 'dayPeriod')?.value ?? '';
  const day = now.toLocaleDateString([], { weekday: 'long' });
  const date = `${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}/${now.getFullYear()}`;
  for (const n of document.querySelectorAll('.t-hm')) setText(n, hm);
  for (const n of document.querySelectorAll('.t-ampm')) setText(n, ampm);
  for (const n of document.querySelectorAll('.t-day')) setText(n, day);
  for (const n of document.querySelectorAll('.t-date')) setText(n, date);
  renderGame();
}
setInterval(updateClocks, 5_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { updateClocks(); tick(); } });

