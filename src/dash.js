// Dashboard mode (1.2): a small window with the player and the panels you pick,
// in one of three layouts (dashcfg.js). It replaced the mini player.
// - The player listens to the same events as the main window, and asks it for
//   the current song, cover and look when it opens (gaming.js answers).
// - The forecast and any weather alert come from the main window (dashboard.js).
// - PC readings come straight from Aster's stats worker (sys.rs), which runs
//   while this window is open. The focus timer, this week's music and play time are
//   read from the store both windows share (dash-panels.js).
// Cheap by design: a panel is touched only when what it says changes, and nothing
// moves while a game runs.

import { fitTitle, styleDull } from './style.js';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import './overlay.css';
import './dash.css';
import './native.js';

import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { safeListen } from './listen.js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DEFAULT_PALETTE, smallCover } from './color.js';
import { colourEase } from './colour-ease.js';
import { capLoops } from './loops.js';
import { LAYOUTS, dashLayout, dashOnTop, dashPanels, isPluginPanel, setDashOnTop } from './dashcfg.js';
import { DRAW, deg } from './dash-panels.js';
import { initChooser } from './dash-chooser.js';
import { $, mk, setText } from './util.js';
import { clearPluginPanels, fillPluginPanel, loadDashPlugins, setPluginLook } from './dash-plugins.js';
import { initDesk } from './dash-desk.js';
import { dragByButtons } from './drag-buttons.js';

const root = $('dash');
const grid = $('db-grid');
const win = getCurrentWindow();
const send = (type) => invoke('media_command', { cmd: { type } }).catch(console.error);

// ---------- Player ----------
let snap = null;
let palette = DEFAULT_PALETTE;
let mood = null;
let shared = null; // the main window's colours as they are now: the album's, or your theme's
let artKey = null;

