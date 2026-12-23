// The Settings page: a menu of categories with a search box, and the chosen topic's settings beside
// it. In a narrow window the menu, a category's topics and a topic take turns, with a way back at
// the top. The menu comes from set-map.js, and what a topic holds from set-panes.js.
//
// Only the topic on screen is built. When a setting changes, the rows look at their values again
// (set-ui.js › syncRows): nothing is drawn anew, so the page never flickers or jumps.
import { calm, el } from './dom.js';
import { resetLinkAsk } from './link-settings.js';
import { onLink } from './link.js';
import { CATS, TOPICS } from './set-map.js';
import { NOW, TOPIC_ROWS } from './set-panes.js';
import { svg, syncRows } from './set-ui.js';
import { play } from './sounds.js';
import { page } from './state.js';
import { isCore } from './style.js';
import { mk } from './util.js';

const CHEVRON = '<path d="M9 6l6 6-6 6"/>';
const NARROW = 640; // as in styles/settings.css
const button = (cls, text = '') => Object.assign(mk('button', cls, text), { type: 'button' });
const allowed = (t) => isCore() || !t.core;
const find = (path) => TOPICS.find((t) => t.path === path && allowed(t));
const topicsOf = (cat) => TOPICS.filter((t) => t.cat === cat && cat.topics && allowed(t));

// ---------- Where you are ----------
// Settings comes back where you left it, so you can pop out to see what a setting changed and
// straight back in. After five minutes away it starts again from the top, since by then the old
// place is more surprising than useful.
const FRESH_AFTER = 5 * 60_000;
const awayTooLong = () => Date.now() - (Number(localStorage.getItem('setLeftAt')) || 0) > FRESH_AFTER;
const HOME = { cat: CATS[0], topic: null };
let at = HOME;        // the category, and the topic inside it (null: its first, or its list when narrow)
let menu = true;      // narrow window: the menu is showing
let query = '';
let wide = true;
let inSettings = false;

const saved = () => {
  const t = find(localStorage.getItem('setAt'));
  return t && !awayTooLong() ? { cat: t.cat, topic: t.cat.topics ? t : null } : HOME;
};
function leave() {
  if (!inSettings) return;
  inSettings = false;
  localStorage.setItem('setLeftAt', String(Date.now()));
  resetLinkAsk();
  close(); // nothing in Settings goes on working out of sight
}
window.addEventListener('aster:page', () => { if (localStorage.getItem('page') !== 'settings') leave(); });
// Closing Aster while Settings is open counts as leaving it.
window.addEventListener('pagehide', leave);

/** The page opened (pages.js). */
export function shown() {
  if (inSettings) return;
  inSettings = true;
  if (awayTooLong()) { at = HOME; menu = true; query = input.value = ''; }
  measure();
  draw();
}
/** Opens at a topic, such as "devices/phone", or "devices/phone#Alert log" for one of its groups. */
export function showView(where) {
  const [path, title] = where.split('#');
  const t = find(path);
  if (!t) return;
  inSettings = true;
  measure();
  go({ cat: t.cat, topic: t.cat.topics ? t : null }, { quiet: true });
  if (title) flash(title);
}

function go(to, { back = false, quiet = false, list = false } = {}) {
  at = to;
  menu = list;
  query = input.value = '';
  localStorage.setItem('setAt', (at.topic ?? topicsOf(at.cat)[0] ?? find(at.cat.id)).path);
  if (!quiet) play('tap');
  draw({ slide: !quiet, back });
}

// ---------- The menu ----------
const side = mk('div', 'set-side');
const searchBox = mk('label', 'set-search');
searchBox.innerHTML = svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 15);
const input = Object.assign(mk('input'), { type: 'search', placeholder: 'Search settings', spellcheck: false });
input.setAttribute('aria-label', 'Search settings');
searchBox.append(input);
const nav = mk('nav', 'set-cats');
nav.setAttribute('aria-label', 'Settings categories');
side.append(mk('h2', 'set-title', 'Settings'), searchBox, nav);

let card = null;
const items = CATS.map((cat) => {
  if (cat.block) {
    card = mk('div', 'set-list');
    nav.append(mk('h4', 'set-gt', cat.block), card);
  }
  const b = button('set-cat');
  b.style.setProperty('--tile', cat.tile);
  b.innerHTML = `<span class="set-tile">${svg(cat.icon, 16)}</span><span class="set-cat-n"><b></b><small></small></span>${svg(CHEVRON, 14).replace('<svg', '<svg class="set-chev"')}`;
  b.querySelector('b').textContent = cat.name;
  b.querySelector('small').textContent = cat.words;
  b.onclick = () => { go({ cat, topic: null }); focusOn('.set-back'); };
  card.append(b);
  // A wide window opens the topics right under their category.
  const subs = TOPICS.filter((t) => t.cat === cat && cat.topics).map((t) => {
    const s = button('set-sub', t.topic.name);
    s.onclick = () => go({ cat, topic: t });
    card.append(s);
    return [t, s];
  });
  return { cat, b, subs };
});
function drawMenu() {
  const now = query || !wide ? null : at; // a narrow window has the title to say where you are
  const first = now && (now.topic ?? topicsOf(now.cat)[0]);
  const mark = (b, on) => { if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); };
  for (const { cat, b, subs } of items) {
    b.hidden = cat.core && !isCore();
    mark(b, now?.cat === cat);
    for (const [t, s] of subs) { s.hidden = now?.cat !== cat || !allowed(t); mark(s, t === first); }
  }
}

