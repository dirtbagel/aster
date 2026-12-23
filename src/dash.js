// Dashboard mode (1.2): a small window with the player and the panels you pick,
// in one of three layouts (dashcfg.js). It replaced the mini player.
// - The player listens to the same events as the main window, and asks it for
//   the current song, cover and look when it opens (gaming.js answers).
// - The forecast and any weather alert come from the main window (dashboard.js).
// - PC readings come straight from Aster's stats worker (sys.rs), which runs
//   while this window is open. The focus timer and notes are read from the
//   store both windows share, and so are this week's music and play time (stats.js).
// Cheap by design: panels redraw when their readings change, the clock and the
// timer once a second, and nothing moves while a game runs.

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
import { DEFAULT_PALETTE, paletteFromImage } from './color.js';
import { LAYOUTS, PANELS, dashLayout, dashOnTop, dashPanels, fmtTemp, heatOf, isPluginPanel, pictograph, pluginPanels, setDashLayout, setDashOnTop, toggleDashPanel } from './dashcfg.js';
import { extraOn, hrs, playWeek, readLog, recap } from './stats.js';
import { clearPluginPanels, fillPluginPanel, loadDashPlugins, setPluginLook } from './dash-plugins.js';
import { initDesk } from './dash-desk.js';
import { dragByButtons } from './drag-buttons.js';

const $ = (id) => document.getElementById(id);
const root = $('dash');
const grid = $('db-grid');
const sheet = $('db-sheet');
const win = getCurrentWindow();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const setText = (n, t) => { if (n && n.textContent !== t) n.textContent = t; };
const send = (type) => invoke('media_command', { cmd: { type } }).catch(console.error);

// ---------- Player ----------
let snap = null;
let palette = DEFAULT_PALETTE;
let mood = null;
let shared = null; // the main window's colours as they are now: the album's, or your theme's
let artKey = null;