const paintColours = colourEase(root);
capLoops();
function paint() {
  const p = shared ?? (mood ? { ...palette, ...mood } : palette);
  const { c1, c2, c3, accent } = p;
  paintColours({ c1, c2, c3, accent, 'on-accent': p.onAccent }, root.classList.contains('dull'));
}
function render(s) {
  snap = s;
  const has = Boolean(s?.active && s.title);
  setText($('db-title'), has ? s.title : 'Nothing playing');
  fitTitle($('db-title'), $('db-title').textContent, 13);
  setText($('db-artist'), has ? s.artist || s.activeName || '' : 'Play something');
  root.classList.toggle('db-idle', !has);
  root.classList.toggle('playing', Boolean(has && s.playing));
  desk.refresh();
  $('db-play').setAttribute('aria-label', s?.playing ? 'Pause' : 'Play');
  $('db-play').disabled = !s?.canPlayPause;
  $('db-prev').disabled = !s?.canPrev;
  $('db-next').disabled = !s?.canNext;
  progress();
}
async function showArt(a) {
  artKey = a?.trackKey ?? null;
  const img = $('db-img');
  if (!a?.dataUrl) { img.removeAttribute('src'); root.classList.remove('has-art'); palette = DEFAULT_PALETTE; paint(); return; }
  try {
    const c = await smallCover(a.dataUrl, a.coverInside);
    if (artKey !== a.trackKey) return;
    palette = c.palette;
    img.src = c.picture;
    root.classList.add('has-art');
    paint();
  } catch { /* keep the last look */ }
}
function setLook(l) {
  root.classList.toggle('dull', Boolean(l?.dull));
  styleDull(Boolean(l?.dull));
  setPluginLook({ dull: Boolean(l?.dull) });
  mood = l?.mood ?? null;
  shared = l?.palette ?? null;
  paint();
}
function progress() {
  const fill = $('db-fill');
  if (!snap?.durationMs) { fill.style.transform = 'scaleX(0)'; return; }
  const pos = snap.playing ? snap.positionMs + (Date.now() - snap.updatedAtMs) * (snap.rate ?? 1) : snap.positionMs;
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, pos / snap.durationMs)).toFixed(4)})`;
}
$('db-play').onclick = () => send('playPause');
$('db-prev').onclick = () => send('previous');
$('db-next').onclick = () => send('next');

// ---------- Window ----------
const back = () => invoke('dash_close').catch(console.error);
$('db-close').onclick = back; // its X goes back to full Aster; Aster's own X quits
$('db-pin').onclick = () => setDashOnTop(!dashOnTop());
$('db-edit').onclick = () => chooser.toggle();
document.addEventListener('keydown', (e) => {
  if (e.repeat && (e.code === 'Escape' || e.code === 'F11')) { e.preventDefault(); return; } // held down: once is enough
  if (e.code === 'Escape') { e.preventDefault(); if (chooser.isOpen()) chooser.toggle(false); else if (!desk.leaveFull()) back(); return; }
  if (e.code === 'F11' && dashLayout() === 'desk') { e.preventDefault(); desk.pick('full'); return; }
  if (e.target.closest?.('input, textarea')) return;
  if (e.code === 'Space' && !e.target.closest?.('button')) { e.preventDefault(); if (!e.repeat) send('playPause'); }
  if (e.code === 'KeyM' && !chooser.isOpen() && !e.repeat && !e.ctrlKey && !e.altKey) back();
});
dragByButtons(root.querySelector('.db-bar'));
root.addEventListener('contextmenu', (e) => { e.preventDefault(); chooser.toggle(true); });

// Remember where it was left, in logical pixels (the main window opens it there next time).
let moveTimer = 0;
win.onMoved(({ payload }) => {
  if (root.classList.contains('db-full')) return; // a full-screen Desk clock sits at the screen's corner, not where you left it
  clearTimeout(moveTimer);
  moveTimer = setTimeout(async () => {
    const s = await win.scaleFactor().catch(() => 1);
    localStorage.setItem('dashX', String(Math.round(payload.x / s)));
    localStorage.setItem('dashY', String(Math.round(payload.y / s)));
  }, 400);
}).catch(() => {});

// ---------- Layout and panels ----------
const side = $('db-side');
let layout = '';
let standing = ''; // the panels on screen, and how they're set out
function arrange() {
  const L = dashLayout();
  const first = !layout;
  const changed = L !== layout;
  if (changed) {
    layout = L;
    root.dataset.layout = L;
    if (!first) {
      // Cross-fade into the new layout (dash.css; skipped with reduced motion or a game)
      grid.classList.remove('db-swap');
      void grid.offsetWidth;
      grid.classList.add('db-swap');
    }
  }
  // Leaving full screen puts back the size the window had before it, so the new layout's size
  // has to come after that.
  desk.show(L === 'desk').then(() => {
    if (changed && !first && L === layout) invoke('dash_size', { w: LAYOUTS[L].w, h: LAYOUTS[L].h }).catch(console.error);
  });
  const on = dashOnTop();
  $('db-pin').setAttribute('aria-pressed', String(on));
  invoke('window_pin', { on }).catch(() => {}); // seen.rs: keeps it on top while pinned
  const want = dashPanels();
  const key = `${L === 'two'} ${want.map((p) => p.id)}`;
  if (key !== standing) {
    standing = key;
    clearPluginPanels();
    said.clear();
    side.replaceChildren(...lines(want, L === 'two').map((line) => {
      const row = mk('div', 'db-line');
      row.append(...line.map(panel));
      return row;
    }));
    drawAll();
  }
  chooser.sync();
}

/** Two rows: Today and Your PC head a row each and the small ones fill up after them. */
function lines(list, two) {
  if (!two) return list.length ? [list] : [];
  const out = [[], []];
  for (const p of list) out[p.big ? (out[0].length ? 1 : 0) : (out[1].length < out[0].length ? 1 : 0)].push(p);
  return out.filter((l) => l.length);
}
function panel({ id, big }) {
  const p = mk('section', `db-panel dp-${isPluginPanel(id) ? 'plugin' : id}${big ? ' big' : ''}`);
  p.dataset.panel = id;
  if (isPluginPanel(id)) fillPluginPanel(p, id);
  return p;
}

// Settings › Pages and dashboard › Dashboard and this window's own chooser both change it.
await safeListen('dash-config', async () => { await loadDashPlugins(); arrange(); });

// ---------- Panels ----------
let day = null;   // from the main window: forecast and alert
let sys = null;   // from the stats worker
const desk = initDesk({ root, snap: () => snap, day: () => day, deg });
const chooser = initChooser({ root, grid, desk, closed: () => $('db-edit').focus({ preventScroll: true }) });

const said = new Map(); // what each panel says now
function draw(id) {
  const p = side.querySelector(`[data-panel="${id}"]`);
  if (!p) return;
  const html = DRAW[id]({ day, sys });
  if (said.get(id) === html) return;
  said.set(id, html);
  p.innerHTML = html;
}
function drawAll() { for (const id of Object.keys(DRAW)) draw(id); } // plugin panels draw themselves

// Once a second: the progress line, the clock and the timer (only while on screen).
setInterval(() => {
  if (document.hidden) return;
  if (snap?.playing) progress();
  draw('today');
  draw('focus');
}, 1000);
// The Music page's layout (Settings › Music › Page layout) carries over where it
// can: Minimal and Across the room show the controls only under the pointer.
// (The dashboard's player is already a slim row, much like Strip.)
function followLayout() {
  const l = localStorage.getItem('layout');
  root.classList.toggle('db-quiet', l === 'minimal' || l === 'room');
}
followLayout();
window.addEventListener('storage', (e) => {
  if (e.key === 'layout') followLayout();
  if (e.key === 'tempUnit') draw('pc');
  if (e.key === 'listenLog' || e.key === 'listenSongs' || e.key === 'extras' || e.key === null) draw('recap');
  if (e.key === 'playLog' || e.key === 'extras' || e.key === null) draw('play');
});

// ---------- Start ----------
await loadDashPlugins(); // before the first arrange, so saved plugin panels don't flash in later
arrange();
paint();
await safeListen('game', (e) => { root.classList.toggle('gaming', Boolean(e.payload)); setPluginLook({ gaming: Boolean(e.payload) }); });
await safeListen('media', (e) => render(e.payload));
await safeListen('art', (e) => showArt(e.payload));
await safeListen('overlay-look', (e) => setLook(e.payload));
await safeListen('overlay-state', (e) => {
  const { snap: s, art, look, gaming } = e.payload ?? {};
  root.classList.toggle('gaming', Boolean(gaming));
  setPluginLook({ gaming: Boolean(gaming) });
  setLook(look);
  if (s) render(s);
  if (art) showArt(art);
});
await safeListen('dash-day', (e) => { day = e.payload; draw('today'); desk.refresh(); });
await safeListen('sys', (e) => { sys = e.payload; draw('pc'); });
invoke('sys_dash', { on: true }).catch(console.error);
emit('overlay-ready', { label: 'dash' });
