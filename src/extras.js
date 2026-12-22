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

// Hints written as functions are filled in again whenever a setting changes.
const liveHints = new Map(); // key → the newest row's refresher
window.addEventListener('storage', () => liveHints.forEach((put) => put()));

export function registerExtra(def) {
  if (!def?.key || list.some((d) => d.key === def.key)) return;
  list.push(def);
}

// The name a setting shows under in Settings, for lists like "what will change".
export const extraLabel = (key) => list.find((d) => d.key === key)?.label;

export function extra(key) {
  if (key in saved) return saved[key];
  return list.find((d) => d.key === key)?.def;
}

function setExtra(key, value) {
  saved[key] = value;
  try { localStorage.setItem(STORE, JSON.stringify(saved)); } catch { /* storage full: keep in memory */ }
  window.dispatchEvent(new CustomEvent('aster:extras', { detail: { key, value } }));
}

export const extraKeys = () => list.map((d) => d.key);

// Builds the rows for the settings named in `keys`, in that order. `sw` is Settings' own switch
// maker so the look matches; `signal` ends when Settings is drawn again.
export function extrasRows(sw, keys, signal) {
  const rows = [];
  for (const d of keys.map((k) => list.find((x) => x.key === k)).filter(Boolean)) {
    let row;
    if (d.choices) {
      row = document.createElement('div');
      row.className = 'choice-row x-choice';
      const lab = document.createElement('span');
      lab.textContent = d.label;
      const seg = document.createElement('div');
      seg.className = 'seg';
      seg.setAttribute('role', 'radiogroup');
      seg.setAttribute('aria-label', d.label);
      for (const [v, text] of d.choices) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.setAttribute('role', 'radio');
        const mark = () => seg.querySelectorAll('button').forEach((x, i) => { const on = d.choices[i][0] === extra(d.key); x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
        b.onclick = () => { setExtra(d.key, v); mark(); };
        seg.append(b);
        queueMicrotask(mark);
      }
      row.append(lab, seg);
    } else {
      row = sw(d.label, () => !!extra(d.key), (on) => setExtra(d.key, on));
    }
    if (d.hint) {
      // A hint can be a function, for text that follows a setting (such as °F or °C).
      const put = () => { row.title = typeof d.hint === 'function' ? d.hint() : d.hint; };
      put();
      if (typeof d.hint === 'function') liveHints.set(d.key, put);
    }
    row.dataset.extra = d.key;
    if (d.parent) {
      // Shows only while the switch it belongs to is on.
      row.classList.add('x-sub');
      row.hidden = !extra(d.parent);
      window.addEventListener('aster:extras', () => { row.hidden = !extra(d.parent); }, { signal });
    }
    rows.push(row);
  }
  return rows;
}
