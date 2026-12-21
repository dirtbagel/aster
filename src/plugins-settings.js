// Settings › Plugins (1.3): the import buttons and one row per plugin. Everything a plugin
// wrote (name, author, description, error) is put in with textContent, never as HTML.
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { loadPlugins, pluginList, setEnabled } from './plugins.js';
import { COMMANDS } from './commands.js';
import { toast } from './util.js';
import { play } from './sounds.js';
import './plugins.css';

const NOTICE = 'Plugins are made by other people. Aster doesn\'t check, review or approve them, so only add ones you trust.';
const PLAY_CMDS = ['play-pause', 'play', 'pause', 'next', 'previous', 'sleep-15', 'sleep-30', 'sleep-60', 'sleep-end-of-song', 'sleep-cancel'];

let asking = null; // { kind: 'replace' | 'remove', id, name, path } while a question is showing
let busy = false;

const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const btn = (text, fn, label) => {
  const b = mk('button', 'set-btn', text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.onclick = fn;
  return b;
};

/** What a plugin may do, in plain words, one phrase each. */
export function accessWords(a) {
  const out = [];
  if (a.nowPlaying) out.push('Reads what\'s playing');
  if (a.weather) out.push('Reads the weather');
  for (const h of a.hosts ?? []) out.push(`Connects to ${h}`);
  const cmds = a.commands ?? [];
  const known = cmds.filter((c) => COMMANDS.some((k) => k.name === c));
  if (known.some((c) => PLAY_CMDS.includes(c))) out.push('Can play, pause and skip');
  if (known.some((c) => c.startsWith('volume') || c === 'mute')) out.push('Can change the volume');
  if (known.includes('like')) out.push('Can like songs on Spotify');
  if (known.some((c) => ['open-page', 'dull', 'dashboard', 'keep-on-top', 'show-hide', 'desk-clock'].includes(c))) out.push('Can change pages and window settings');
  return out.length ? out : ['Asks for no access'];
}

/** Settings groups for the Plugins category. `again` redraws Settings. */
export function pluginsGroups(group, again) {
  const top = mk('div', 'choice-row set-action pl-top');
  top.append(mk('span', 'set-lab', 'Import plugin'));
  const pick = (directory) => () => importFrom(directory, again);
  const tools = mk('span', 'pl-btns');
  tools.append(btn('Folder…', pick(true), 'Import a plugin folder'), btn('Zip file…', pick(false), 'Import a plugin zip file'));
  top.append(tools);
  const folder = mk('div', 'choice-row set-action');
  folder.append(mk('span', 'set-lab', 'Plugins folder'), btn('Open', () => invoke('plugins_open_folder').catch((e) => toast(String(e)))));
  const rows = [top, folder];
  if (asking?.kind === 'replace') rows.push(question(`Replace ${asking.name}? Its settings and saved data are kept.`, 'Replace', async () => { const a = asking; asking = null; await doImport(a.path, true, again); }, again));
  const groups = [group('', rows, NOTICE)];
  const list = pluginList();
  groups.push(group('Your plugins', list.length ? list.map((p) => row(p, again)) : [mk('p', 'set-note', 'None yet. Import a folder or zip, or put a plugin folder in the plugins folder.')]));
  return groups;
}

function question(text, yes, onYes, again) {
  const r = mk('div', 'choice-row set-action');
  r.append(mk('span', 'set-lab', text));
  const b = mk('span', 'pl-btns');
  b.append(btn(yes, onYes), btn('Cancel', () => { asking = null; again(); }));
  r.append(b);
  return r;
}

function row(p, again) {
  if (asking?.kind === 'remove' && asking.id === p.id) {
    return question(`Remove ${p.name}? Its files and saved data are deleted.`, 'Remove', async () => {
      asking = null;
      try { await invoke('plugins_remove', { id: p.id }); } catch (e) { toast(String(e)); }
      await loadPlugins();
    }, again);
  }
  const r = mk('div', 'choice-row pl-row');
  const lab = mk('span', 'set-lab');
  if (p.error) {
    lab.append(document.createTextNode(p.name || p.folder), Object.assign(mk('small', 'set-desc pl-bad'), { textContent: p.error }));
  } else {
    lab.append(document.createTextNode(p.name),
      mk('small', 'set-desc', `${p.version} · ${p.author}`),
      mk('small', 'set-desc', p.description),
      mk('small', 'set-desc', accessWords(p.access).join(' · ')));
  }
  r.append(lab);
  const box = mk('span', 'pl-btns');
  if (!p.error) {
    const sw = mk('button', 'toggle-item');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-label', `${p.name} on or off`);
    sw.setAttribute('aria-checked', String(p.enabled));
    sw.append(mk('span', 'switch'));
    sw.querySelector('.switch').setAttribute('aria-hidden', 'true');
    sw.onclick = async () => {
      try { await setEnabled(p.id, !p.enabled); play(!p.enabled ? 'on' : 'off'); } catch (e) { toast(String(e)); }
    };
    box.append(sw);
  }
  box.append(btn('Remove', () => { asking = { kind: 'remove', id: p.id, name: p.name || p.folder }; again(); }, `Remove ${p.name || p.folder}`));
  r.append(box);
  return r;
}

async function importFrom(directory, again) {
  if (busy) return;
  const path = await open(directory ? { directory: true, title: 'Choose a plugin folder' } : { multiple: false, title: 'Choose a plugin zip file', filters: [{ name: 'Plugin', extensions: ['zip'] }] }).catch(() => null);
  if (typeof path === 'string') await doImport(path, false, again);
}

async function doImport(path, replace, again) {
  busy = true;
  try {
    const r = await invoke('plugins_import', { path, replace });
    if (r.exists && !replace) { asking = { kind: 'replace', name: r.name, path }; again(); return; }
    toast(`${r.name} added. It's off until you turn it on.`);
  } catch (e) {
    toast(String(e));
  } finally {
    busy = false;
  }
  await loadPlugins();
}

// After the plugins folder was edited by hand, pick the changes up when you come back.
window.addEventListener('focus', () => { if (document.querySelector('.pl-top')) loadPlugins(); });