// ---------- The chosen topic ----------
const head = mk('div', 'set-dhead');
const back = button('set-back');
const title = mk('h3', 'set-dt');
head.append(back, title);
const detail = mk('div', 'set-detail');
let open = []; // the topics built now: { topic, pane, stop }

function close() {
  for (const o of open) o.stop.abort();
  open = [];
  detail.replaceChildren();
}
/** Builds one topic's groups into a pane of their own. */
function build(topic, searching = false) {
  const o = { topic, pane: mk('div', 'set-pane'), stop: null };
  o.pane.dataset.path = topic.path;
  const fill = () => {
    o.stop?.abort();
    o.stop = new AbortController();
    o.pane.replaceChildren(...TOPIC_ROWS[topic.path]({ signal: o.stop.signal, searching, redraw }));
  };
  // For a topic that gains or loses rows: just this one is built again, and the page stays where it is.
  const redraw = () => {
    if (!open.includes(o)) return;
    const top = detail.scrollTop;
    const had = document.activeElement?.closest('.set-pane') === o.pane ? place(o.pane, document.activeElement) : null;
    settle(false);
    fill();
    if (query) filter();
    detail.scrollTop = top;
    if (had) (byPlace(o.pane, had) ?? back).focus({ preventScroll: true });
    settle(true);
  };
  o.redraw = redraw;
  fill();
  open.push(o);
  return o;
}
// The same control in a pane built again: the one with the same name, or else in the same position.
const FOCUS = 'button, input, select, textarea, [tabindex]';
const nameOf = (n) => n.getAttribute('aria-label') || n.textContent;
const place = (pane, n) => ({ name: nameOf(n), i: [...pane.querySelectorAll(FOCUS)].indexOf(n) });
const byPlace = (pane, { name, i }) => { const all = [...pane.querySelectorAll(FOCUS)]; return all.find((n) => nameOf(n) === name) ?? all[Math.min(i, all.length - 1)]; };

function topicList(cat) {
  const card = mk('div', 'set-card');
  for (const t of topicsOf(cat)) {
    const b = button('choice-row set-topic');
    b.innerHTML = `<span class="set-pi">${svg(t.topic.icon, 18)}</span><span class="set-lab"><span></span><small class="set-desc"></small></span>${svg(CHEVRON, 14)}`;
    b.querySelector('.set-lab span').textContent = t.topic.name;
    b.sync = () => { b.querySelector('small').textContent = t.topic.words ?? NOW[t.path]?.() ?? ''; };
    b.sync();
    b.onclick = () => { go({ cat, topic: t }); focusOn('.set-back'); };
    card.append(b);
  }
  const group = mk('section', 'set-group');
  group.append(card);
  const pane = mk('div', 'set-pane');
  pane.append(group);
  return pane;
}

function draw({ slide = false, back: backwards = false } = {}) {
  close();
  drawMenu();
  if (!el.settings.contains(side)) el.settings.replaceChildren(side, head, detail);
  settle(false);
  if (query) { search(); settle(true); return; }
  const { cat } = at;
  const topic = at.topic ?? (cat.topics ? (wide ? topicsOf(cat)[0] : null) : find(cat.id));
  const shownAs = topic?.topic ?? cat;
  title.style.setProperty('--tile', cat.tile);
  title.innerHTML = `<span class="set-tile">${svg(shownAs.icon, 16)}</span>`;
  title.append(shownAs.name);
  back.innerHTML = `${svg('<path d="M15 6l-6 6 6 6"/>', 18)}<span></span>`;
  back.lastChild.textContent = at.topic ? cat.name : 'Settings';
  detail.append(topic ? build(topic).pane : topicList(cat));
  detail.scrollTop = 0;
  el.settings.dataset.view = menu ? 'list' : 'detail';
  el.settings.classList.remove('searching', 'set-switch');
  el.settings.classList.toggle('set-back-way', backwards);
  if (slide) { void el.settings.offsetWidth; el.settings.classList.add('set-switch'); }
  settle(true);
}
back.onclick = () => {
  const was = at;
  if (at.topic) go({ cat: at.cat, topic: null }, { back: true });
  else go(at, { back: true, list: true });
  if (was.topic) focusOn(`.set-topic:nth-child(${topicsOf(was.cat).indexOf(was.topic) + 1})`); else items.find((i) => i.cat === was.cat).b.focus({ preventScroll: true });
};
// Rows that appear later (a switch's own rows, search matches) fade in once the page has settled
// (styles/settings.css › Settings motion).
let settling = 0;
function settle(on) {
  cancelAnimationFrame(settling);
  if (!on) { el.settings.classList.remove('settled'); return; }
  settling = requestAnimationFrame(() => { settling = requestAnimationFrame(() => el.settings.classList.add('settled')); });
}
// In a narrow window the pages swap places, so the keyboard's place goes along.
function focusOn(to) {
  const b = el.settings.querySelector(to);
  if (b?.offsetParent) b.focus({ preventScroll: true });
}
function flash(group) {
  requestAnimationFrame(() => {
    const g = [...detail.querySelectorAll('.set-group')].find((x) => x.querySelector('.set-gt')?.textContent.trim() === group);
    if (!g) return;
    g.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    g.classList.remove('set-flash');
    void g.offsetWidth;
    g.classList.add('set-flash');
  });
}

