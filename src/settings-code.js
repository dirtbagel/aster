// Settings › About › Back up and share: turns your settings into one line of text
// (a settings code) you can copy, paste on another PC or keep in a small
// .aster-settings file, and puts a code's settings back.
//
// A code is ASTER1-<payload>-<check>. The payload is the settings as JSON
// ({ v: 1, app: version, s: { key: value } }), squeezed with deflate-raw and
// written in base64url; the check is the payload's CRC32 in hex, so a code that
// was cut off or mistyped is caught before anything changes.
//
// Which settings go in is a DENYLIST: everything in localStorage is included
// unless it is listed below, so settings added later travel without changes here.
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { APP_VERSION } from './state.js';
import { extraLabel } from './extras.js';
import { btn as button } from './set-ui.js';
import { toast } from './util.js';
import { play } from './sounds.js';
import { TRIAL, UNDO, mend, putBack, undoInfo } from './saved.js';
import './settings-code.css';

const PREFIX = 'ASTER1-';
const WEATHER = 'wxPlace';       // only included when the person ticks it
const MAX_VALUE = 4096;          // longer values are caches or pictures, not settings

// Never in a code, by group:
const DENY = new Set([
  // Private: notes from before 2.1, and what you listen to and play.
  'notes', 'noteOpen', 'listenLog', 'listenSongs', 'playLog', 'lastGame', 'moods', 'notGames', 'songMoods', 'playerApps',
  // Tied to this PC: pinned programs on the Launcher, and the Stream Deck / plugin connection.
  'launch', 'controlOn',
  // Where windows sit, and where you were in the app.
  'dashX', 'dashY', 'page', 'setCat', 'setAt',
  // One-time markers (welcome shown, today's card shown, alerts already sent, invite dismissed)
  // and a running focus timer: they describe this PC's day, not how you like Aster.
  'welcomed', 'setupFor', 'dailyShown', 'skyAlerted', 'pcInviteNo', 'focus', 'wakeFired',
  // Saved copies of things fetched from the internet, rebuilt on their own.
  'themePalettes', 'kpCache', 'routeCache', 'mapTiles', 'newsThumbs',
  // This feature's own undo copy, and the mark that a code is being tried (saved.js).
  UNDO, TRIAL,
]);
// Families of keys kept out by name, including ones added later: anything Spotify
// (its connection and Client ID must never leave this PC), plugin pairing,
// caches, update state, window size and position, and history.
const DENY_LIKE = [/spotify/i, /^plugin/i, /pair/i, /token/i, /secret/i, /cache/i, /^worldKeep:/, /^update/i, /^win(dow)?[A-Z]/, /history/i, /log$/i];

const denied = (key) => DENY.has(key) || DENY_LIKE.some((r) => r.test(key));

// Friendly names for the change list; keys not named here are spelled out from their name.
const NAMES = {
  style: 'Style', retroTheme: 'Retromorphism colours', retroAccent: 'Retromorphism main colour', retroColours: 'Retromorphism colours you changed', retroWear: 'Retromorphism wear', retroViz: 'Retromorphism visualizer', theme: 'Light or dark', dull: 'Dull mode', dullGaming: 'Dull mode while gaming', breath: 'Breathing light',
  ignoredApps: 'Ignored apps', viz: 'Visualizer', vizStyle: 'Visualizer style', vizGrad: 'Visualizer colours', vizInt: 'Visualizer strength',
  nightDim: 'Dim at night', nightFrom: 'Dim from', nightTo: 'Dim until',
  themePreset: 'Theme', themeSrc: 'Theme colours from', themeWhen: 'When the theme shows', themeMine: 'Your themes',
  dashLayout: 'Dashboard layout', dashPanels: 'Dashboard panels', dashOnTop: 'Dashboard on top',
  myCards: 'My page cards', myCardSizes: 'My page card sizes', myPlayerSize: 'My page player size', myPlayerPlace: 'My page player place', myPageWidth: 'My page width', railOrder: 'Sidebar order', railHidden: 'Sidebar pages',
  newsSources: 'News sources', newsTopic: 'News topic', globalKeys: 'Shortcuts', mediaKeys: 'Media keys',
  wheelVol: 'Scroll for volume', tempUnit: 'Temperature unit', focusLen: 'Focus minutes', focusChime: 'Focus chime',
  focusGlow: 'Focus glow', pingTo: 'Ping address', locked: 'Lock the window', pinned: 'Keep on top',
  autoUpdate: 'Update automatically', worldView: 'World view', [WEATHER]: 'Weather place',
  layout: 'Layout', layoutArt: 'Art size', layoutCtrls: 'Controls', layoutQueue: 'Up next', idleAfter: 'Idle screen',
  accentMode: 'Accent', accentMine: 'Accent colour', glass: 'Glass', corners: 'Corners', textSize: 'Text size',
  clockFace: 'Clock face', clockHours: 'Clock hours', clockDate: 'Clock date', clockSecs: 'Clock seconds',
  clockSmooth: 'Smooth seconds hand', clockSong: 'Song under the clock', clockBg: 'Clock background',
  deskWx: 'Weather under the desk clock', deskSong: 'Song under the desk clock',
};
const spell = (key) => {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const nameOf = (key) => NAMES[key] ?? spell(key);

// ---------- Reading and writing the code ----------

// CRC32 (the usual zip/PNG one), to catch codes that were cut off or mistyped.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (text) => {
  let c = 0xffffffff;
  for (let i = 0; i < text.length; i++) c = CRC_TABLE[(c ^ text.charCodeAt(i)) & 0xff] ^ (c >>> 8);
  return ((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
};

const squeeze = async (bytes, how) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(how)).arrayBuffer());
const toB64url = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (text) => {
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
};

