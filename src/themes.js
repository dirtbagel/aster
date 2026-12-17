// Themes from art: the window can take its colours from the game you're
// playing (or played last) or from today's space photo, instead of only the
// album cover. Settings › Look › "Colours from".
//
// Each picture's palette is worked out once and kept (localStorage), so a
// theme costs one small image read the first time and nothing after.

import { paletteFromImage } from './color.js';
import { gameNow, coverFor } from './launcher.js';
import { spacePicture } from './world.js';
import { readJson } from './util.js';

const SOURCES = ['album', 'game', 'space'];
let src = SOURCES.includes(localStorage.getItem('themeSrc')) ? localStorage.getItem('themeSrc') : 'album';
let when = localStorage.getItem('themeWhen') === 'always' ? 'always' : 'idle';
let picName = ''; // the picture the colours come from, for the Settings hint
const hints = new Set();

// Kept palettes, newest last; at most 24.
let saved = readJson('themePalettes');
if (!saved || typeof saved !== 'object') saved = {};
function keep(key, p) {
  saved[key] = p;
  const keys = Object.keys(saved);
  for (const k of keys.slice(0, Math.max(0, keys.length - 24))) delete saved[k];
  localStorage.setItem('themePalettes', JSON.stringify(saved));
}
async function paletteFor(key, url) {
  if (saved[key]) return saved[key];
  const p = await paletteFromImage(url);
  keep(key, p);
  return p;
}

const listeners = new Set();
/** Call fn whenever the theme's colours may have changed. */
export function onThemeChange(fn) { listeners.add(fn); }
const changed = () => { for (const fn of listeners) fn(); };

const today = () => new Date().toDateString();
function setName(n) {
  picName = n;
  for (const h of hints) h.textContent = hintText();
}
const hintText = () => (src === 'album' ? 'The album cover that’s playing' : picName ? `Now: ${picName}` : src === 'game' ? 'No game played yet' : 'Loading today’s photo…');

/** The theme's palette, or null to use the album's (or the default) colours. */
export async function themePalette() {
  try {
    if (src === 'game') {
      const { name, g } = gameNow();
      if (!g) { setName(name ?? ''); return null; }
      setName(g.name);
      const key = `game:${g.path}`;
      if (saved[key]) return saved[key];
      const c = await coverFor(g);
      return c ? await paletteFor(key, c.url) : null;
    }
    if (src === 'space') {
      const dayKey = `space:${today()}`;
      if (saved[dayKey]) { setName(saved[dayKey].title ?? 'Space photo of the day'); return saved[dayKey]; }
      const pic = await spacePicture();
      if (!pic) { setName(''); return null; }
      setName(pic.title);
      const p = { ...(await paletteFromImage(pic.url)), title: pic.title };
      keep(dayKey, p);
      return p;
    }
  } catch (e) {
    console.error('theme', e);
  }
  return null;
}

/** Whether the album's colours should show now. playing: music is playing. */
export function themeWantsAlbum(playing) {
  if (src === 'album') return true;
  return when === 'idle' && playing;
}

// A new game (or none) changes the game theme.
let lastGame = null;
window.addEventListener('aster:game', () => {
  if (src !== 'game') return;
  const k = gameNow().g?.path ?? null;
  if (k === lastGame) return;
  lastGame = k;
  changed();
});
// A new day brings a new space photo (checked hourly, and on showing the window).
let shownDay = today();
function dayCheck() {
  if (document.hidden || src !== 'space' || shownDay === today()) return;
  shownDay = today();
  changed();
}
setInterval(dayCheck, 3_600_000);
document.addEventListener('visibilitychange', dayCheck);

/** Settings rows: where the colours come from, and when. */
export function themeSettingsRows({ choice }) {
  const whenRow = choice('Use it', [['idle', 'When idle'], ['always', 'Always']], () => when, (v) => {
    when = v;
    localStorage.setItem('themeWhen', v);
    changed();
  });
  whenRow.title = 'When idle: the album’s colours still show while music plays';
  whenRow.hidden = src === 'album';
  const hint = document.createElement('div');
  hint.className = 'hint theme-hint';
  hints.add(hint);
  const srcRow = choice('Colours from', [['album', 'Album'], ['game', 'Game'], ['space', 'Space']], () => src, (v) => {
    src = v;
    localStorage.setItem('themeSrc', v);
    whenRow.hidden = v === 'album';
    picName = '';
    lastGame = gameNow().g?.path ?? null;
    hint.textContent = hintText();
    changed();
  });
  hint.textContent = hintText();
  // Only the rows on screen get updates.
  for (const h of hints) if (!h.isConnected && h !== hint) hints.delete(h);
  return [srcRow, whenRow, hint];
}
