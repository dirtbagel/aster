// Gaming extras, run from the main window:
// - Mini player: an always-on-top strip (mini.html) with the cover, controls and the glow.
// - Game recap: a card after a game closes, with time played, peak CPU and GPU
//   temperatures and the songs heard.
// - Overlay ticker: a thin see-through bar (ticker.html) over borderless games,
//   with the song, CPU and GPU heat and the time.
// - Auto-moods: a colour and a Dull mode choice per game, applied while it runs.
// Everything here waits on events (no polling), and temperatures are only read
// while a game runs or the ticker shows (gaming.rs).

import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { paletteFromImage } from './color.js';
import { coverFor, gameNow, isGaming } from './launcher.js';
import { extra, registerExtra } from './extras.js';
import { esc, readJson, toast } from './util.js';
import './gaming.css';

// ---------- Settings: switches live in Settings › Extras (extras.js) ----------
registerExtra({ key: 'miniHideMain', label: 'Mini player hides the main window', def: true,
  hint: 'While the mini player is open (M, or the button by the clock), the main window steps aside' });
registerExtra({ key: 'gameRecap', label: 'Recap after a game', def: true,
  hint: 'When a game closes: time played, peak temperatures and the songs you heard' });
registerExtra({ key: 'recapMin', label: 'Recap only after', parent: 'gameRecap', def: 10,
  choices: [[0, 'Any'], [10, '10 min'], [30, '30 min']] });
registerExtra({ key: 'ticker', label: 'Overlay ticker', def: false,
  hint: 'A thin see-through bar over borderless and windowed games: the song, CPU and GPU heat and the time. Clicks pass through it.' });
registerExtra({ key: 'tickerWhen', label: 'Show it', parent: 'ticker', def: 'game', choices: [['game', 'While gaming'], ['always', 'Always']] });
registerExtra({ key: 'tickerEdge', label: 'Edge', parent: 'ticker', def: 'top', choices: [['top', 'Top'], ['bottom', 'Bottom']] });
registerExtra({ key: 'tickerSide', label: 'Side', parent: 'ticker', def: 'right', choices: [['left', 'Left'], ['middle', 'Middle'], ['right', 'Right']] });
registerExtra({ key: 'tickerSize', label: 'Size', parent: 'ticker', def: 'normal', choices: [['small', 'Small'], ['normal', 'Normal']] });
registerExtra({ key: 'tickerBg', label: 'Backing', parent: 'ticker', def: 'light', choices: [['none', 'None'], ['light', 'Light'], ['solid', 'Solid']] });
registerExtra({ key: 'tickerSong', label: 'Song', parent: 'ticker', def: true });
registerExtra({ key: 'tickerTemps', label: 'CPU and GPU heat', parent: 'ticker', def: true });
registerExtra({ key: 'tickerClock', label: 'Time', parent: 'ticker', def: true });
registerExtra({ key: 'autoMoods', label: 'Game moods', def: true,
  hint: 'Each game can bring its own colour and Dull mode choice while it runs (pick them under Game moods)' });
registerExtra({ key: 'moodGlow', label: 'Mood colours the glow too', parent: 'autoMoods', def: true,
  hint: "The game's colour also tints the album light, not just the buttons" });

// Per game: { name, color: 'album' | 'cover' | '#rrggbb', dull: 'default' | 'on' | 'off', seen }
let moods = readJson('moods');
if (!moods || typeof moods !== 'object') moods = {};
const saveMoods = () => localStorage.setItem('moods', JSON.stringify(moods));

// ---------- What the main window tells us ----------
let hooks = { repaint() {}, applyDull() {}, settings() {} };
let snap = null;
let art = null;
let temps = { cpu: null, gpu: null };
let dullNow = false;

