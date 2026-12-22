// Plugin cards on My page (1.3). They sit in the same list as Aster's own cards, saved as
// "plugin:<id>/<card>". mypage.js asks this file for their entries and for the card body.
import { loadPlugins, mountCard, pluginList, pluginOf, unmountAll } from './plugins.js';
import { page } from './state.js';
import './dash-plugin-relay.js'; // dashboard panels share the same plugin list

const PREFIX = 'plugin:';
export const isPluginCard = (id) => id.startsWith(PREFIX);
const split = (id) => { const i = id.indexOf('/'); return [id.slice(PREFIX.length, i), id.slice(i + 1)]; };

/** Brings the plugin entries of My page's card table up to date with the enabled plugins. */
export function syncPluginCards(table) {
  for (const k of Object.keys(table)) if (isPluginCard(k)) delete table[k];
  for (const p of pluginList()) {
    if (!p.enabled || p.error) continue;
    for (const c of p.cards) {
      const sizes = c.sizes?.length ? c.sizes : ['S'];
      table[`${PREFIX}${p.id}/${c.id}`] = { page: 'mine', group: 'Plugins', name: c.name, plugin: true, wide: sizes[0] === 'W' };
    }
  }
}

/** Fills a card element with the plugin's frame (after the edit tools, if any). */
export function fillPluginCard(el, id, size, tools) {
  const [pid, cid] = split(id);
  const body = document.createElement('div');
  body.className = 'pl-body';
  el.innerHTML = tools;
  el.append(body);
  mountCard(body, pid, cid, size);
}

export const pluginWantsWeather = (id) => isPluginCard(id) && Boolean(pluginOf(split(id)[0])?.access?.weather);

// No work off-screen: frames go when My page is left (mineShown draws them again).
window.addEventListener('aster:page', () => { if (page !== 'mine') unmountAll(); });
loadPlugins();