function paint() {
  const p = shared ?? (mood ? { ...palette, ...mood } : palette);
  for (const k of ['c1', 'c2', 'c3', 'accent']) root.style.setProperty(`--${k}`, p[k]);
  root.style.setProperty('--on-accent', p.onAccent);
}
function render(s) {
  snap = s;
  const has = Boolean(s?.active && s.title);
  setText($('db-title'), has ? s.title : 'Nothing playing');
  fitTitle($('db-title'), $('db-title').textContent, 13);
  setText($('db-artist'), has ? s.artist || s.activeName || '' : '');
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
    const p = await paletteFromImage(a.dataUrl);
    if (artKey !== a.trackKey) return;
    palette = p;
    img.src = a.dataUrl;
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
  const pos = snap.playing ? snap.positionMs + (Date.now() - snap.updatedAtMs) : snap.positionMs;
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, pos / snap.durationMs)).toFixed(4)})`;
}
$('db-play').onclick = () => send('playPause');
$('db-prev').onclick = () => send('previous');
$('db-next').onclick = () => send('next');

// ---------- Window ----------
const back = () => invoke('dash_close').catch(console.error);
$('db-close').onclick = back; // its X goes back to full Aster; Aster's own X quits
$('db-pin').onclick = () => setDashOnTop(!dashOnTop());
$('db-edit').onclick = () => toggleSheet();
document.addEventListener('keydown', (e) => {
  if (e.repeat && (e.code === 'Escape' || e.code === 'F11')) { e.preventDefault(); return; } // held down: once is enough
  if (e.code === 'Escape') { e.preventDefault(); if (!sheet.hidden) toggleSheet(false); else if (!desk.leaveFull()) back(); return; }
  if (e.code === 'F11' && dashLayout() === 'desk') { e.preventDefault(); desk.pick('full'); return; }
  if (e.target.closest?.('input, textarea')) return;
  if (e.code === 'Space' && !e.target.closest?.('button')) { e.preventDefault(); if (!e.repeat) send('playPause'); }
  if (e.code === 'KeyM' && sheet.hidden && !e.repeat && !e.ctrlKey && !e.altKey) back();
});
dragByButtons(root.querySelector('.db-bar'));
root.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleSheet(true); });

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
let layout = '';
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
  const want = dashPanels().slice(0, LAYOUTS[L].cap);
  const have = [...grid.querySelectorAll('.db-panel')].map((p) => p.dataset.panel);
  if (want.join() !== have.join()) {
    clearPluginPanels();
    for (const p of grid.querySelectorAll('.db-panel')) p.remove();
    for (const id of want) {
      const p = document.createElement('section');
      p.className = `db-panel dp-${isPluginPanel(id) ? 'plugin' : id}`;
      p.dataset.panel = id;
      p.setAttribute('data-tauri-drag-region', '');
      grid.append(p);
      if (isPluginPanel(id)) fillPluginPanel(p, id);
    }
    root.classList.toggle('few', want.length < LAYOUTS[L].cap);
    drawAll();
  }
  if (!sheet.hidden) drawSheet();
}

// Settings › Pages and dashboard › Dashboard and this window's own sheet both change it.
await safeListen('dash-config', async () => { await loadDashPlugins(); arrange(); });

// ---------- The sheet: what's in it (right-click, or the sliders button) ----------
function toggleSheet(on = sheet.hidden) {
  sheet.hidden = !on;
  root.classList.toggle('sheet-open', on);
  if (on) { drawSheet(); sheet.querySelector('button')?.focus(); }
}
function drawSheet() {
  // It is written afresh after each choice: the button you were on keeps the focus.
  const at = sheet.contains(document.activeElement) ? document.activeElement : null;
  const was = at && [...at.attributes].find((a) => /^data-(layout|panel|top|desk)$/.test(a.name));
  const L = dashLayout(), cap = LAYOUTS[L].cap, picked = dashPanels();
  const chip = (p) => {
    const i = picked.indexOf(p.id), on = i >= 0, fits = on && i < cap;
    return `<button type="button" class="db-chip${fits ? ' fits' : ''}" aria-pressed="${on}" data-panel="${p.id}">${esc(p.label)}${on && !fits ? '<small> (doesn’t fit)</small>' : ''}</button>`;
  };
  sheet.innerHTML = `
    <div class="db-sh-col"><span class="db-sh-h">Layout</span>${Object.entries(LAYOUTS).map(([k, v]) => `<button type="button" class="db-chip${k === L ? ' fits' : ''}" role="radio" aria-checked="${k === L}" data-layout="${k}">${v.label}</button>`).join('')}
      <button type="button" class="db-chip${dashOnTop() ? ' fits' : ''}" aria-pressed="${dashOnTop()}" data-top>Keep on top</button></div>
    ${L === 'desk' ? `<div class="db-sh-col">${desk.sheet()}<button type="button" class="db-done">Done</button></div>` : `
    <div class="db-sh-col"><span class="db-sh-h">Your day</span>${PANELS.filter((p) => p.group === 'day').map(chip).join('')}</div>
    <div class="db-sh-col"><span class="db-sh-h">Your PC</span>${PANELS.filter((p) => p.group === 'pc').map(chip).join('')}${pluginPanels().length ? `<span class="db-sh-h">Plugins</span>${pluginPanels().map(chip).join('')}` : ''}
      <p class="db-sh-note">${LAYOUTS[L].label} fits the player and ${cap} panels. They fill in the order you pick them.</p>
      <button type="button" class="db-done">Done</button></div>`}`;
  if (at) (was ? sheet.querySelector(`[${was.name}="${CSS.escape(was.value)}"]`) : sheet.querySelector('.db-done'))?.focus({ preventScroll: true });
}
sheet.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.layout) setDashLayout(b.dataset.layout);
  else if (b.dataset.panel) toggleDashPanel(b.dataset.panel);
  else if (b.hasAttribute('data-top')) setDashOnTop(!dashOnTop());
  else if (b.dataset.desk) { desk.pick(b.dataset.desk); drawSheet(); }
  else if (b.classList.contains('db-done')) toggleSheet(false);
});

// ---------- Panels ----------
let day = null;   // from the main window: forecast and alert
let sys = null;   // from the stats worker
const panel = (id) => grid.querySelector(`.db-panel[data-panel="${id}"]`);
const head = (t) => `<span class="db-h">${esc(t)}</span>`;
// The main window says when the forecast couldn't be fetched, so this doesn't wait forever.
const waitText = () => (day?.failed ? 'Weather isn’t available right now' : 'Waiting for the forecast…');
const pct = (v) => (v == null ? '–' : `${Math.round(v)}%`);
const deg = (f) => (f == null ? '–' : `${Math.round(f)}°`);
// The Desk clock layout (dash-desk.js).
const desk = initDesk({ root, snap: () => snap, day: () => day, deg });
const mbps = (v) => (v == null ? '–' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
const rows = (list) => `<div class="db-rows">${list.filter(Boolean).map(([k, v]) => `<div class="db-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
// A 270° ring like PC stats', the percent inside and the temperature under it.
const dial = (k, p, tempC) => `<div class="db-dial"><div class="db-ring${p != null && p >= 90 ? ' full' : ''}" style="--fill:${Math.round(Math.max(0, Math.min(100, p ?? 0)))}"><span>${pct(p)}</span></div>`
  + `<span class="db-dk">${esc(k)}${tempC != null ? ` <b class="t-${heatOf(tempC)}">${fmtTemp(tempC)}</b>` : ''}</span></div>`;
const both = (a, b, unit) => (a == null && b == null ? null : `${a ?? '–'} · ${b ?? '–'}${unit}`);

function draw(id) {
  const p = panel(id);
  if (!p) return;
  let html = '';
  const s = sys, x = s?.sensors;
  if (id === 'time') {
    const now = new Date();
    const [t, ap = ''] = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).split(' ');
    const sun = day?.sunset && new Date(day.sunset) > now ? `Sunset ${new Date(day.sunset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
    html = head(now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase())
      + `<span class="db-big db-clock">${esc(t)}</span><span class="db-sub">${esc([ap, sun].filter(Boolean).join(' · '))}</span>`;
  } else if (id === 'weather') {
    const n = day?.now;
    html = head((day?.place || 'Weather').toUpperCase());
    if (!n) html += `<span class="db-sub">${waitText()}</span>`;
    else {
      html += `<div class="db-wx">${pictograph(n.kind, 44)}<span class="db-big">${deg(n.temp)}</span></div>`
        + `<span class="db-sub">${esc(n.text)} · H ${deg(n.hi)} L ${deg(n.lo)}</span>`;
    }
    const a = day?.alert;
    if (a) {
      const until = a.ends ? ` until ${new Date(a.ends).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
      html += `<span class="db-alert sev-${esc(a.severity).toLowerCase()}"><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z M12 10v5 M12 18v.5"/></svg>${esc(a.event)}${esc(until)}</span>`;
    }
  } else if (id === 'hours') {
    html = head('NEXT HOURS');
    html += day?.hours?.length
      ? `<div class="db-hours">${day.hours.map((h) => `<div><span>${esc(h.t)}</span>${pictograph(h.kind, 28)}<b>${deg(h.temp)}</b></div>`).join('')}</div>`
      : `<span class="db-sub">${waitText()}</span>`;
  } else if (id === 'focus') {
    let f = null;
    try { f = JSON.parse(localStorage.getItem('focus')); } catch { /* none */ }
    html = head('FOCUS');
    if (!f?.total) html += '<span class="db-big">–</span><span class="db-sub">No timer running. Start one in Aster.</span>';
    else {
      const left = f.left != null ? f.left : Math.max(0, f.end - Date.now());
      const sec = Math.ceil(left / 1000);
      html += `<span class="db-big">${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}</span>`
        + `<span class="db-sub">${f.left != null ? 'Paused' : left > 0 ? `left of ${Math.round(f.total / 60000)} min` : 'Done'}</span>`;
    }
  } else if (id === 'note') {
    let notes = [];
    try { notes = JSON.parse(localStorage.getItem('notes')) || []; } catch { /* none */ }
    const n = notes.find((v) => v?.id === localStorage.getItem('noteOpen')) ?? notes[0];
    html = head((n?.title || 'Note').toUpperCase());
    const todo = (n?.items ?? []).filter((i) => i && !i.done && i.text);
    if (todo.length) html += `<span class="db-big db-mid">${todo.length} left</span><span class="db-sub">${esc(todo.slice(0, 3).map((i) => i.text).join(' · '))}</span>`;
    else html += `<span class="db-sub db-text">${esc((n?.text || 'Nothing written yet').slice(0, 220))}</span>`;
  } else if (id === 'recap') {
    // Saved by the main window at most once a minute; a 'storage' event redraws it.
    const r = extraOn('listenOn') ? recap(readLog('listenLog')?.days, readLog('listenSongs'), 'week') : null;
    html = head('THIS WEEK IN MUSIC');
    if (!r) html += '<span class="db-sub">Listening history is off.</span>';
    else if (r.sec < 60) html += '<span class="db-big">–</span><span class="db-sub">Play some music and it adds up here.</span>';
    else html += `<span class="db-big db-mid">${esc(hrs(r.sec))}</span><span class="db-sub">${esc([r.artists[0] && `Mostly ${r.artists[0].name}`, r.songs[0] && `Top song ${r.songs[0].name}`].filter(Boolean).join(' · ') || 'Songs fill in as you listen')}</span>`;
  } else if (id === 'play') {
    const w = extraOn('playOn') ? playWeek(readLog('playLog'), 3) : null;
    html = head('PLAY TIME THIS WEEK');
    if (!w) html += '<span class="db-sub">Play time is off.</span>';
    else if (w.sec < 60) html += '<span class="db-big">–</span><span class="db-sub">Nothing played yet this week.</span>';
    else html += `<span class="db-big db-mid">${esc(hrs(w.sec))}</span>` + rows(w.games.map((g) => [g.name.length > 22 ? `${g.name.slice(0, 21)}…` : g.name, hrs(g.sec)]));
  } else if (id === 'pc') {
    const clocks = both(s?.cpuGhz ? s.cpuGhz.toFixed(1) : null, x?.gpuClock ? (x.gpuClock / 1000).toFixed(1) : null, ' GHz');
    const power = both(x?.cpuPower != null ? Math.round(x.cpuPower) : null, x?.gpuPower != null ? Math.round(x.gpuPower) : null, ' W');
    html = head('CPU AND GPU') + `<div class="db-dials">${dial('CPU', s?.cpu, x?.cpuTemp)}${dial('GPU', s?.gpu, x?.gpuTemp)}</div>`
      + rows([clocks && ['Clocks', clocks], power && ['Power', power]]);
  } else if (id === 'mem') {
    const sysDrive = x?.drives?.find((d) => d.system);
    const used = s?.driveTotalGb && s.driveFreeGb != null ? s.driveTotalGb - s.driveFreeGb : null;
    // "0.9 of 2 TB" or "312 of 476 GB"
    const big = s?.driveTotalGb >= 1000;
    const amt = (v) => (big ? String(+(v / 1024).toFixed(1)) : String(Math.round(v)));
    const disk = s?.diskReadMb != null ? (s.diskReadMb + (s.diskWriteMb ?? 0)) : null;
    html = head('MEMORY AND DRIVE') + `<div class="db-dials">${dial('RAM', s?.ram, null)}${dial('C:', s?.drive, sysDrive?.temp)}</div>`
      + rows([
        s?.ramTotalGb ? ['Used', `${Math.round(s.ramUsedGb)} / ${Math.round(s.ramTotalGb)} GB${used != null ? ` · ${amt(used)} / ${amt(s.driveTotalGb)} ${big ? 'TB' : 'GB'}` : ''}`] : null,
        disk != null ? ['Disk', `${disk < 10 ? disk.toFixed(1) : Math.round(disk)} MB/s`] : null,
      ]);
  } else if (id === 'cool') {
    const others = (x?.drives ?? []).filter((d) => !d.system);
    html = head(x?.gpuFan != null ? 'FANS AND NETWORK' : 'NETWORK') + rows([
      x?.gpuFan != null ? ['GPU fan', `${Math.round(x.gpuFan)}%`] : null,
      ...others.slice(0, 2).map((d) => [d.name.length > 18 ? `${d.name.slice(0, 17)}…` : d.name, fmtTemp(d.temp)]),
      ['Network', s ? `${mbps(s.down)}↓ ${mbps(s.up)}↑ Mbps` : '–'],
      ['Ping', s?.ping != null ? `${Math.round(s.ping)} ms` : '–'],
    ]);
  }
  if (p.innerHTML !== html) p.innerHTML = html;
}
function drawAll() { for (const p of PANELS) draw(p.id); } // plugin panels draw themselves
const PC = new Set(['pc', 'mem', 'cool']);

// Once a second: the progress line, the clock and the timer (only while on screen).
setInterval(() => {
  if (document.hidden) return;
  if (snap?.playing) progress();
  draw('time');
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
  if (e.key === 'notes' || e.key === 'noteOpen') draw('note');
  if (e.key === 'tempUnit') for (const id of PC) draw(id);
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
await safeListen('dash-day', (e) => { day = e.payload; for (const id of ['time', 'weather', 'hours']) draw(id); desk.refresh(); });
await safeListen('sys', (e) => { sys = e.payload; for (const id of PC) draw(id); });
invoke('sys_dash', { on: true }).catch(console.error);
emit('overlay-ready', { label: 'dash' });
