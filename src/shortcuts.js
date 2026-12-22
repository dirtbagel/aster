// Global shortcuts (1.3): keys that work from any app. Off until you set one. Each of the
// actions below runs the same command the buttons and plugins use. Shortcuts are let go
// while a game is in front, so the game gets its keys, and taken again when it ends.
import { register, unregister } from '@tauri-apps/plugin-global-shortcut';
import { runAndTell } from './commands.js';
import { isGaming } from './launcher.js';
import { mk, toast } from './util.js';
import './plugins.css';

const ACTIONS = [
  ['play-pause', 'Play or pause'], ['next', 'Next song'], ['previous', 'Previous song'],
  ['volume-up', 'Volume up'], ['volume-down', 'Volume down'], ['mute', 'Mute'],
  ['like', 'Like song'], ['show-hide', 'Show or hide Aster'], ['desk-clock', 'Show desk clock'],
  ['sleep-15', 'Sleep timer: 15 minutes'], ['sleep-30', 'Sleep timer: 30 minutes'], ['sleep-60', 'Sleep timer: 60 minutes'],
  ['sleep-end-of-song', 'Sleep timer: end of song'], ['sleep-cancel', 'Cancel the sleep timer'],
  ['phone-link-off', 'Phone link off'], ['phone-link-reset', 'Disconnect all phones'],
];
const TAKEN = 'Those keys are already used by Windows or another app.';

let keys = load(); // { action: accelerator }
let held = false; // true while a game has the keys and ours are let go
let capturing = null; // the action whose keys are being picked
let note = ''; // a message to show under the row being set
let stopPicking = null; // stops waiting for keys, while one is being picked

function load() {
  try {
    const o = JSON.parse(localStorage.getItem('globalKeys') || '{}');
    return Object.fromEntries(ACTIONS.filter(([a]) => typeof o?.[a] === 'string' && o[a]).map(([a]) => [a, o[a]]));
  } catch { return {}; }
}
const save = () => localStorage.setItem('globalKeys', JSON.stringify(keys));

const handler = (action) => (e) => { if (e.state === 'Pressed') runAndTell(action); };
const on = (action, acc) => register(acc, handler(action));

/** How a shortcut reads to people: Ctrl+Alt+P. */
const words = (acc) => acc.replace('CommandOrControl', 'Ctrl').replace('Super', 'Win');

