// The mini player: an always-on-top strip with the cover, the song, controls and
// the album's glow. It listens to the same events as the main window, and asks
// the main window for the current state when it opens.

import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/instrument-sans/500.css';
import './overlay.css';
import './native.js';

import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
const safeListen = (name, fn) => listen(name, fn).catch(console.error); // one failed hook must not stop the app starting
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DEFAULT_PALETTE, paletteFromImage } from './color.js';

const $ = (id) => document.getElementById(id);
const root = $('mini');
const img = $('mn-img');
const fill = $('mn-fill');
let snap = null;
let palette = DEFAULT_PALETTE;
let mood = null;
let artKey = null;

const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
const send = (type) => invoke('media_command', { cmd: { type } }).catch(console.error);

function paint() {
  const p = mood ? { ...palette, ...mood } : palette;
  for (const k of ['c1', 'c2', 'c3', 'accent']) root.style.setProperty(`--${k}`, p[k]);
  root.style.setProperty('--on-accent', p.onAccent);
}

function render(s) {
  snap = s;
  const has = Boolean(s?.active && s.title);
  setText($('mn-title'), has ? s.title : 'Nothing playing');
  setText($('mn-artist'), has ? s.artist || s.activeName || '' : '');
  root.title = has ? `${s.title} · ${s.artist ?? ''}` : '';
  root.classList.toggle('playing', Boolean(has && s.playing));
  $('mn-play').setAttribute('aria-label', s?.playing ? 'Pause' : 'Play');
  $('mn-play').disabled = !s?.canPlayPause;
  $('mn-prev').disabled = !s?.canPrev;
  $('mn-next').disabled = !s?.canNext;
  progress();
}

async function showArt(a) {
  artKey = a?.trackKey ?? null;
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
  mood = l?.mood ?? null;
  paint();
}

// The progress line moves once a second, and only while playing and on screen.
function progress() {
  if (!snap?.durationMs) { fill.style.transform = 'scaleX(0)'; return; }
  const pos = snap.playing ? snap.positionMs + (Date.now() - snap.updatedAtMs) : snap.positionMs;
  fill.style.transform = `scaleX(${Math.max(0, Math.min(1, pos / snap.durationMs)).toFixed(4)})`;
}
setInterval(() => { if (snap?.playing && !document.hidden) progress(); }, 1000);

$('mn-play').onclick = () => send('playPause');
$('mn-prev').onclick = () => send('previous');
$('mn-next').onclick = () => send('next');
$('mn-expand').onclick = () => invoke('mini_close').catch(console.error);
document.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !e.target.closest?.('button')) { e.preventDefault(); if (!e.repeat) send('playPause'); }
  if (e.code === 'Escape' || e.code === 'KeyM') invoke('mini_close').catch(console.error);
});

// Remember where it was left, in logical pixels (the main window opens it there next time).
const win = getCurrentWindow();
let moveTimer = 0;
win.onMoved(({ payload }) => {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(async () => {
    const s = await win.scaleFactor().catch(() => 1);
    localStorage.setItem('miniX', String(Math.round(payload.x / s)));
    localStorage.setItem('miniY', String(Math.round(payload.y / s)));
  }, 400);
});

// No breathing glow while a game runs.
await safeListen('game', (e) => root.classList.toggle('gaming', Boolean(e.payload)));
await safeListen('media', (e) => render(e.payload));
await safeListen('art', (e) => showArt(e.payload));
await safeListen('overlay-look', (e) => setLook(e.payload));
await safeListen('overlay-state', (e) => {
  const { snap: s, art, look, gaming } = e.payload ?? {};
  root.classList.toggle('gaming', Boolean(gaming));
  setLook(look);
  if (s) render(s);
  if (art) showArt(art);
});
paint();
emit('overlay-ready', { label: 'mini' });
