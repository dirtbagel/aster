// The Settings page: a list of categories with search, and the chosen one's settings in grouped
// rows beside it (in a narrow window: the list, then the category with a back arrow). What each
// category holds is in set-panes.js; only the one showing is built, until you search.
import { calm, el } from './dom.js';
import { resetLinkAsk } from './link-settings.js';
import { onLink } from './link.js';
import { PANES } from './set-panes.js';
import { svg } from './set-ui.js';
import { play } from './sounds.js';
import { esc } from './util.js';

// ---------- Categories ----------
// Three blocks in the list: how Aster looks and behaves, its features, then
// accounts and info. `tile` is the colour of the small icon square.
const CATS = [
  { id: 'general', name: 'General', tile: '#8a8a96', icon: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>' },
  { id: 'appearance', name: 'Appearance', tile: '#5b8def', icon: '<path d="M12 3a9 9 0 1 0 0 18 4.5 4.5 0 0 0 0-9 4.5 4.5 0 0 1 0-9z"/>' },
  { id: 'sidebar', name: 'Sidebar', tile: '#2fb8ac', icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16"/>' },
  { id: 'visualizer', name: 'Visualizer', tile: '#e0609a', icon: '<path d="M4 14v4M8 10v8M12 6v12M16 10v8M20 13v5"/>' },
  { id: 'weather', name: 'Weather', tile: '#4f8fe0', gap: true, icon: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/>' },
  { id: 'today', name: 'Today and listening', tile: '#e0a83a', icon: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>' },
  { id: 'focus', name: 'Focus', tile: '#7b8cff', icon: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>' },
  { id: 'gaming', name: 'Gaming', tile: '#d8409c', icon: '<path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 4a2.5 2.5 0 0 1-4.3 1.3L14.5 16h-5l-1.6 1.8a2.5 2.5 0 0 1-4.3-1.3l-.6-4A4 4 0 0 1 7 8z"/><path d="M7.5 11v3M6 12.5h3"/>' },
  { id: 'pc', name: 'PC stats', tile: '#1fb894', icon: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>' },
  { id: 'spotify', name: 'Spotify', tile: '#1db954', gap: true, icon: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5c3-1 6.5-.7 9 .8M8 12.6c2.5-.7 5.3-.4 7.4.8M8.6 15.4c2-.5 4-.3 5.6.6"/>' },
  { id: 'keyboard', name: 'Keyboard', tile: '#6b6b78', icon: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>' },
  { id: 'plugins', name: 'Plugins', tile: '#9b7bd8', icon: '<path d="M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/>' },
  { id: 'network', name: 'Network access', tile: '#3a8fb7', icon: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>' },
  { id: 'about', name: 'About', tile: '#ff9a6b', gap: true, icon: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>' },
  { id: 'debug', name: 'Debug', tile: '#5f6b7a', icon: '<path d="M9 3h6M10 3v6l-5 8.6A2.3 2.3 0 0 0 7 21h10a2.3 2.3 0 0 0 2-3.4L14 9V3M7.5 15h9"/>' },
];

// Settings comes back where you left it, so you can pop out to see what a setting changed and
// straight back in. After five minutes away it starts again from the top (General, or the list
// in a narrow window), since by then the old place is more surprising than useful.
const FRESH_AFTER = 5 * 60_000;
const awayTooLong = () => Date.now() - (Number(localStorage.getItem('setLeftAt')) || 0) > FRESH_AFTER;
let cat = CATS.some((c) => c.id === localStorage.getItem('setCat')) && !awayTooLong() ? localStorage.getItem('setCat') : 'general';
let narrowView = 'list'; // in a narrow window: 'list' or 'detail'
let query = '';
let inSettings = false;
function startFresh() {
  cat = 'general';
  narrowView = 'list';
  query = '';
  localStorage.setItem('setCat', cat);
  shownView = null; // no slide-in for this first view
}
window.addEventListener('aster:page', () => {
  // Sent as the page changes, before the page's class is set; the saved page is already the new one.
  const on = localStorage.getItem('page') === 'settings';
  if (on === inSettings) return;
  inSettings = on;
  if (!on) { localStorage.setItem('setLeftAt', String(Date.now())); resetLinkAsk(); }
  else if (awayTooLong()) startFresh();
});
// Closing Aster while Settings is open counts as leaving it.
window.addEventListener('pagehide', () => { if (inSettings) localStorage.setItem('setLeftAt', String(Date.now())); });

/** Opens Settings at a category (and optionally scrolls to one of its groups). */
export function openSettingsAt(id, group) {
  // Go to the page first: coming back after a while resets Settings, and the place asked for wins.
  window.dispatchEvent(new CustomEvent('aster:go', { detail: 'settings' }));
  if (CATS.some((c) => c.id === id)) { cat = id; localStorage.setItem('setCat', id); }
  narrowView = 'detail';
  query = '';
  renderSettings();
  if (group) showSetting(id, group);
}

// ---------- Settings page ----------
// Background changes (a controller connecting, a plugin loading) redraw Settings only while it's
// open; opening Settings draws it fresh anyway.
const redrawIfShown = () => { if (el.app.classList.contains('page-settings')) renderSettings(); };
// Other parts of Aster ask for a redraw with this event (util.js › redrawSettings).
window.addEventListener('aster:settings', redrawIfShown);
let renderScope = null;
function renderSettings() {
  // Opening Aster straight onto Settings sends no page change; note that it is showing.
  if (el.app.classList.contains('page-settings')) inSettings = true;
  // Rows that watch the window or the update state stop when Settings is drawn again (the old rows are gone).
  renderScope?.abort();
  renderScope = new AbortController();
  const onDull = [];
  const ctx = {
    signal: renderScope.signal,
    redraw: renderSettings,
    redrawIfShown,
    redrawIfOn: (id) => { if (cat === id) redrawIfShown(); },
    onDull: (fn) => { onDull.push(fn); fn(); },
    dullChanged: () => onDull.forEach((fn) => fn()),
  };

  const side = document.createElement('div');
  side.className = 'set-side';
  side.append(Object.assign(document.createElement('h2'), { className: 'set-title', textContent: 'Settings' }));
  const search = document.createElement('label');
  search.className = 'set-search';
  search.innerHTML = svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 15);
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Search settings';
  input.setAttribute('aria-label', 'Search settings');
  input.spellcheck = false;
  input.value = query;
  search.append(input);
  const list = document.createElement('nav');
  list.className = 'set-cats';
  list.setAttribute('aria-label', 'Settings categories');
  for (const c of CATS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-cat';
    if (c.gap) b.classList.add('gap');
    b.style.setProperty('--tile', c.tile);
    b.innerHTML = `<span class="set-tile">${svg(c.icon, 14)}</span><span class="set-cat-n">${esc(c.name)}</span>${svg('<path d="M9 6l6 6-6 6"/>', 14).replace('<svg', '<svg class="set-chev"')}`;
    if (c.id === cat) b.setAttribute('aria-current', 'true');
    b.onclick = () => { cat = c.id; localStorage.setItem('setCat', cat); narrowView = 'detail'; query = ''; renderSettings(); play('tap'); step('.set-back'); };
    list.append(b);
  }
  side.append(search, list);

  const detail = document.createElement('div');
  detail.className = 'set-detail';
  const head = document.createElement('div');
  head.className = 'set-dhead';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'set-back';
  back.setAttribute('aria-label', 'All settings');
  back.innerHTML = svg('<path d="M15 6l-6 6 6 6"/>', 18);
  back.onclick = () => { narrowView = 'list'; renderSettings(); step('.set-cat[aria-current]'); };
  const cur = CATS.find((c) => c.id === cat);
  const h = document.createElement('h3');
  h.className = 'set-dt';
  h.style.setProperty('--tile', cur.tile);
  h.innerHTML = `<span class="set-tile">${svg(cur.icon, 16)}</span>${esc(cur.name)}`;
  head.append(back, h);
  // One category's groups, built the first time they're needed and kept in the list's order.
  const panes = new Map();
  const pane = (c) => {
    if (panes.has(c.id)) return;
    const p = document.createElement('div');
    p.className = 'set-pane';
    p.dataset.cat = c.id;
    p.dataset.name = c.name;
    p.hidden = c.id !== cat;
    p.append(...PANES[c.id](ctx));
    panes.set(c.id, p);
    const next = CATS.slice(CATS.indexOf(c) + 1).find((x) => panes.has(x.id));
    detail.insertBefore(p, next ? panes.get(next.id) : none);
  };
  const none = Object.assign(document.createElement('p'), { className: 'set-none', textContent: 'No settings match.' });
  none.hidden = true;
  detail.append(none);
  pane(cur);

  // Search: every category's rows whose words match, under their category's name.
  const filter = () => {
    const q = query.trim().toLowerCase();
    if (q) for (const c of CATS) pane(c); // everything, now that it has to be looked through
    el.settings.classList.toggle('searching', Boolean(q));
    let any = false;
    for (const pane of detail.querySelectorAll('.set-pane')) {
      let paneHit = false;
      for (const g of pane.querySelectorAll('.set-group')) {
        const gt = g.querySelector('.set-gt')?.textContent.toLowerCase() ?? '';
        let groupHit = false;
        for (const r of g.querySelector('.set-card').children) {
          const hit = !q || gt.includes(q) || r.textContent.toLowerCase().includes(q) || pane.dataset.name.toLowerCase().includes(q);
          r.classList.toggle('set-miss', !hit);
          groupHit ||= hit && !r.hidden;
        }
        g.classList.toggle('set-miss', !groupHit);
        // The first row that shows has no divider above it.
        const rowsShown = [...g.querySelector('.set-card').children].filter((r) => !r.hidden && !r.classList.contains('set-miss'));
        g.querySelectorAll('.set-first').forEach((r) => r.classList.remove('set-first'));
        if (q && rowsShown[0]) rowsShown[0].classList.add('set-first');
        paneHit ||= groupHit;
      }
      pane.hidden = q ? !paneHit : pane.dataset.cat !== cat;
      any ||= paneHit;
    }
    none.hidden = !q || any;
    for (const b of list.children) b.classList.toggle('dim', Boolean(q));
  };
  // In a narrow window the matches take the list's place, and clearing the box brings the list back.
  const showView = () => { el.settings.dataset.view = query.trim() ? 'detail' : narrowView; };
  input.oninput = () => { query = input.value; narrowView = 'list'; filter(); showView(); };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') { input.value = ''; input.oninput(); } };

  // The name and its back arrow sit above the part that scrolls, so the way back is always there.
  el.settings.replaceChildren(side, head, detail);
  showView();
  // Also after a search: its look hides the back arrow, and used to stay on when a match, a
  // shortcut or the logo opened a category (2.0).
  el.settings.classList.toggle('searching', Boolean(query.trim()));
  if (query) { filter(); requestAnimationFrame(() => input.focus()); }
  // A new category (or the list/category step in a narrow window) slides its groups in.
  // A redraw of the same view stays still. Rows that appear later (a switch's sub-rows,
  // search matches) fade in once the page has settled (styles/settings.css › Settings motion).
  const view = `${cat}|${narrowView}`;
  el.settings.classList.toggle('set-switch', shownView !== null && view !== shownView);
  shownView = view;
  el.settings.classList.remove('settled');
  requestAnimationFrame(() => requestAnimationFrame(() => el.settings.classList.add('settled')));
}
let shownView = null;
// In a narrow window the list and a category swap places, so the keyboard's place goes along.
function step(to) {
  const b = el.settings.querySelector(to);
  if (b?.offsetParent) b.focus({ preventScroll: true });
}

// Right-click the sidebar (not the player docked in it) to arrange it.
el.rail.addEventListener('contextmenu', (e) => {
  if (el.panel.contains(e.target)) return;
  e.preventDefault();
  openSettingsAt('sidebar');
});
// The logo opens About.
const mark = el.rail.querySelector('.rail-mark');
if (mark) {
  mark.addEventListener('click', () => openSettingsAt('about'));
  mark.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSettingsAt('about'); } });
}
// Keep the switch and button in step when the pin or F11 change them.
for (const ev of ['aster:pin', 'aster:full']) window.addEventListener(ev, () => { if (el.app.classList.contains('page-settings') && cat === 'general' && !query) renderSettings(); });

// Search (Ctrl+K) entries open a category and bring one of its groups into view.
export function showSetting(id, groupTitle) {
  if (id !== cat || query) { cat = id; query = ''; narrowView = 'detail'; localStorage.setItem('setCat', id); renderSettings(); }
  if (!groupTitle) return;
  requestAnimationFrame(() => {
    const g = [...el.settings.querySelectorAll(`.set-pane[data-cat="${id}"] .set-group`)].find((x) => x.querySelector('.set-gt')?.textContent.trim() === groupTitle);
    if (!g) return;
    g.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    g.classList.remove('set-flash');
    void g.offsetWidth;
    g.classList.add('set-flash');
  });
}

// The phone link changed (switched, a phone came or went): redraw Network access if it is showing.
onLink(() => { if (cat === 'network' && !query) redrawIfShown(); });

// A plugin turned on or off, imported or removed: redraw its list if it is showing.
window.addEventListener('aster:plugins', () => { if (cat === 'plugins') redrawIfShown(); });