/** Turns a key press into an accelerator, or says why not. Returns { acc } or { error } or null (keep waiting). */
function accelerator(e) {
  const c = e.code;
  if (/^(Shift|Control|Alt|Meta|OS)(Left|Right)$/.test(c)) return null;
  if (c.startsWith('Media') || c.startsWith('Audio') || c.startsWith('Launch')) return { error: 'Those keys are handled by the Media keys switch.' };
  let key = c;
  if (/^Key[A-Z]$/.test(c)) key = c.slice(3);
  else if (/^Digit\d$/.test(c)) key = c.slice(5);
  const fn = /^F(\d+)$/.exec(c);
  const alone = fn && Number(fn[1]) >= 13 && Number(fn[1]) <= 24;
  const mods = [];
  if (e.ctrlKey) mods.push('CommandOrControl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  if (!mods.length && !alone) return { error: 'Use Ctrl, Alt, Shift or Win with a key. F13 to F24 work alone.' };
  const acc = [...mods, key].join('+');
  return needed(acc) ? { error: needed(acc) } : { acc };
}

// Keys people need in every app: a shortcut on one of them would take it away from typing and editing.
const EDITING = new Set([...'ACFNOPSTVWXYZ', 'Backspace', 'Delete', 'Insert', 'Enter', 'Tab'].map((k) => `CommandOrControl+${k}`).concat('Alt+Tab', 'Alt+F4'));
function needed(acc) {
  if (/^Shift\+(?!F\d+$)/.test(acc)) return 'Shift alone is for typing. Add Ctrl, Alt or Win.';
  if (EDITING.has(acc)) return `${words(acc)} is used in most apps, so it can't be a shortcut here. Try adding Alt or Shift.`;
  return '';
}

async function release(list) {
  for (const acc of list) await unregister(acc).catch(() => {});
}

/** Registers every saved shortcut. A failure toasts once and leaves the rest working. */
export async function startShortcuts() {
  held = isGaming();
  if (!held) {
    for (const [a, acc] of Object.entries(keys)) {
      try { await on(a, acc); } catch (e) { console.error('Global shortcut', a, e); toast(`${words(acc)} is no longer free, so it isn't working.`); }
    }
  }
}

async function onGame() {
  const g = isGaming();
  if (g === held || !Object.keys(keys).length) { held = g; return; }
  held = g;
  if (g) await release(Object.values(keys));
  else for (const [a, acc] of Object.entries(keys)) await on(a, acc).catch((e) => console.error('Global shortcut', a, e));
}

/** Sets or clears one action's shortcut. Returns an error sentence, or '' when it worked. */
async function assign(action, acc) {
  const old = keys[action];
  if (acc === old) return '';
  if (acc) {
    const other = Object.entries(keys).find(([a, k]) => a !== action && k === acc);
    if (other) return `${words(acc)} is already used for "${ACTIONS.find(([a]) => a === other[0])[1]}".`;
    if (!held && old) await unregister(old).catch(() => {});
    try {
      await on(action, acc);
      if (held) await unregister(acc).catch(() => {}); // only a test while a game has the keys
    } catch (e) {
      console.error('Global shortcut', e);
      if (!held && old) await on(action, old).catch(() => {});
      return TAKEN;
    }
    keys[action] = acc;
  } else {
    if (!held && old) await unregister(old).catch(() => {});
    delete keys[action];
  }
  save();
  return '';
}

// Waits for the keys of one action. It stops for a usable key, Esc, another row, a click anywhere
// else, another page, or Aster losing the focus, so it never takes keys meant for something else.
function capture(action, again) {
  stopPicking?.();
  capturing = action;
  note = '';
  const stop = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('aster:page', cancel);
    if (stopPicking === stop) stopPicking = null;
    capturing = null;
  };
  const cancel = () => { stop(); again(); };
  // Let the click do its work first: drawing Settings again now would take away what was clicked.
  const onClick = (e) => { if (!e.target.closest?.('.gk-pick')) { stop(); setTimeout(again); } };
  const onKey = async (e) => {
    // The row went out of sight some other way: these keys aren't for us.
    if (!document.querySelector('.gk-pick.picking')?.checkVisibility()) { cancel(); return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') { cancel(); return; }
    const r = accelerator(e);
    if (!r) return;
    stop(); // before the keys are tried, so the next press isn't taken as well
    note = r.error ?? await assign(action, r.acc);
    again();
  };
  stopPicking = stop;
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('aster:page', cancel);
  again();
}

/** The "Global shortcuts" group for Settings › Keyboard. `again` redraws Settings. */
export function globalKeysGroup(group, again) {
  const rows = ACTIONS.map(([action, label]) => {
    const row = mk('div', 'choice-row set-action');
    row.append(mk('span', 'set-lab', label));
    const tools = mk('span', 'pl-btns');
    const pick = mk('button', `set-btn gk-pick${capturing === action ? ' picking' : ''}`, capturing === action ? 'Press the keys…' : keys[action] ? words(keys[action]) : 'Not set');
    pick.type = 'button';
    pick.setAttribute('aria-label', `${label}: ${keys[action] ? words(keys[action]) : 'not set'}. Choose new keys`);
    pick.onclick = () => capture(action, again);
    tools.append(pick);
    if (keys[action]) {
      const clear = mk('button', 'set-btn', 'Clear');
      clear.type = 'button';
      clear.setAttribute('aria-label', `Clear the ${label} shortcut`);
      clear.onclick = async () => { await assign(action, ''); note = ''; again(); };
      tools.append(clear);
    }
    row.append(tools);
    return row;
  });
  const foot = capturing ? 'Press Ctrl, Alt, Shift or Win with a key. Esc cancels.' : note || 'Work from any app. They pause while a game is in front, so the game keeps its keys.';
  return group('Global shortcuts', rows, foot);
}

window.addEventListener('aster:game', onGame);