// The settings a code would carry right now.
function current(withWeather) {
  const s = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key == null || denied(key) || (key === WEATHER && !withWeather)) continue;
    const v = localStorage.getItem(key);
    if (v != null && v.length <= MAX_VALUE) s[key] = v;
  }
  return s;
}

async function makeCode(withWeather = false) {
  const json = JSON.stringify({ v: 1, app: APP_VERSION, s: current(withWeather) });
  const payload = toB64url(await squeeze(new TextEncoder().encode(json), new CompressionStream('deflate-raw')));
  return `${PREFIX}${payload}-${crc32(payload)}`;
}

// Reads a code. Throws a plain message when it isn't one, or isn't whole.
async function readCode(raw) {
  const code = String(raw ?? '').replace(/\s+/g, '');
  if (!code) throw new Error('Paste a settings code first.');
  if (/^ASTER([2-9]|\d{2,})-/i.test(code)) throw new Error('This code was made by a newer Aster. Update Aster to use it.');
  if (!code.startsWith(PREFIX)) {
    if (/^aster/i.test(code)) throw new Error("This code isn't complete. Copy it again, all of it.");
    throw new Error("That doesn't look like an Aster settings code.");
  }
  const body = code.slice(PREFIX.length);
  const cut = body.lastIndexOf('-');
  const payload = body.slice(0, cut), check = body.slice(cut + 1);
  if (cut < 1 || !/^[0-9a-f]{8}$/i.test(check) || crc32(payload) !== check.toLowerCase()) throw new Error("This code isn't complete. Copy it again, all of it.");
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(await squeeze(fromB64url(payload), new DecompressionStream('deflate-raw'))));
  } catch {
    throw new Error("This code isn't complete. Copy it again, all of it.");
  }
  if (!data || typeof data.s !== 'object' || data.s === null) throw new Error("This code isn't complete. Copy it again, all of it.");
  return data;
}

// Is version a newer than b? (1.4.0 vs 1.3.2; a pre-release tag after a dash is ignored)
const newer = (a, b) => {
  const p = (v) => String(v || '').split('-')[0].split('.').map((n) => Number(n) || 0);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

// What applying the code would do: { set: {key: value|null}, names: [...], count, bad: [...] }.
// A code mirrors the PC it came from, so settings it doesn't carry go back to
// their defaults here — except the weather place (only sent when ticked) and
// long values (never sent), which are left alone. So is a setting whose value in the
// code is damaged (saved.js checks each one): `bad` names those.
function plan(data) {
  const incoming = {};
  const bad = new Set();
  for (const [k, v] of Object.entries(data.s)) {
    if (typeof v !== 'string' || denied(k) || v.length > MAX_VALUE) continue;
    const good = mend(k, v);
    if (good === null) bad.add(k); else incoming[k] = good;
  }
  const mine = current(false);
  const set = {};
  for (const [k, v] of Object.entries(incoming)) if (localStorage.getItem(k) !== v) set[k] = v;
  for (const k of Object.keys(mine)) if (!(k in incoming) && !bad.has(k)) set[k] = null;
  // The 'extras' store holds many settings in one; count and name them one by one.
  const names = [];
  let count = 0;
  for (const k of Object.keys(set)) {
    if (k !== 'extras') { count++; names.push(nameOf(k)); continue; }
    let a = {}, b = {};
    try { a = JSON.parse(localStorage.getItem('extras') || '{}') || {}; } catch { /* treat as empty */ }
    try { b = JSON.parse(set.extras || '{}') || {}; } catch { /* treat as empty */ }
    for (const x of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[x]) === JSON.stringify(b[x])) continue;
      count++;
      names.push(extraLabel(x) ?? spell(x));
    }
  }
  return { set, count, names: [...new Set(names)], bad: [...bad].map((k) => (k === 'extras' ? 'Switches' : nameOf(k))), newer: Boolean(APP_VERSION) && newer(data.app, APP_VERSION) };
}

// Applies a plan, keeping what it replaces so Undo can put it back, then reloads
// so every part of Aster starts again with the new settings.
export function apply(p) {
  const before = {};
  for (const k of Object.keys(p.set)) before[k] = localStorage.getItem(k);
  try {
    localStorage.setItem(UNDO, JSON.stringify({ at: Date.now(), s: before }));
    for (const [k, v] of Object.entries(p.set)) {
      if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    }
    localStorage.setItem(TRIAL, 'new'); // the next start puts the old ones back if it fails
  } catch {
    toast('Those settings could not be saved');
    return;
  }
  location.reload();
}