// ---------- Colour helpers ----------
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
function hsl(hex) {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function fromHsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return rgbHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
const lum = (hex) => { const [r, g, b] = hexRgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

// ---------- Auto-moods ----------
const keyOf = (name) => String(name).toLowerCase();
const liveGame = () => { const g = gameNow(); return g.live ? g : null; };
const coverColor = new Map(); // game key -> colour picked from its cover (or null)

function moodColor() {
  if (!extra('autoMoods')) return null;
  const g = liveGame();
  const m = g && moods[keyOf(g.name)];
  if (!m || m.color === 'album') return null;
  if (m.color === 'cover') return coverColor.get(keyOf(g.name)) ?? null;
  return /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : null;
}

/** The game's mood colours over the album's palette (unchanged when there is none). */
export function moodPalette(p) {
  const c = moodColor();
  if (!c) return p;
  const [h, s, l] = hsl(c);
  const out = { ...p, accent: c, onAccent: lum(c) > 0.55 ? '#141420' : '#ffffff' };
  if (extra('moodGlow')) {
    out.c1 = fromHsl(h, s, Math.min(l, 0.55) * 0.85);
    out.c2 = fromHsl(h + 28, s * 0.9, Math.min(l, 0.5) * 0.7);
    out.c3 = fromHsl(h - 18, s, Math.min(0.68, l * 1.1));
  }
  return out;
}

/** The game's Dull mode choice: true, false, or null to use the usual setting. */
export function moodDull() {
  if (!extra('autoMoods')) return null;
  const g = liveGame();
  const d = g && moods[keyOf(g.name)]?.dull;
  return d === 'on' ? true : d === 'off' ? false : null;
}

async function loadCoverColor(name) {
  const k = keyOf(name);
  if (coverColor.has(k)) return;
  coverColor.set(k, null);
  const { g } = gameNow();
  const c = g && (await coverFor(g).catch(() => null));
  if (!c) return;
  try {
    const p = await paletteFromImage(c.url);
    // The cover's liveliest colour, made bright enough to read as an accent.
    const [h, s, l] = hsl(p.c3 ?? p.c1);
    coverColor.set(k, fromHsl(h, Math.max(s, 0.45), Math.max(0.5, Math.min(l, 0.65))));
    hooks.repaint();
  } catch { /* no colour from this cover */ }
}

// ---------- Look, shared with the mini player and ticker ----------
function look() {
  const c = moodColor();
  return { dull: dullNow, mood: c ? moodPalette({ accent: c, c1: c, c2: c, c3: c }) : null };
}
/** Main tells us whenever Dull mode or the game's mood changes. */
export function lookChanged(dull) {
  dullNow = dull;
  sendAll('overlay-look', look());
}
const overlays = new Set(); // windows that said hello
function sendAll(ev, payload) { for (const w of overlays) emitTo(w, ev, payload).catch(() => {}); }

// ---------- Game sessions and the recap ----------
let session = null; // { name, startedMs, endedMs, songs: Map, peakCpu, peakGpu }
let endTimer = 0;
const GRACE_MS = 60_000; // a full-screen game alt-tabbed out of drops off the tracker for a moment

function onGame(g) {
  clearTimeout(endTimer);
  if (g) {
    const k = keyOf(g.name);
    if (session && keyOf(session.name) !== k) finish(session); // another game took over
    if (!session || keyOf(session.name) !== k) {
      session = { name: g.name, startedMs: g.startedMs, endedMs: 0, songs: new Map(), peakCpu: null, peakGpu: null };
      if (snap?.playing) addSong(snap);
    }
    session.endedMs = 0;
    // Remember every game seen, so Settings can give it a mood.
    const m = moods[k] ?? { name: g.name, color: 'album', dull: 'default' };
    m.seen = Date.now();
    moods[k] = m;
    const keep = Object.entries(moods).sort((a, b) => (b[1].seen ?? 0) - (a[1].seen ?? 0)).slice(0, 24);
    moods = Object.fromEntries(keep);
    saveMoods();
  } else if (session) {
    session.endedMs = Date.now();
    const s = session;
    endTimer = setTimeout(() => { if (session === s) { session = null; finish(s); wantTemps(); } }, GRACE_MS);
  }
  wantTemps();
}

// After the launcher has taken in the change (main's 'game' listener runs after ours).
function afterGame() {
  const g = liveGame();
  if (g && moods[keyOf(g.name)]?.color === 'cover') loadCoverColor(g.name);
  tickerCheck();
  hooks.repaint();
  sendAll('overlay-look', look());
}

function addSong(s) {
  if (!session || !s?.title || session.endedMs) return;
  const k = `${s.title}|${s.artist ?? ''}`;
  if (!session.songs.has(k)) session.songs.set(k, { title: s.title, artist: s.artist ?? '' });
}

function finish(s) {
  const ms = (s.endedMs || Date.now()) - s.startedMs;
  if (!extra('gameRecap') || ms < Number(extra('recapMin')) * 60_000) return;
  showRecap({ ...s, endedMs: s.endedMs || Date.now() });
}

const span = (ms) => {
  const mins = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${String(mins % 60).padStart(2, '0')}m` : `${mins} min`;
};
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const deg = (v) => (v == null ? '–' : `${Math.round(v)}°`);

let recapEl = null;
function showRecap(s) {
  recapEl?.remove();
  const songs = [...s.songs.values()];
  const shown = songs.slice(-5).reverse();
  const w = document.createElement('div');
  w.className = 'keys-ov recap';
  w.setAttribute('role', 'dialog');
  w.setAttribute('aria-label', `Recap: ${s.name}`);
  const tile = (label, value, sub = '') => `<div class="rc-tile"><span class="rc-l">${label}</span><span class="rc-v">${value}</span>${sub ? `<span class="rc-s">${sub}</span>` : ''}</div>`;
  const noTemp = s.peakCpu == null && s.peakGpu == null;
  w.innerHTML = `<div class="keys-card rc-card">
    <div class="rc-top"><span class="rc-cover"><svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.3 1.9L15 14H9l-1.7 1.9A3 3 0 0 1 2 14v-1a4 4 0 0 1 4-4z"/><path d="M7 12v2M6 13h2M16.5 12.5h.01M18 14h.01"/></svg></span><div><span class="rc-kicker">Session recap</span><h2 class="rc-name">${esc(s.name)}</h2>
    <span class="rc-when">${clock(s.startedMs)} to ${clock(s.endedMs)}</span></div></div>
    <div class="rc-tiles">${tile('Time played', span(s.endedMs - s.startedMs))}${tile('CPU peak', deg(s.peakCpu), s.peakCpu == null ? 'not reported' : '')}${tile('GPU peak', deg(s.peakGpu), s.peakGpu == null ? 'not reported' : '')}</div>
    <div class="rc-songs"><span class="rc-l">${songs.length ? `${songs.length} song${songs.length === 1 ? '' : 's'} heard` : 'No music this session'}</span>
    ${shown.map((x) => `<div class="rc-song"><span class="rc-t">${esc(x.title)}</span><span class="rc-a">${esc(x.artist)}</span></div>`).join('')}
    ${songs.length > shown.length ? `<span class="rc-more">and ${songs.length - shown.length} more</span>` : ''}</div>
    ${noTemp ? '<p class="rc-note">This PC didn\'t report temperatures during the session.</p>' : ''}
    <div class="wel-actions"><button type="button" class="pill-btn rc-done">Done</button></div>
  </div>`;
  const done = () => { w.remove(); if (recapEl === w) recapEl = null; };
  w.querySelector('.rc-done').onclick = done;
  w.addEventListener('click', (e) => { if (e.target === w) done(); });
  w.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } });
  document.getElementById('app').append(w);
  recapEl = w;
  // The game's cover, when Aster knows the game.
  const { g } = gameNow();
  if (g && keyOf(g.name) === keyOf(s.name)) coverFor(g).then((c) => {
    if (!c) return;
    const img = document.createElement('img');
    img.src = c.url; img.alt = '';
    w.querySelector('.rc-cover')?.replaceChildren(img);
  }).catch(() => {});
}

// ---------- Temperatures ----------
let tempsOn = null;
function wantTemps() {
  const on = Boolean((session && !session.endedMs && extra('gameRecap')) || tickerShown);
  if (on === tempsOn) return;
  tempsOn = on;
  invoke('temps_enable', { on }).catch(console.error);
}

// ---------- Overlay ticker ----------
let tickerShown = false;
const TICKER_SIZE = { normal: [640, 32], small: [520, 26] };
function tickerCheck(moved = false) {
  const want = extra('ticker') && (extra('tickerWhen') === 'always' || isGaming());
  if (want && (!tickerShown || moved)) {
    const [w, h] = TICKER_SIZE[extra('tickerSize')] ?? TICKER_SIZE.normal;
    const side = extra('tickerSide');
    const place = `${extra('tickerEdge')}${side === 'middle' ? '' : `-${side}`}`;
    invoke('ticker_open', { place, w, h }).catch((e) => toast(`Ticker: ${e}`));
  } else if (!want && tickerShown) {
    invoke('ticker_close').catch(console.error);
    overlays.delete('ticker');
  }
  tickerShown = want;
  wantTemps();
}

// ---------- Mini player ----------
let miniOpen = false;
export async function toggleMini(on = !miniOpen) {
  if (on) {
    const x = Number(localStorage.getItem('miniX')), y = Number(localStorage.getItem('miniY'));
    const placed = localStorage.getItem('miniX') != null && Number.isFinite(x) && Number.isFinite(y);
    try {
      await invoke('mini_open', { x: placed ? x : null, y: placed ? y : null, hideMain: Boolean(extra('miniHideMain')) });
      miniOpen = true;
    } catch (e) { toast(`Mini player: ${e}`); }
  } else {
    await invoke('mini_close').catch(console.error);
  }
  document.getElementById('mini-btn')?.setAttribute('aria-pressed', String(miniOpen));
}

// ---------- Settings: the per-game moods list ----------
// The switches are in Settings › Extras; this card holds the one thing a switch
// can't: a colour and a Dull mode choice for each game Aster has seen.
function select(label, options, get, set) {
  const sel = document.createElement('select');
  sel.className = 'hour-sel';
  sel.setAttribute('aria-label', label);
  for (const [v, t] of options) sel.append(Object.assign(document.createElement('option'), { value: String(v), textContent: t }));
  sel.value = String(get());
  sel.onchange = () => set(sel.value);
  sel.onkeydown = (e) => e.stopPropagation();
  return sel;
}
const SWATCHES = ['#ff5a5f', '#ff9f43', '#ffd166', '#3ddc84', '#2ec4f1', '#5b8cff', '#a66cff', '#ff5fa2'];
const MOOD_ICON = '<path d="M12 3a9 9 0 1 0 9 9c0-1.7-1.3-2-2.5-2H16a2 2 0 0 1-1.5-3.3c.9-1 .3-3.7-2.5-3.7z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/>';

/** The Game moods card for Settings (hidden while Game moods is off). `card` is Settings' own builder. */
export function moodsCard(card) {
  const list = document.createElement('div');
  list.className = 'gm-list';
  const games = Object.entries(moods).sort((a, b) => (b[1].seen ?? 0) - (a[1].seen ?? 0));
  if (!games.length) list.innerHTML = '<p class="gm-empty">Games show up here after you play them once. Then pick a colour and a look for each.</p>';
  games.forEach(([k, m], i) => {
    const r = document.createElement('div');
    r.className = 'gm-row';
    const name = Object.assign(document.createElement('span'), { className: 'gm-name', textContent: m.name });
    const custom = /^#[0-9a-f]{6}$/i.test(m.color);
    const pick = Object.assign(document.createElement('input'), { type: 'color', className: 'gm-color', value: custom ? m.color : SWATCHES[i % SWATCHES.length] });
    pick.setAttribute('aria-label', `Colour for ${m.name}`);
    pick.hidden = !custom;
    pick.oninput = () => { m.color = pick.value; saveMoods(); hooks.repaint(); };
    const colorSel = select(`Colour for ${m.name}`, [['album', 'Album colours'], ['cover', 'From its cover'], ['custom', 'Pick a colour']],
      () => (custom ? 'custom' : m.color), (v) => {
        m.color = v === 'custom' ? pick.value : v;
        pick.hidden = v !== 'custom';
        saveMoods();
        const live = liveGame();
        if (v === 'cover' && live && keyOf(live.name) === k) loadCoverColor(m.name);
        hooks.repaint();
      });
    const dullSel = select(`Look for ${m.name}`, [['default', 'Usual look'], ['on', 'Dull on'], ['off', 'Dull off']], () => m.dull ?? 'default', (v) => { m.dull = v; saveMoods(); hooks.applyDull(); });
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'gm-x';
    x.setAttribute('aria-label', `Forget ${m.name}`);
    x.title = 'Forget this game';
    x.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.onclick = () => { delete moods[k]; saveMoods(); r.remove(); hooks.repaint(); hooks.applyDull(); };
    const head = document.createElement('div');
    head.className = 'gm-head';
    head.append(name, x);
    const ctrls = document.createElement('div');
    ctrls.className = 'gm-ctrls';
    ctrls.append(colorSel, pick, dullSel);
    r.append(head, ctrls);
    list.append(r);
  });
  const c = card('Game moods', MOOD_ICON, list);
  c.classList.add('sc-mood');
  c.hidden = !extra('autoMoods');
  return c;
}

// ---------- Start ----------
export async function initGaming(h) {
  hooks = { ...hooks, ...h };
  await listen('media', (e) => {
    const prev = snap;
    snap = e.payload;
    if (snap?.playing && (snap.title !== prev?.title || snap.artist !== prev?.artist || !prev?.playing)) addSong(snap);
  });
  await listen('art', (e) => { art = e.payload; });
  await listen('temps', (e) => {
    temps = e.payload ?? { cpu: null, gpu: null };
    if (session && !session.endedMs) {
      if (temps.cpu != null) session.peakCpu = Math.max(session.peakCpu ?? 0, temps.cpu);
      if (temps.gpu != null) session.peakGpu = Math.max(session.peakGpu ?? 0, temps.gpu);
    }
  });
  await listen('game', (e) => onGame(e.payload));
  window.addEventListener('aster:game', afterGame);
  // The mini player and ticker ask for the current state when they open.
  await listen('overlay-ready', (e) => {
    const label = e.payload?.label;
    if (label !== 'mini' && label !== 'ticker') return;
    overlays.add(label);
    if (label === 'mini') { miniOpen = true; document.getElementById('mini-btn')?.setAttribute('aria-pressed', 'true'); }
    emitTo(label, 'overlay-state', { snap, art: label === 'mini' ? art : null, temps, gaming: isGaming(), look: look() }).catch(() => {});
  });
  await listen('mini-closed', () => {
    miniOpen = false;
    overlays.delete('mini');
    document.getElementById('mini-btn')?.setAttribute('aria-pressed', 'false');
    hooks.settings();
  });
  document.getElementById('mini-btn')?.addEventListener('click', () => toggleMini());
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable], .menu, .setup, .mp-sheet, .keys-ov')) return;
    toggleMini();
  });
  window.addEventListener('aster:extras', (e) => {
    const k = e.detail?.key ?? '';
    if (k === 'ticker' || k === 'tickerWhen') tickerCheck();
    else if (/^ticker(Edge|Side|Size)$/.test(k)) tickerCheck(true);
    else if (k === 'gameRecap') wantTemps();
    else if (k === 'autoMoods' || k === 'moodGlow') {
      hooks.repaint(); hooks.applyDull();
      document.querySelector('.sc-mood')?.toggleAttribute('hidden', !extra('autoMoods'));
    }
  });
  tickerCheck();
}
