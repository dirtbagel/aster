// Plugin panels on the dashboard (1.3), the dashboard window's half. The frames and message
// checks are the same code as My page uses (plugin-broker.js). What differs: this window has
// no commands.js, so a command is relayed to the main window, which checks plugin.json again
// and runs it; now playing and weather arrive from the main window as 'plugin-status', only
// for the plugins this window says it has mounted. fetch and storage go straight to Rust,
// which checks them per plugin itself. See dash-plugin-relay.js and docs/PLUGINS.md.
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { createBroker } from './plugin-broker.js';
import { setPluginPanels } from './dashcfg.js';

const REPLY_MS = 15_000; // the main window is hidden or busy: give up rather than wait forever
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

let list = [];
let dull = false;
let gaming = false;
const status = new Map();  // plugin id → { nowPlaying, weather }, as last pushed by main
const waiting = new Map(); // reqId → resolve, for commands main hasn't answered yet
let seq = 0;
let sent = '';

const pluginOf = (id) => list.find((p) => p.id === id);
const split = (id) => { const i = id.indexOf('/'); return [id.slice(7, i), id.slice(i + 1)]; }; // after "plugin:"

const broker = createBroker({
  plugin: pluginOf,
  command(p, name, args) {
    const reqId = `${Date.now()}-${++seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { waiting.delete(reqId); resolve({ ok: false, reason: 'Aster didn\'t answer in time.' }); }, REPLY_MS);
      waiting.set(reqId, (r) => { clearTimeout(timer); resolve(r); });
      emitTo('main', 'plugin-command', { reqId, plugin: p.id, name, args }).catch(() => { waiting.delete(reqId); clearTimeout(timer); resolve({ ok: false, reason: 'That didn\'t work just now.' }); });
    });
  },
  look: () => ({ dull, calm: calm.matches, gaming, theme: 'dark' }),
  status: (id) => status.get(id)?.nowPlaying,
  weather: (id) => status.get(id)?.weather,
  quiet: () => gaming,
  stopped(id) {
    // Main turns it off and tells the person once; here the panel just says so.
    broker.say(id, `${pluginOf(id)?.name ?? 'A plugin'} stopped working and was turned off.`);
    emitTo('main', 'plugin-stopped', { id }).catch(() => {});
  },
  changed: tellMain,
  noteClass: 'db-sub',
}, (cmd, args) => invoke(cmd, args));

/** Main only pushes data for, and only runs commands from, plugins listed here. */
function tellMain() {
  const ids = [...broker.ids()].sort();
  const key = ids.join();
  if (key === sent) return;
  sent = key;
  emitTo('main', 'plugin-mounted', { plugins: ids }).catch(() => {});
}

/** Reads the plugin list again and tells dashcfg which panels exist. Call before arranging. */
export async function loadDashPlugins() {
  try { list = await invoke('plugins_list'); } catch (e) { console.error('Plugins', e); list = []; }
  const ok = list.filter((p) => p.enabled && !p.error);
  setPluginPanels(ok.flatMap((p) => p.cards.map((c) => ({ id: `plugin:${p.id}/${c.id}`, label: `${p.name}: ${c.name}` }))));
  for (const id of broker.ids()) if (!pluginOf(id)?.enabled) broker.say(id, '');
}

/** Fills a dashboard panel with a plugin's card. */
export function fillPluginPanel(el, id) {
  const [pid, cid] = split(id);
  const card = pluginOf(pid)?.cards.find((c) => c.id === cid);
  const body = document.createElement('div');
  body.className = 'pl-body';
  el.append(body);
  broker.mount(body, pid, cid, card?.sizes?.includes('S') || !card?.sizes?.length ? 'S' : card.sizes[0]);
}
export const clearPluginPanels = () => broker.unmountAll();

/** The window's look changed: Dull, or a game started or ended. */
export function setPluginLook(next) {
  if ('dull' in next) dull = Boolean(next.dull);
  if ('gaming' in next) gaming = Boolean(next.gaming);
  broker.pushLook();
  if (!gaming) { broker.pushAll('status'); broker.pushAll('weather'); } // catch up after a game
}
calm.addEventListener('change', () => broker.pushLook());

listen('plugin-command-reply', (e) => {
  const d = e.payload;
  const done = waiting.get(d?.reqId);
  if (!done) return;
  waiting.delete(d.reqId);
  done({ ok: Boolean(d.ok), reason: typeof d.reason === 'string' ? d.reason : 'That didn\'t work just now.' });
}).catch(console.error);
listen('plugin-status', (e) => {
  status.clear();
  for (const [id, v] of Object.entries(e.payload?.plugins ?? {})) status.set(id, v);
  broker.pushAll('status');
  broker.pushAll('weather');
}).catch(console.error);
