// Plugins, the host side (1.3). A plugin's card runs in a sandboxed iframe with no access to
// Aster; everything it can do goes through the messages handled here. Each message is checked
// against what plugin.json asked for, and who sent it is decided by the frame it came from
// (event.source), never by an id the card writes itself. See docs/PLUGINS.md.
import { invoke } from '@tauri-apps/api/core';
import { calm } from './dom.js';
import { gameCalm } from './ambience.js';
import { nowPlaying, onStatus, runCommand, weatherBrief } from './commands.js';
import { dull, theme } from './state.js';
import { toast } from './util.js';

const HELLO_MS = 10_000;   // a card that hasn't said hello by then is counted as broken
const BURST_MAX = 60;      // more messages than this in one second is counted as broken
const BASE = 'http://asterplugin.localhost';

let list = [];
const mounts = new Set();  // { plugin, cardId, size, frame, box, hello, timer, count, second }
const told = new Set();    // plugins already toasted about this session

const call = (cmd, args) => invoke(cmd, args);
export const pluginList = () => list;
export const pluginOf = (id) => list.find((p) => p.id === id);
const change = () => window.dispatchEvent(new Event('aster:plugins'));

/** Reads the plugins folder again. Frames of plugins that are no longer on are removed. */
export async function loadPlugins() {
  try { list = await call('plugins_list'); } catch (e) { console.error('Plugins', e); list = []; }
  for (const m of [...mounts]) if (!pluginOf(m.plugin)?.enabled) unmount(m.box);
  syncPushes();
  change();
  return list;
}

export async function setEnabled(id, on) {
  await call('plugins_set_enabled', { id, on });
  await loadPlugins();
}

// ---------- Frames ----------
/** Puts a plugin's card into `box`, replacing anything mounted there before. */
export function mountCard(box, pluginId, cardId, size) {
  unmount(box);
  const p = pluginOf(pluginId);
  const card = p?.enabled && !p.error ? p.cards.find((c) => c.id === cardId) : null;
  if (!card) { box.replaceChildren(note('This card isn\'t available. Check Settings › Plugins.')); return null; }
  const frame = document.createElement('iframe');
  frame.className = `pl-frame pl-${size}`;
  frame.title = `${p.name}: ${card.name}`;
  frame.setAttribute('sandbox', 'allow-scripts'); // no same-origin: the card gets an empty identity
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.setAttribute('allow', '');
  frame.src = `${BASE}/${encodeURIComponent(p.id)}/${card.file.split('/').map(encodeURIComponent).join('/')}`;
  const m = { plugin: p.id, cardId, size, frame, box, hello: false, timer: 0, count: 0, second: 0 };
  m.timer = setTimeout(() => { if (!m.hello) stopped(p.id); }, HELLO_MS);
  mounts.add(m);
  box.replaceChildren(frame);
  return m;
}

/** Removes whatever card is mounted in `box`. */
export function unmount(box) {
  for (const m of [...mounts]) {
    if (m.box !== box) continue;
    clearTimeout(m.timer);
    m.frame.src = 'about:blank';
    m.frame.remove();
    mounts.delete(m);
  }
  syncPushes();
}
export function unmountAll() { for (const m of [...mounts]) unmount(m.box); }

const note = (text) => Object.assign(document.createElement('p'), { className: 'mp-wait', textContent: text });

/** A plugin that hung or flooded Aster is turned off, and its cards say so in plain words. */
async function stopped(id) {
  const p = pluginOf(id);
  const name = p?.name ?? 'A plugin';
  const text = `${name} stopped working and was turned off.`;
  for (const m of [...mounts]) {
    if (m.plugin !== id) continue;
    const box = m.box;
    unmount(box);
    box.replaceChildren(note(text));
  }
  try { await call('plugins_set_enabled', { id, on: false }); } catch (e) { console.error('Plugins', e); }
  if (!told.has(id)) { told.add(id); toast(text); }
  // No change() here: My page keeps the message in place until it next redraws.
  try { list = await call('plugins_list'); } catch { /* keep the old list */ }
}

// ---------- Messages from cards ----------
const reply = (m, reqId, ok, extra = {}) => post(m, { type: 'reply', reqId, ok, ...extra });
function post(m, msg) {
  try { m.frame.contentWindow?.postMessage({ aster: 1, ...msg }, '*'); } catch { /* frame is going away */ }
}