// ---------- Search ----------
// Every topic is built once as you start to type, and what doesn't match is hidden. A match says
// where it lives, and works right there.
const none = mk('p', 'set-none');
function search() {
  for (const t of TOPICS.filter(allowed)) {
    const { pane } = build(t, true);
    const path = button('set-path');
    path.append(...(t.cat.topics ? [mk('span', '', `${t.cat.name} › `), mk('b', '', t.topic.name)] : [mk('b', '', t.cat.name)]));
    path.onclick = () => go({ cat: t.cat, topic: t.cat.topics ? t : null });
    const hit = mk('div', 'set-hit');
    hit.append(path, pane);
    detail.append(hit);
  }
  detail.append(none);
  el.settings.dataset.view = 'detail';
  el.settings.classList.remove('set-switch');
  el.settings.classList.add('searching');
  filter();
}
function filter() {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text) => words.every((w) => text.toLowerCase().includes(w));
  let any = false;
  for (const { topic, pane } of open) {
    const whole = has(topic.name);
    // Other words for a setting ("color", "backup") find it by its name or its group.
    const known = (topic.topic.find ?? []).filter(([label, also]) => has(`${label} ${also}`));
    const groups = [...pane.querySelectorAll('.set-group')];
    const rowsOf = (g) => [...g.querySelector('.set-card').children];
    const direct = groups.map((g) => rowsOf(g).map((r) => whole || has(`${g.querySelector('.set-gt')?.textContent ?? ''} ${r.textContent}`)));
    const found = direct.some((g) => g.some(Boolean));
    let hits = 0;
    groups.forEach((g, i) => {
      const name = g.querySelector('.set-gt')?.textContent;
      const all = !found && known.some(([, , where]) => !where || where === name);
      let first = true;
      rowsOf(g).forEach((r, j) => {
        const hit = all || direct[i][j];
        r.classList.toggle('set-miss', !hit);
        const seen = hit && !r.hidden;
        r.classList.toggle('set-first', seen && first); // no line above the first one that shows
        if (seen) { first = false; hits++; }
      });
      g.classList.toggle('set-miss', first);
    });
    pane.parentElement.hidden = !hits;
    any ||= hits > 0;
  }
  none.textContent = `Nothing matches “${query}”.`;
  none.hidden = any;
}
input.oninput = () => {
  const was = query;
  query = input.value.trim();
  if (query && was) { filter(); detail.scrollTop = 0; } else if (query || was) { menu = true; draw(); }
};
input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape' && input.value) { input.value = ''; input.oninput(); } };

// ---------- Keeping up ----------
function sync() {
  if (!inSettings) return;
  syncRows(detail);
  if (query) filter();
}
const redrawTopic = (path) => { for (const o of open) if (o.topic.path === path) o.redraw(); };
el.settings.addEventListener('aster:set', sync);
// Changed somewhere else: a shortcut, the pin, a phone, another part of Aster (util.js › redrawSettings).
for (const ev of ['aster:settings', 'aster:pin', 'aster:full', 'aster:dull', 'aster:sleep', 'aster:extras']) window.addEventListener(ev, sync);
window.addEventListener('aster:style', () => { if (at.cat.core) at = HOME; drawMenu(); }); // Background is Aster Core's
onLink(() => redrawTopic('devices/phone'));
window.addEventListener('aster:plugins', () => redrawTopic('devices/plugins'));

function measure() { wide = (el.settings.closest('.main')?.clientWidth ?? 0) > NARROW; }
new ResizeObserver(() => {
  const was = wide;
  measure();
  if (inSettings && page === 'settings' && wide !== was) { const t = detail.scrollTop; draw(); detail.scrollTop = t; }
}).observe(el.settings.closest('.main'));

at = saved();
