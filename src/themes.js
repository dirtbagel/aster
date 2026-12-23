// Themes from art: the window can take its colours from the game you're
// playing (or played last), from today's space photo, or from a preset
// (built in, or an album's colours you saved), instead of only the album
// cover. Settings › Appearance › Background colour.
//
// Each picture's palette is worked out once and kept (localStorage), so a
// theme costs one small image read the first time and nothing after.

import { contrast, paletteFromImage } from './color.js';
import { gameNow, coverFor } from './launcher.js';
import { spacePicture } from './world-data.js';
import { pluginList } from './plugins.js';
import { readJson, toast } from './util.js';

// The player hands over a way to read the current cover's palette (saves an import loop).
let albumColours = () => null;
export function setAlbumColours(fn) { albumColours = fn; }

const SOURCES = ['album', 'game', 'space', 'preset'];

// Built-in presets: dark base, three glow colours and an accent, like an album's palette.
const BUILT_IN = [
  { id: 'dusk', name: 'Dusk', bg: '#16101f', c1: '#7a4fd6', c2: '#c9507a', c3: '#e89350', accent: '#f0a35e', onAccent: '#16101f', dim: 0 },
  { id: 'ocean', name: 'Ocean', bg: '#0b1622', c1: '#2a6fdb', c2: '#1a9a9a', c3: '#4fa8e0', accent: '#6fd3ff', onAccent: '#0b1622', dim: 0 },
  { id: 'forest', name: 'Forest', bg: '#0e1612', c1: '#2f8f5b', c2: '#5f8f34', c3: '#b8a250', accent: '#9fdc7a', onAccent: '#0e1612', dim: 0 },
  { id: 'ember', name: 'Ember', bg: '#1a0f0c', c1: '#c8402a', c2: '#d9782b', c3: '#8a2a4a', accent: '#ff9a4d', onAccent: '#1a0f0c', dim: 0 },
  { id: 'bloom', name: 'Bloom', bg: '#1c1018', c1: '#c2577f', c2: '#9a4fb0', c3: '#d98aa8', accent: '#ffb3cf', onAccent: '#1c1018', dim: 0 },
  { id: 'midnight', name: 'Midnight', bg: '#101014', c1: '#3a3f58', c2: '#4e5570', c3: '#767c96', accent: '#ffffff', onAccent: '#101014', dim: 0 },
  { id: 'winter', name: 'Winter', bg: '#0c121d', c1: '#3b67a8', c2: '#4f8aa6', c3: '#8c9cc8', accent: '#bfe3ff', onAccent: '#0c121d', dim: 0 },
  { id: 'spring', name: 'Spring', bg: '#0f1912', c1: '#479a5f', c2: '#b8608c', c3: '#c9b04e', accent: '#ffc2dc', onAccent: '#0f1912', dim: 0 },
  { id: 'summer', name: 'Summer', bg: '#19130b', c1: '#d0862a', c2: '#23938b', c3: '#c94c37', accent: '#ffd166', onAccent: '#19130b', dim: 0 },
  { id: 'autumn', name: 'Autumn', bg: '#1a100b', c1: '#a84d27', c2: '#7d3526', c3: '#b9862c', accent: '#f2a65a', onAccent: '#1a100b', dim: 0 },
];
const MAX_MINE = 8;
let mine = readJson('themeMine');
if (!Array.isArray(mine)) mine = [];
let presetId = localStorage.getItem('themePreset') || 'dusk';
const presets = () => [...BUILT_IN, ...mine, ...fromPlugins];
const presetNow = () => presets().find((p) => p.id === presetId) ?? BUILT_IN[0];
const saveMine = () => localStorage.setItem('themeMine', JSON.stringify(mine));