// ---------- Settings › About › Back up and share ----------

const row = (label, desc, ...right) => {
  const r = document.createElement('div');
  r.className = 'choice-row set-action';
  r.append(Object.assign(document.createElement('span'), { textContent: label }));
  if (desc) r.dataset.desc = desc;
  const wrap = document.createElement('span');
  wrap.className = 'sc-btns';
  wrap.append(...right);
  r.append(wrap);
  return r;
};
const listNames = (names) => {
  if (names.length <= 6) return names.join(', ');
  return `${names.slice(0, 6).join(', ')} and ${names.length - 6} more`;
};

let withWeather = false;

export function settingsCodeGroup(group, sw) {
  // The box where a pasted or loaded code is checked and shown before it applies.
  const box = document.createElement('div');
  box.className = 'sc-use';
  const input = document.createElement('textarea');
  input.className = 'sc-input';
  input.rows = 2;
  input.spellcheck = false;
  input.placeholder = 'Paste a settings code (ASTER1-…)';
  input.setAttribute('aria-label', 'Settings code');
  const check = button('Check code', () => look(input.value));
  const out = document.createElement('div');
  out.className = 'sc-out';
  out.setAttribute('aria-live', 'polite');
  box.append(input, check, out);

  const say = (text, bad = false) => {
    out.replaceChildren(Object.assign(document.createElement('p'), { className: bad ? 'sc-msg sc-bad' : 'sc-msg', textContent: text }));
  };
  async function look(text) {
    let data;
    try { data = await readCode(text); } catch (e) { say(e.message, true); return; }
    const p = plan(data);
    const bad = p.bad.length ? `Part of this code is damaged, so this stays as you have it: ${listNames(p.bad)}.` : '';
    if (!p.count) { say(bad || 'This code has the same settings you have now. Nothing to change.', Boolean(bad)); return; }
    out.replaceChildren();
    const msg = document.createElement('p');
    msg.className = 'sc-msg';
    msg.textContent = `${p.count === 1 ? '1 setting' : `${p.count} settings`} will change: ${listNames(p.names)}.`;
    out.append(msg);
    if (bad) out.append(Object.assign(document.createElement('p'), { className: 'sc-msg sc-bad', textContent: bad }));
    if (p.newer) out.append(Object.assign(document.createElement('p'), { className: 'sc-msg sc-note', textContent: 'Made by a newer Aster; some settings may not apply here.' }));
    out.append(Object.assign(document.createElement('p'), { className: 'sc-msg sc-note', textContent: 'Aster reloads to use them. You can undo this here afterwards.' }));
    const acts = document.createElement('span');
    acts.className = 'sc-btns';
    acts.append(button('Apply', () => { play('tap'); apply(p); }, { cls: 'set-btn sc-go' }), button('Cancel', () => { out.replaceChildren(); play('tap'); }));
    out.append(acts);
  }

  const copy = button('Copy', async () => {
    try {
      await navigator.clipboard.writeText(await makeCode(withWeather));
      toast('Settings code copied');
      play('tap');
    } catch (e) { toast(`The code couldn't be copied: ${e?.message ?? e}`); }
  });
  const toFile = button('Save to file', async () => {
    const path = await save({ title: 'Save Aster settings', defaultPath: 'Aster settings.aster-settings', filters: [{ name: 'Aster settings', extensions: ['aster-settings'] }] }).catch(() => null);
    if (!path) return;
    try {
      await invoke('settings_file_save', { path, text: `${await makeCode(withWeather)}\n` });
      toast('Settings saved');
    } catch (e) { toast(String(e)); }
  });
  const fromFile = button('Load from file', async () => {
    const path = await open({ multiple: false, title: 'Load Aster settings', filters: [{ name: 'Aster settings', extensions: ['aster-settings'] }] }).catch(() => null);
    if (!path) return;
    try {
      input.value = (await invoke('settings_file_load', { path })).trim();
      look(input.value);
    } catch (e) { say(String(e), true); }
  });

  const weather = sw('Include my weather place', () => withWeather, (on) => { withWeather = on; });
  weather.dataset.desc = 'Off: the code leaves out where you are, so it is safe to share.';
  const rows = [
    row('Copy settings code', 'One line of text with your settings. Paste it into Aster on another PC, or share it. It never has your Spotify sign-in, pinned apps or history.', copy),
    weather,
    row('Use a settings code', 'Shows what will change before anything does.'),
    box,
    row('Settings file', 'The same code, kept in a small .aster-settings file.', toFile, fromFile),
  ];
  const u = undoInfo();
  if (u) {
    const when = new Date(u.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    rows.push(row('Undo the last code', `Puts back the settings you had before ${when}.`, button('Undo', () => { play('tap'); putBack(); })));
  }
  return group('', rows);
}
