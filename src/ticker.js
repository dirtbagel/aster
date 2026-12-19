// The overlay ticker: a thin, see-through bar over borderless games with the
// song, CPU and GPU heat and the time. It can't be clicked or focused (gaming.rs).
// It only changes when something it shows changes: a new song, a temperature
// reading every 3 seconds, and the clock once a minute.

import '@fontsource/instrument-sans/600.css';
import '@fontsource/geist-mono/400.css';
import './overlay.css';
import './native.js';

import { emit, listen } from '@tauri-apps/api/event';
const safeListen = (name, fn) => listen(name, fn).catch(console.error); // one failed hook must not stop the app starting

const $ = (id) => document.getElementById(id);
const root = $('ticker');
const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };

// Settings › Gaming › Overlay ticker, read straight from the shared store (the main window writes it).
const DEFAULTS = { tickerSong: true, tickerTemps: true, tickerClock: true, tickerSide: 'right', tickerSize: 'normal', tickerBg: 'light' };
function opts() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('extras') || '{}') || {}; } catch { /* defaults */ }
  return { ...DEFAULTS, ...saved };
}
let o = opts();
let songShown = false;

function layout() {
  root.dataset.side = o.tickerSide;
  root.dataset.size = o.tickerSize;
  root.dataset.bg = o.tickerBg;
  root.querySelector('.tk-song').hidden = !o.tickerSong || !songShown;
  for (const n of root.querySelectorAll('.tk-temp')) n.hidden = !o.tickerTemps;
  root.querySelector('.tk-clock').hidden = !o.tickerClock;
  // Round the two ends of what is showing
  const shown = [...root.children].filter((n) => !n.hidden);
  root.querySelectorAll('.tk-item').forEach((n) => n.classList.remove('first', 'last'));
  shown[0]?.classList.add('first');
  shown.at(-1)?.classList.add('last');
}
window.addEventListener('storage', (e) => { if (e.key === 'extras') { o = opts(); layout(); } });

function song(s) {
  const has = Boolean(s?.active && s.title);
  songShown = has;
  setText($('tk-song'), has ? (s.artist ? `${s.title} · ${s.artist}` : s.title) : '');
  root.classList.toggle('paused', has && !s.playing);
  layout();
}

function heat(n, v) {
  setText(n, v == null ? '–' : `${Math.round(v)}°`);
  n.parentElement.classList.toggle('warm', v != null && v >= 80);
  n.parentElement.classList.toggle('hot', v != null && v >= 90);
}
function temps(t) { heat($('tk-cpu'), t?.cpu); heat($('tk-gpu'), t?.gpu); }

const hm = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
function clock() {
  setText($('tk-clock'), hm.format(new Date()));
  // Next tick on the minute.
  setTimeout(clock, 60_000 - (Date.now() % 60_000) + 50);
}

layout();
clock();
await safeListen('media', (e) => song(e.payload));
await safeListen('temps', (e) => temps(e.payload));
await safeListen('overlay-look', (e) => root.classList.toggle('dull', Boolean(e.payload?.dull)));
await safeListen('overlay-state', (e) => {
  const p = e.payload ?? {};
  if (p.snap) song(p.snap);
  temps(p.temps);
  root.classList.toggle('dull', Boolean(p.look?.dull));
});
emit('overlay-ready', { label: 'ticker' });