window.addEventListener('message', (e) => {
  const m = [...mounts].find((x) => x.frame.contentWindow === e.source);
  if (!m) return; // not one of our cards
  const now = Date.now();
  if (now - m.second > 1000) { m.second = now; m.count = 0; }
  if (++m.count > BURST_MAX) { stopped(m.plugin); return; }
  const d = e.data;
  if (!d || d.aster !== 1 || typeof d.type !== 'string') return;
  handle(m, d).catch((err) => { console.error('Plugin message', err); if (d.reqId != null) reply(m, d.reqId, false, { reason: 'That didn\'t work just now.' }); });
});

async function handle(m, d) {
  const p = pluginOf(m.plugin);
  if (!p?.enabled) return;
  const { reqId } = d;
  if (d.type === 'hello') {
    if (m.hello) return;
    m.hello = true;
    clearTimeout(m.timer);
    post(m, { type: 'init', plugin: p.id, card: m.cardId, size: m.size, access: p.access, look: look() });
    syncPushes();
    pushTo(m);
  } else if (d.type === 'command') {
    if (typeof d.name !== 'string' || !p.access.commands.includes(d.name)) return reply(m, reqId, false, { reason: `${p.name} isn't allowed to use "${String(d.name).slice(0, 40)}".` });
    const r = await runCommand(d.name, d.args ?? {});
    reply(m, reqId, r.ok, r.ok ? {} : { reason: r.reason });
  } else if (d.type === 'fetch') {
    if (typeof d.url !== 'string') return reply(m, reqId, false, { reason: 'The address must be text.' });
    try { reply(m, reqId, true, { data: await call('plugin_fetch', { id: p.id, url: d.url }) }); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
  } else if (d.type === 'storage-get') {
    try { reply(m, reqId, true, { data: await call('plugin_storage_get', { id: p.id }) }); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
  } else if (d.type === 'storage-set') {
    try { await call('plugin_storage_set', { id: p.id, value: d.value ?? null }); reply(m, reqId, true); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
  } else if (reqId != null) reply(m, reqId, false, { reason: 'That message type doesn\'t exist.' });
}

// ---------- Messages to cards ----------
const look = () => ({ dull, calm: calm.matches, gaming: gameCalm(), theme });
const ready = (m, key) => m.hello && pluginOf(m.plugin)?.access?.[key];

/** What one card gets when it says hello, so it never starts blank. */
function pushTo(m) {
  if (gameCalm()) return;
  if (ready(m, 'nowPlaying')) post(m, { type: 'status', nowPlaying: nowPlaying() });
  if (ready(m, 'weather')) post(m, { type: 'weather', brief: weatherBrief() });
}
function pushAll(type) {
  if (gameCalm()) return;
  for (const m of mounts) {
    if (type === 'status' && ready(m, 'nowPlaying')) post(m, { type, nowPlaying: nowPlaying() });
    if (type === 'weather' && ready(m, 'weather')) post(m, { type, brief: weatherBrief() });
  }
}
function pushLook() {
  const l = look();
  for (const m of mounts) if (m.hello) post(m, { type: 'look', ...l });
}

// Listeners exist only while a card needs them, so with no plugin showing nothing runs.
let offStatus = null;
let watching = false;
function syncPushes() {
  const wantStatus = [...mounts].some((m) => pluginOf(m.plugin)?.access?.nowPlaying);
  if (wantStatus && !offStatus) offStatus = onStatus(() => pushAll('status'));
  if (!wantStatus && offStatus) { offStatus(); offStatus = null; }
  const want = mounts.size > 0;
  if (want === watching) return;
  watching = want;
  const f = want ? 'addEventListener' : 'removeEventListener';
  window[f]('aster:weather', onWeather);
  for (const ev of ['aster:dull', 'aster:game', 'aster:extras']) window[f](ev, onLook);
  calm[f]('change', onLook);
  if (want) { themeSeen = theme; watchTheme(true); } else watchTheme(false);
}
const onWeather = () => pushAll('weather');
let lastGaming = false;
function onLook() {
  pushLook();
  const g = gameCalm();
  if (lastGaming && !g) { pushAll('status'); pushAll('weather'); } // catch up after a game
  lastGaming = g;
}
// The light/dark theme has no event of its own; the app's class changes with it.
let themeSeen = theme;
let obs = null;
function watchTheme(on) {
  if (!on) { obs?.disconnect(); obs = null; return; }
  const app = document.getElementById('app');
  obs = new MutationObserver(() => { if (theme !== themeSeen) { themeSeen = theme; pushLook(); } });
  if (app) obs.observe(app, { attributes: true, attributeFilter: ['class'] });
}
