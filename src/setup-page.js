// The set-up page: the few settings most people want to pick, together on one sheet. It shows on the
// first start and once after each update, and starts from what is set now: opening it, or closing
// it again, changes nothing. Its rows are Settings' own (set-panes.js › setupGroups).
import { isGaming } from './launcher.js';
import { appName, APP_VERSION, seen } from './state.js';
import { getVersion } from '@tauri-apps/api/app';
import { btn, syncRows } from './set-ui.js';
import { mk, redrawSettings, trapTab } from './util.js';
import './setup-page.css';

const DONE = 'setupFor'; // the version it was last shown for
let sheet = null;
export const setupOpen = () => Boolean(sheet);

export async function showSetup({ first = false, updated = '' } = {}) {
  if (sheet) return;
  const { setupGroups } = await import('./set-panes.js'); // Settings' rows need every other part of Aster first
  if (sheet) return;
  const back = document.activeElement;
  const stop = new AbortController();
  sheet = mk('div', 'keys-ov su-ov');
  const card = mk('section', 'keys-card su-card');
  const title = first ? `Welcome to ${appName}` : updated ? `${appName} ${updated} is installed` : 'Set up Aster';
  for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-label', title], ['tabindex', '-1']]) card.setAttribute(k, v);
  const head = mk('header', 'su-head');
  head.append(mk('h2', '', title), mk('p', '', first
    ? 'Play something in any app and Aster follows along. Here are a few things to pick first.'
    : 'Everything is set as you left it. Change what you like, or carry on.'));
  const body = mk('div', 'su-body settings settled');
  const close = () => {
    if (!sheet) return;
    stop.abort();
    sheet.remove();
    sheet = null;
    redrawSettings();
    if (back?.isConnected) back.focus({ preventScroll: true });
  };
  const fill = () => {
    const at = body.scrollTop;
    body.replaceChildren(...setupGroups({ redraw: fill, signal: stop.signal, close }));
    body.scrollTop = at;
  };
  fill();
  body.addEventListener('aster:set', () => syncRows(body));
  const foot = mk('footer', 'su-foot');
  const all = btn('All settings', () => { close(); window.dispatchEvent(new CustomEvent('aster:go', { detail: 'settings' })); }, { cls: 'ghost-btn' });
  foot.append(all, btn('Done', close, { cls: 'pill-btn' }));
  card.append(head, body, foot);
  sheet.append(card);
  trapTab(sheet);
  sheet.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  document.getElementById('app').append(sheet);
  card.focus({ preventScroll: true });
}

/** Shows it if this version hasn't yet. Out of sight or during a game it waits. */
export async function setupCheck() {
  const version = APP_VERSION || await getVersion();
  if (localStorage.getItem(DONE) === version) return;
  if (document.hidden || !seen || isGaming()) { setTimeout(() => setupCheck().catch(console.error), 5000); return; }
  const first = !localStorage.getItem('welcomed');
  localStorage.setItem(DONE, version);
  localStorage.setItem('welcomed', '1');
  await showSetup({ first, updated: version });
}
