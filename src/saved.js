// Saved settings, checked before anything reads them. This module loads first (main.js): each
// list Aster keeps is looked over, and an entry that isn't what it should be is dropped, so one
// damaged entry can't stop Aster from starting. Settings codes go through the same check
// (settings-code.js).
//
// It also watches the first start after a settings code: if Aster doesn't get going with the new
// settings, the old ones are put back by themselves, because Undo is in Settings and out of reach.

const str = (v) => typeof v === 'string';
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const obj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (str(v) ? v : '');
const HEX = /^#[0-9a-f]{6}$/i;

// Each rule gives back the value with only its good parts, or null when nothing in it can be used.
const list = (fix) => (v) => {
  if (!Array.isArray(v)) return null;
  const good = v.map(fix).filter((x) => x != null);
  return good.length || !v.length ? good : null;
};
const names = list((x) => (str(x) ? x : null));
const entries = (v, ok) => (obj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => ok(x))) : null);

const RULES = {
  extras: (v) => entries(v, (x) => ['boolean', 'string', 'number'].includes(typeof x)),
  railOrder: names,
  railHidden: names,
  myCards: names,
  myCardSizes: (v) => entries(v, str),
  newsSources: list((s) => (obj(s) && str(s.url) ? { ...s, topic: text(s.topic) || 'News', name: text(s.name) } : null)),
  themeMine: list((t) => (obj(t) && str(t.id) && str(t.name) && ['bg', 'c1', 'c2', 'c3', 'accent'].every((k) => HEX.test(t[k])) ? { ...t, onAccent: HEX.test(t.onAccent) ? t.onAccent : t.bg } : null)),
  wxPlace: (v) => (obj(v) && num(v.lat) && num(v.lon) ? { ...v, name: text(v.name) } : null),
  launch: list((a) => (obj(a) && str(a.path) ? { ...a, name: text(a.name) || a.path, icon: text(a.icon) || null } : null)),
  retroColours: (v) => entries(v, (c) => HEX.test(c)),
  moods: (v) => entries(v, (m) => obj(m) && str(m.name)),
  focus: (v) => (obj(v) && num(v.total) && v.total > 0 && (num(v.end) || num(v.left)) ? v : null),
  notes: list((n) => (obj(n) ? {
    ...n,
    title: text(n.title),
    text: text(n.text),
    items: (Array.isArray(n.items) ? n.items : []).filter(obj).map((i) => ({ ...i, text: text(i.text), done: Boolean(i.done) })),
  } : null)),
};

/** A saved value with any damaged parts taken out: the same text when it's fine, null when it can't be used. */
export function mend(key, raw) {
  const rule = Object.hasOwn(RULES, key) ? RULES[key] : null;
  if (!rule) return raw;
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  const good = rule(v);
  if (good === null) return null;
  const now = JSON.stringify(good);
  return now === JSON.stringify(v) ? raw : now;
}

function check() {
  for (const key of Object.keys(RULES)) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) continue;
      const good = mend(key, raw);
      if (good === raw) continue;
      console.warn(`The saved "${key}" was damaged`);
      if (good === null) localStorage.removeItem(key); else localStorage.setItem(key, good);
    } catch (e) { console.error('Saved settings', key, e); }
  }
}

// ---------- The first start after a settings code ----------

/** The settings from before the last code was applied. */
export const UNDO = 'settingsUndo';
/** Set when a code is applied: 'new', then 'tried' once Aster has started to load with it. */
export const TRIAL = 'settingsTrial';
const BACK = 'settingsPutBack'; // for this window only: the old settings were just put back
const START_LIMIT = 30_000;

export const undoInfo = () => { try { const u = JSON.parse(localStorage.getItem(UNDO)); return u?.s ? u : null; } catch { return null; } };

/** Puts the settings from before the last code back, and starts the page again with them. */
export function putBack() {
  for (const [k, v] of Object.entries(undoInfo()?.s ?? {})) {
    try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage full: keep going with the rest */ }
  }
  localStorage.removeItem(UNDO);
  localStorage.removeItem(TRIAL);
  location.reload();
}

let trying = false;
let limit = 0;
function failed() {
  if (!trying) return;
  trying = false;
  clearTimeout(limit);
  sessionStorage.setItem(BACK, '1');
  putBack();
}
// Browsers also report small layout notes this way; those carry no error.
const onError = (e) => { if (e.error) failed(); };

/** Aster has started. True when that took putting the old settings back. */
export function started() {
  trying = false;
  clearTimeout(limit);
  window.removeEventListener('error', onError);
  localStorage.removeItem(TRIAL);
  const back = sessionStorage.getItem(BACK) === '1';
  sessionStorage.removeItem(BACK);
  return back;
}

check();
const trial = localStorage.getItem(TRIAL);
if (trial) {
  trying = true;
  if (trial === 'tried') failed(); // the last start never finished
  else {
    try { localStorage.setItem(TRIAL, 'tried'); } catch { /* storage full: the checks below still run */ }
    window.addEventListener('error', onError);
    limit = setTimeout(failed, START_LIMIT);
  }
}
