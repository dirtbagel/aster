// Theme editor (1.4): Settings › Appearance › Theme editor. The accent colour
// (from the colours on screen, or one you pick), how see-through the cards are,
// how round the corners are, and how big the text is. Each default leaves the
// window exactly as it was before the editor existed.
//
// Glass and corners are classes on #app that swap a few CSS variables
// (theme-editor.css), so changing them costs one style recalculation and nothing
// after. Text size zooms the main window's webview, so every page, popover and
// pointer position scales together.
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { contrast } from './color.js';
import { el } from './dom.js';
import { dull } from './state.js';
import { isCore } from './style.js';

const HEX = /^#[0-9a-f]{6}$/i;
const ZOOM = { small: 0.9, normal: 1, large: 1.12 };
const DARK_TEXT = '#111116';
const DULL_BG = '#0f0f13'; // Dull mode's plain background (look.css)
const stored = (key, ok, def) => (ok.includes(localStorage.getItem(key)) ? localStorage.getItem(key) : def);

let accentMode = stored('accentMode', ['auto', 'mine'], 'auto');
let accentMine = HEX.test(localStorage.getItem('accentMine') ?? '') ? localStorage.getItem('accentMine') : '#6fd3ff';
let glass = stored('glass', ['clear', 'normal', 'frosted'], 'normal');
let corners = stored('corners', ['square', 'soft', 'round'], 'round');
let textSize = stored('textSize', Object.keys(ZOOM), 'normal');

/** Dark or white text on top of colour c, whichever reads better. */
const onAccentFor = (c) => (contrast(c, '#ffffff') >= contrast(c, DARK_TEXT) ? '#ffffff' : DARK_TEXT);

// The palette's background, for the "hard to see" check. Updated on every repaint.
let lastBg = '#141420';
let warnEl = null;
const bgNow = () => (dull ? DULL_BG : lastBg);
const faint = () => accentMode === 'mine' && contrast(accentMine, bgNow()) < 3;
function showWarn() {
  if (warnEl) warnEl.hidden = !faint();
}

/** The palette with your own accent laid over it, when you picked one. */
export function withAccent(p) {
  if (p.bg !== lastBg) { lastBg = p.bg; showWarn(); }
  if (accentMode !== 'mine') return p;
  return { ...p, accent: accentMine, onAccent: onAccentFor(accentMine) };
}

const repaints = new Set();
/** fn runs when the accent changes, to paint the palette again. */
export function onAccentChange(fn) { repaints.add(fn); }
const repaint = () => { for (const fn of repaints) fn(); };

// Dull mode keeps its plain grey accent unless you picked one (theme-editor.css).
function applyLook() {
  const app = el.app, core = isCore(); // another style has surfaces and an accent of its own
  for (const g of ['clear', 'frosted']) app.classList.toggle(`glass-${g}`, core && glass === g);
  for (const c of ['square', 'soft']) app.classList.toggle(`corners-${c}`, core && corners === c);
  app.classList.toggle('my-accent', core && accentMode === 'mine');
  if (accentMode === 'mine') {
    app.style.setProperty('--my-accent', accentMine);
    app.style.setProperty('--my-on-accent', onAccentFor(accentMine));
  }
}

// The webview keeps its zoom through a reload (a settings code or Undo reloads
// the page), so the first call always sets it, even for Normal.
let zoomNow = null;
function applyZoom() {
  const z = ZOOM[textSize];
  if (z === zoomNow) return;
  zoomNow = z;
  try {
    getCurrentWebview().setZoom(z).catch((e) => console.error('Text size', e));
  } catch (e) { console.error('Text size', e); }
}

applyLook();
applyZoom();
window.addEventListener('aster:style', applyLook);

/** The classes your choices here put on Aster Core, which is what the phone page always shows. */
export const coreClasses = () => [accentMode === 'mine' && 'my-accent', glass !== 'normal' && `glass-${glass}`, corners !== 'round' && `corners-${corners}`].filter(Boolean);
window.addEventListener('aster:dull', showWarn);

/** Settings rows for the Theme editor group. */
export function themeEditorRows({ choice }) {
  const colourRow = document.createElement('label');
  colourRow.className = 'choice-row te-colour';
  const input = Object.assign(document.createElement('input'), { type: 'color', value: accentMine });
  input.setAttribute('aria-label', 'Accent colour');
  colourRow.append(Object.assign(document.createElement('span'), { textContent: 'Colour' }), input);
  colourRow.hidden = accentMode !== 'mine';
  // Live while you drag around the picker; saved once you let go.
  input.oninput = () => {
    if (!HEX.test(input.value)) return;
    accentMine = input.value.toLowerCase();
    applyLook();
    repaint();
    showWarn();
  };
  input.onchange = () => localStorage.setItem('accentMine', accentMine);

  warnEl = Object.assign(document.createElement('div'), {
    className: 'hint te-warn',
    textContent: 'This colour is hard to see against the background. A brighter or bolder one reads better.',
  });
  warnEl.setAttribute('role', 'status');

  const accentRow = choice('Accent', [['auto', 'From the colours'], ['mine', 'My colour']], () => accentMode, (v) => {
    accentMode = v;
    localStorage.setItem('accentMode', v);
    colourRow.hidden = v !== 'mine';
    applyLook();
    repaint();
    showWarn();
  });
  accentRow.dataset.desc = 'The play button and other highlights. Text on it switches between dark and light to stay readable.';
  showWarn();

  const glassRow = choice('Glass', [['clear', 'Clear'], ['normal', 'Normal'], ['frosted', 'Frosted']], () => glass, (v) => {
    glass = v;
    localStorage.setItem('glass', v);
    applyLook();
  });
  glassRow.dataset.desc = 'How much of the colours show through cards and panels.';

  const cornersRow = choice('Corners', [['square', 'Square'], ['soft', 'Soft'], ['round', 'Round']], () => corners, (v) => {
    corners = v;
    localStorage.setItem('corners', v);
    applyLook();
  });

  const textRow = choice('Text size', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']], () => textSize, (v) => {
    textSize = v;
    localStorage.setItem('textSize', v);
    applyZoom();
  });
  textRow.dataset.desc = 'Makes everything in the main window a little smaller or bigger.';

  // Another style brings its own colours, surfaces and corners; only the text size is left to choose.
  return isCore() ? [accentRow, colourRow, warnEl, glassRow, cornersRow, textRow] : [textRow];
}
