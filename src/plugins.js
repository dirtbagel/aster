// Plugins, the main window's side (1.3): the list, on/off, and what gets pushed to cards.
// The frames and message checks live in plugin-broker.js, shared with the dashboard window.
// See docs/PLUGINS.md.
import { invoke } from '@tauri-apps/api/core';
import { calm } from './dom.js';
import { gameCalm } from './ambience.js';
import { nowPlaying, onStatus, runCommand, weatherBrief } from './commands.js';
import { createBroker } from './plugin-broker.js';
import { dull, theme } from './state.js';
import { toast } from './util.js';


let list = [];
const told = new Set();    // plugins already toasted about this session

const call = (cmd, args) => invoke(cmd, args);
export const pluginList = () => list;
export const pluginOf = (id) => list.find((p) => p.id === id);
// aster:plugin-themes also fires when a plugin is stopped, so its colour presets go with it.
const change = () => {
  window.dispatchEvent(new Event('aster:plugins'));
  window.dispatchEvent(new Event('aster:plugin-themes'));
};

const look = () => ({ dull, calm: calm.matches, gaming: gameCalm(), theme });
const broker = createBroker({
  plugin: pluginOf,
  command: (_p, name, args) => runCommand(name, args),
  look,
  status: () => nowPlaying(),
  weather: () => weatherBrief(),
  quiet: gameCalm,
  stopped: (id) => stopped(id),
  changed: () => syncPushes(),
  noteClass: 'mp-wait',
}, call);

/** Reads the plugins folder again. Frames of plugins that are no longer on are removed. */
export async function loadPlugins() {
  try { list = await call('plugins_list'); } catch (e) { console.error('Plugins', e); list = []; }
  for (const id of broker.ids()) if (!pluginOf(id)?.enabled) broker.say(id, '');
  syncPushes();
  change();
  return list;
}

export async function setEnabled(id, on) {
  await call('plugins_set_enabled', { id, on });
  await loadPlugins();
}

/** Puts a plugin's card into `box`, replacing anything mounted there before. */
export const mountCard = (box, pluginId, cardId, size) => broker.mount(box, pluginId, cardId, size);
export const unmount = (box) => broker.unmount(box);
export const unmountAll = () => broker.unmountAll();

/** A plugin that hung or flooded Aster is turned off, and its cards say so in plain words. */
export async function stopped(id) {
  const p = pluginOf(id);
  const text = `${p?.name ?? 'A plugin'} stopped working and was turned off.`;
  broker.say(id, text);
  try { await call('plugins_set_enabled', { id, on: false }); } catch (e) { console.error('Plugins', e); }
  if (!told.has(id)) { told.add(id); toast(text); }
  // No change() here: My page keeps the message in place until it next redraws.
  try { list = await call('plugins_list'); } catch { /* keep the old list */ }
  window.dispatchEvent(new Event('aster:plugin-themes'));
}

// ---------- Messages to cards ----------
// Listeners exist only while a card needs them, so with no plugin showing nothing runs.
let offStatus = null;
let watching = false;
function syncPushes() {
  const wantStatus = broker.wants('nowPlaying');
  if (wantStatus && !offStatus) offStatus = onStatus(() => broker.pushAll('status'));
  if (!wantStatus && offStatus) { offStatus(); offStatus = null; }
  const want = broker.size() > 0;
  if (want === watching) return;
  watching = want;
  const f = want ? 'addEventListener' : 'removeEventListener';
  window[f]('aster:weather', onWeather);
  for (const ev of ['aster:dull', 'aster:game', 'aster:extras']) window[f](ev, onLook);
  calm[f]('change', onLook);
  if (want) { themeSeen = theme; watchTheme(true); } else watchTheme(false);
}
const onWeather = () => broker.pushAll('weather');
let lastGaming = false;
function onLook() {
  broker.pushLook();
  const g = gameCalm();
  if (lastGaming && !g) { broker.pushAll('status'); broker.pushAll('weather'); } // catch up after a game
  lastGaming = g;
}
// The light/dark theme has no event of its own; the app's class changes with it.
let themeSeen = theme;
let obs = null;
function watchTheme(on) {
  if (!on) { obs?.disconnect(); obs = null; return; }
  const app = document.getElementById('app');
  obs = new MutationObserver(() => { if (theme !== themeSeen) { themeSeen = theme; broker.pushLook(); } });
  if (app) obs.observe(app, { attributes: true, attributeFilter: ['class'] });
}