// Plugins can bring up to four colour presets each (docs/PLUGINS.md). They show
// only while their plugin is on; the pick is remembered, so turning the plugin
// back on brings its colours back. Checked again here as well as in Rust.
const HEX = /^#[0-9a-f]{6}$/i;
let fromPlugins = [];
function pluginPresets() {
  return pluginList().filter((p) => p.enabled && !p.error && Array.isArray(p.themes)).flatMap((p) => p.themes.slice(0, 4)
    .filter((t) => typeof t?.name === 'string' && t.name.trim() && [...t.name].length <= 40 && ['bg', 'c1', 'c2', 'c3', 'accent'].every((k) => HEX.test(t[k] ?? '')))
    .map((t, i) => ({
      id: `plugin:${p.id}:${i}`, name: `${t.name.trim()} (${p.name})`, plugin: true,
      bg: t.bg, c1: t.c1, c2: t.c2, c3: t.c3, accent: t.accent,
      onAccent: contrast(t.accent, '#ffffff') >= contrast(t.accent, t.bg) ? '#ffffff' : t.bg, dim: 0,
    })));
}
const redraws = new Set(); // the preset rows on screen
window.addEventListener('aster:plugin-themes', () => {
  const before = presetNow().id;
  const next = pluginPresets();
  if (JSON.stringify(next) === JSON.stringify(fromPlugins)) return;
  fromPlugins = next;
  for (const r of redraws) if (r.isConnected) r.draw(); else redraws.delete(r);
  for (const h of hints) h.textContent = hintText();
  // Repaint only when the colours on screen are a plugin's (or just stopped being one).
  if (src === 'preset' && (presetNow().id !== before || presetNow().plugin)) changed();
});
let src = SOURCES.includes(localStorage.getItem('themeSrc')) ? localStorage.getItem('themeSrc') : 'album';
let when = localStorage.getItem('themeWhen') === 'always' ? 'always' : 'idle';
let picName = ''; // the picture the colours come from, for the Settings hint
let picMissing = false; // today's space photo couldn't be fetched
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
const hintText = () => (src === 'preset' ? `Now: ${presetNow().name}` : src === 'album' ? 'The album cover that’s playing' : picName ? `Now: ${picName}` : src === 'game' ? 'No game played yet' : picMissing ? 'Today’s photo isn’t available right now' : 'Loading today’s photo…');

/** The theme's palette, or null to use the album's (or the default) colours. */
export async function themePalette() {
  try {
    if (src === 'preset') return presetNow();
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
      picMissing = !pic;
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
  const presetRow = presetPicker();
  presetRow.hidden = src !== 'preset';
  const hint = document.createElement('div');
  hint.className = 'hint theme-hint';
  hints.add(hint);
  const srcRow = choice('Colours from', [['album', 'Album'], ['game', 'Game'], ['space', 'Space'], ['preset', 'Preset']], () => src, (v) => {
    src = v;
    localStorage.setItem('themeSrc', v);
    whenRow.hidden = v === 'album';
    presetRow.hidden = v !== 'preset';
    picName = '';
    lastGame = gameNow().g?.path ?? null;
    hint.textContent = hintText();
    changed();
  });
  hint.textContent = hintText();
  // Only the rows on screen get updates.
  for (const h of hints) if (!h.isConnected && h !== hint) hints.delete(h);
  return [srcRow, presetRow, whenRow, hint];
}

// A row of colour swatches: the built-in presets, then saved ones (right-click
// one to remove it), then + to save the current album's colours.
function presetPicker() {
  const row = document.createElement('div');
  row.className = 'choice-row th-row';
  row.append(Object.assign(document.createElement('span'), { textContent: 'Preset' }));
  const wrap = document.createElement('span');
  wrap.className = 'th-swatches';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', 'Preset');
  row.append(wrap);
  const pick = (id) => {
    presetId = id;
    localStorage.setItem('themePreset', id);
    for (const h of hints) h.textContent = hintText();
    draw();
    changed();
  };
  function draw() {
    const btns = presets().map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'th-sw';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(p.id === presetNow().id));
      b.setAttribute('aria-label', p.name);
      const custom = mine.includes(p);
      b.title = custom ? `${p.name} (right-click to remove)` : p.name;
      b.style.setProperty('--sw', `linear-gradient(135deg, ${p.c1}, ${p.c2} 55%, ${p.c3})`);
      b.onclick = () => pick(p.id);
      if (custom) {
        b.oncontextmenu = (e) => {
          e.preventDefault();
          mine = mine.filter((m) => m !== p);
          saveMine();
          toast(`Removed ${p.name}`);
          if (presetId === p.id) pick(BUILT_IN[0].id); else draw();
        };
      }
      return b;
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'th-sw th-add';
    add.title = 'Save the album’s colours as a preset';
    add.setAttribute('aria-label', 'Save the album’s colours as a preset');
    add.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
    add.hidden = mine.length >= MAX_MINE;
    add.onclick = () => {
      const a = albumColours();
      if (!a) { toast('Play a song first, then save its colours'); return; }
      const n = mine.length + 1;
      const p = { id: `mine${Date.now().toString(36)}`, name: `My colours ${n}`, bg: a.bg, c1: a.c1, c2: a.c2, c3: a.c3, accent: a.accent, onAccent: a.onAccent, dim: a.dim ?? 0 };
      mine.push(p);
      saveMine();
      toast(`Saved as ${p.name}`);
      pick(p.id);
    };
    wrap.replaceChildren(...btns, add);
  }
  draw();
  row.draw = draw;
  // Settings redraws often: let go of rows from earlier drawings as a new one arrives.
  for (const r of redraws) if (!r.isConnected) redraws.delete(r);
  redraws.add(row);
  return row;
}
