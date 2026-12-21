// The phone's pages and how you move between them. Upright: a bar along the bottom with Music,
// My page, Weather, PC stats and More (the rest, the desk clock and Now playing). Wide (a phone
// on its side, or a tablet): a menu down the side like the desktop's, with every page in it.
// Each page scrolls on its own. Only the page on screen asks the PC for anything.
import { icon } from './icons.js';
import { on, ph } from './state.js';
import { esc } from '../util.js';

const app = document.getElementById('app');
const nav = app.querySelector('.p-nav');
const main = app.querySelector('.p-main');
const sheet = app.querySelector('.p-sheet');
const sheetCard = sheet.querySelector('.p-sheet-card');

const pages = new Map(); // id → { id, title, icon, el, show, hide, inBar }
const extras = []; // the desk clock and Now playing: full-screen modes rather than pages
let current = null;
// While a game runs the PC sends only the song and the controls.
const DURING_GAMES = new Set(['music']);

/** Adds a page. `page` has id, title, icon, inBar (shown in the upright bar), build(el), show(), hide(). */
export function addPage(page) {
  const el = document.createElement('section');
  el.className = `p-page pg-${page.id}`;
  el.hidden = true;
  el.setAttribute('aria-label', page.title);
  el.innerHTML = `<div class="p-quiet" hidden>${icon('launcher', 26)}<span>Aster is keeping quiet while you play.</span><span class="p-quiet-h">This page comes back when the game ends. The music and its controls still work.</span></div><div class="p-body"></div>`;
  main.append(el);
  page.el = el.querySelector('.p-body');
  page.box = el;
  page.build?.(page.el);
  pages.set(page.id, page);
}
/** Adds a full-screen mode (the desk clock, Now playing) to the menus. */
export function addMode(mode) { extras.push(mode); }

const item = (id, title, ic, cls = '') => `<button type="button" class="p-nav-i ${cls}" data-go="${esc(id)}" aria-label="${esc(title)}">${icon(ic)}<span>${esc(title)}</span></button>`;

/** Draws the menus once every page is added. */
export function buildNav() {
  const list = [...pages.values()];
  nav.innerHTML = `<span class="p-nav-mark" aria-hidden="true"><img src="/icon-192.png" alt="" width="30" height="30"></span>${list.map((p) => item(p.id, p.title, p.icon, p.inBar ? '' : 'p-wide-only')).join('')}`
    + `<span class="p-nav-gap p-wide-only"></span>${extras.map((m) => item(`mode:${m.id}`, m.title, m.icon, 'p-wide-only')).join('')}`
    + item('more', 'More', 'more', 'p-tall-only');
}

function moreSheet() {
  const rest = [...pages.values()].filter((p) => !p.inBar);
  sheetCard.innerHTML = `<div class="p-sheet-h"><span>More</span><button type="button" class="p-icon-b" data-close aria-label="Close">${icon('close', 20)}</button></div>
    <div class="p-sheet-grid">${rest.map((p) => `<button type="button" class="p-tile" data-go="${esc(p.id)}">${icon(p.icon, 24)}<span>${esc(p.title)}</span></button>`).join('')}
    ${extras.map((m) => `<button type="button" class="p-tile p-tile-mode" data-go="mode:${esc(m.id)}">${icon(m.icon, 24)}<span>${esc(m.title)}</span></button>`).join('')}</div>`;
  openSheet();
}

/** Shows a small sheet over the page with `html` in it (the More menu, the sleep timer). */
export function openSheet(html) {
  if (html) sheetCard.innerHTML = html;
  sheet.hidden = false;
  sheetCard.querySelector('button')?.focus({ preventScroll: true });
}
export function closeSheet() { sheet.hidden = true; }

/** Opens a page by id. */
export function go(id) {
  closeSheet();
  if (id.startsWith('mode:')) { extras.find((m) => `mode:${m.id}` === id)?.open(); return; }
  const next = pages.get(id);
  if (!next) return;
  if (current && current !== next) { current.hide?.(); current.box.hidden = true; }
  for (const c of [...app.classList]) if (c.startsWith('page-')) app.classList.remove(c);
  app.classList.add(`page-${id}`);
  app.classList.toggle('compact', id !== 'music');
  current = next;
  next.box.hidden = false;
  for (const b of nav.querySelectorAll('[data-go]')) {
    const here = b.dataset.go === id || (b.dataset.go === 'more' && !next.inBar);
    b.classList.toggle('on', here);
    if (here) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  refresh();
}

/** Shows the page again (the link came back, a game ended). */
export function refresh() {
  if (!current) return;
  const quiet = ph.gaming && !DURING_GAMES.has(current.id);
  current.box.querySelector('.p-quiet').hidden = !quiet;
  current.el.hidden = quiet;
  if (quiet) current.hide?.();
  else if (ph.signedIn && !document.hidden) current.show?.();
}
export const pageNow = () => current?.id ?? '';

document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-go]');
  if (g) { if (g.dataset.go === 'more') moreSheet(); else go(g.dataset.go); return; }
  if (e.target === sheet || e.target.closest('[data-close]')) closeSheet();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });
on('gaming', refresh);
document.addEventListener('visibilitychange', () => { if (document.hidden) current?.hide?.(); });
