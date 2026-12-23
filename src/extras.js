// Extras: one shared store for every optional touch (glow pulse, stars, sounds...).
// A feature calls registerExtra() once when its module loads, reads its value with
// extra(key), and listens for 'aster:extras' to react to changes. Settings shows
// every registered extra in the place set-panes.js gives it (any it doesn't name go under General › More).
//
//   registerExtra({ key: 'railStars', label: 'Stars on the sidebar', hint: '...', def: true })
//   registerExtra({ key: 'soundVol', label: 'Sound volume', def: 'low',
//                   choices: [['low', 'Low'], ['mid', 'Medium'], ['high', 'High']], parent: 'sounds' })
//
// Values are saved together in localStorage 'extras'.

const STORE = 'extras';
const list = [];
let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { saved = {}; }
// Clipboard history was removed in 1.1.8 and the game recap in 1.8.4, the seasonal
// touches and the clouds in 2.0: forget their switches.
const GONE = ['clipHistory', 'gameRecap', 'recapMin', 'seasonal', 'seasonRail', 'seasonParticles', 'seasonMain', 'livingCloud'];
if (GONE.some((k) => k in saved)) {
  for (const k of GONE) delete saved[k];
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* keep in memory */ }
}

export function registerExtra(def) {
  if (!def?.key || list.some((d) => d.key === def.key)) return;
  list.push(def);
}

/** How a setting was registered: its label, hint, choices and so on. */
export const extraDef = (key) => list.find((d) => d.key === key);
// The name a setting shows under in Settings, for lists like "what will change".
export const extraLabel = (key) => extraDef(key)?.label;

export function extra(key) {
  if (key in saved) return saved[key];
  return extraDef(key)?.def;
}

export function setExtra(key, value) {
  saved[key] = value;
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* storage full: keep in memory */ }
  window.dispatchEvent(new CustomEvent('aster:extras', { detail: { key, value } }));
}

export const extraKeys = () => list.map((d) => d.key);
