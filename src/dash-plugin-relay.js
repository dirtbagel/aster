// Plugin panels on the dashboard (1.3), the main window's half. The dashboard shows the cards
// but can't run commands or read what's playing: commands.js lives here. So this file
//  - tells the dashboard which plugin cards exist (the panel picker) via 'dash-config',
//  - runs commands the dashboard relays ('plugin-command'), checking plugin.json again here
//    because the dashboard window is never trusted, and answers with 'plugin-command-reply',
//  - pushes now playing and weather ('plugin-status') only for plugins the dashboard says it
//    has mounted, and only what each one's manifest asked for.
// With the dashboard closed, or no plugin panel on it, nothing here listens or works.
import { emit, emitTo, listen } from '@tauri-apps/api/event';
import { gameCalm } from './ambience.js';
import { nowPlaying, onStatus, runCommand, weatherBrief } from './commands.js';
import { setPluginPanels } from './dashcfg.js';
import { pluginList, pluginOf, stopped } from './plugins.js';

let mounted = new Set(); // plugin ids the dashboard has a frame for
let offStatus = null;
let watching = false;

const live = () => [...mounted].map(pluginOf).filter((p) => p?.enabled && !p.error);

/** What each mounted plugin may see, nothing more. Skipped while a game runs. */
function push() {
  if (gameCalm() || !mounted.size) return;
  const plugins = {};
  let np, wx;
  for (const p of live()) {
    const out = {};
    if (p.access.nowPlaying) out.nowPlaying = np ??= nowPlaying();
    if (p.access.weather) out.weather = wx ??= weatherBrief();
    plugins[p.id] = out;
  }
  emitTo('dash', 'plugin-status', { plugins }).catch(() => {});
}

// Listeners exist only while the dashboard shows a plugin that needs them.
function sync() {
  const wantStatus = live().some((p) => p.access.nowPlaying);
  if (wantStatus && !offStatus) offStatus = onStatus(push);
  if (!wantStatus && offStatus) { offStatus(); offStatus = null; }
  const want = live().length > 0;
  if (want !== watching) {
    watching = want;
    const f = want ? 'addEventListener' : 'removeEventListener';
    window[f]('aster:weather', push);
    window[f]('aster:game', push); // catches the dashboard up when a game ends (push skips while it runs)
  }
  if (want) push();
}

async function onCommand({ payload: d }) {
  const reply = (ok, reason) => emitTo('dash', 'plugin-command-reply', { reqId: d?.reqId, ok, reason }).catch(() => {});
  if (!d || typeof d.plugin !== 'string' || typeof d.name !== 'string') return reply(false, 'That didn\'t work just now.');
  const p = pluginOf(d.plugin);
  if (!p?.enabled || p.error || !mounted.has(p.id)) return reply(false, 'That plugin isn\'t showing.');
  if (!p.access.commands.includes(d.name)) return reply(false, `${p.name} isn't allowed to use "${d.name.slice(0, 40)}".`);
  const r = await runCommand(d.name, d.args ?? {});
  reply(r.ok, r.ok ? undefined : r.reason);
}

window.addEventListener('aster:plugins', () => {
  setPluginPanels(pluginList().filter((p) => p.enabled && !p.error).flatMap((p) => p.cards.map((c) => ({ id: `plugin:${p.id}/${c.id}`, label: `${p.name}: ${c.name}` }))));
  mounted = new Set([...mounted].filter((id) => pluginOf(id)?.enabled));
  sync();
  emit('dash-config', {}).catch(() => {}); // the dashboard reads the list again and redraws
});

for (const [name, fn] of [
  ['plugin-command', onCommand],
  ['plugin-mounted', (e) => { mounted = new Set(Array.isArray(e.payload?.plugins) ? e.payload.plugins.filter((id) => typeof id === 'string') : []); sync(); }],
  ['plugin-stopped', (e) => { if (typeof e.payload?.id === 'string') stopped(e.payload.id); }],
  ['dash-closed', () => { mounted = new Set(); sync(); }],
]) listen(name, fn).catch(console.error);
