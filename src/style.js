// The style Aster wears (2.0, Settings › Look › Style and theme). Every style shares one layout; a
// style is a stylesheet of its own laid over it, fetched only while it is the one in use, so
// the others cost nothing. Aster Core is the look Aster has always had and has no extra sheet.
//
// The main window and the dashboard both load this. The main window changes the style, and
// the dashboard hears about it through the store the two share. <html> carries the classes the
// sheets are written against: 'st st-retro' with 'dark' or 'light', and 'st-dull' in Dull mode.
import { coloursNow, ownKeys, retroVars } from './retro-colours.js';
import { applyWear } from './retro-wear.js';
import retroSheet from './styles/retro/index.css?url';

const SHEETS = { retro: retroSheet };
/** [key, name] of each style, in the order Settings shows them. */
export const STYLES = [['core', 'Aster Core'], ['retro', 'Retromorphism']];
const root = document.documentElement;

const saved = () => (Object.hasOwn(SHEETS, localStorage.getItem('style')) ? localStorage.getItem('style') : 'core');
const themeNow = () => (localStorage.getItem('theme') === 'light' ? 'light' : 'dark');
export let style = saved();
/** Aster Core: the only style with the sky, the weather, the album's light and the visualizers. */
export const isCore = () => style === 'core';

let sheet = null; // the style's <link>
let shown = [];   // the variables set on <html> for picked colours

function paintColours() {
  for (const k of shown) root.style.removeProperty(k);
  const vars = style === 'retro' ? retroVars(coloursNow(themeNow()), themeNow()) : {};
  shown = Object.keys(vars);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

function apply() {
  const href = SHEETS[style];
  if (sheet && sheet.getAttribute('href') !== href) { sheet.remove(); sheet = null; }
  if (href && !sheet) {
    sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = href;
    document.head.append(sheet);
  }
  root.classList.toggle('st', !isCore());
  for (const k of Object.keys(SHEETS)) root.classList.toggle(`st-${k}`, style === k);
  for (const t of ['dark', 'light']) root.classList.toggle(t, !isCore() && themeNow() === t);
  paintColours();
  root.classList.toggle('my-keys', style === 'retro' && ownKeys());
  applyWear(root, style === 'retro', themeNow() === 'light');
  window.dispatchEvent(new Event('aster:worn')); // what draws with the style's colours takes them again
}
const tell = () => window.dispatchEvent(new Event('aster:style'));

export function setStyle(v) {
  localStorage.setItem('style', v);
  style = saved();
  apply();
  tell();
}
/** Dark or Light changed, or one of the style's own colours did. */
export const restyle = () => apply();
export const styleDull = (on) => root.classList.toggle('st-dull', on);

// Another window changed it (null: everything was cleared).
window.addEventListener('storage', (e) => {
  if (!['style', 'theme', 'retroColours', 'retroTheme', 'retroAccent', 'retroWear', null].includes(e.key)) return;
  style = saved();
  apply();
  tell();
});

// Retromorphism writes song titles in its own dot type, which has the plain letters, figures
// and lower-case accents. A title with anything else is set whole in the style's other type
// rather than changing letter by letter.
const DOTS = /^[ -~àáâãäèéêëìíîïñòóôõöùúûüýÿ°·−–’…↓↑]*$/;
/** Marks a title that is long, or that the dot type can't write. */
export function fitTitle(el, text, long) {
  el.classList.toggle('t-long', text.length > long);
  el.classList.toggle('t-plain', !DOTS.test(text));
}

apply();
