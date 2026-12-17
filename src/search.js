// Search from anywhere: Ctrl+K (or / when you're not typing) opens one box that
// finds pages, games, notes, settings and actions. Typing "aster" shows a starfield.

import './search.css';
import { esc } from './util.js';
import { coverFor, ensureLibrary, gameLibrary, isGaming, launch } from './launcher.js';
import { notesList, openNote } from './notes.js';
import { play } from './sounds.js';

const ICONS = {
  page: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  game: '<path d="M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.3 1.9L15 14H9l-1.7 1.9A3 3 0 0 1 2 14v-1a4 4 0 0 1 4-4z"/><path d="M7 12v2M6 13h2M16.5 12.5h.01M18 14h.01"/>',
  note: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
  setting: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  action: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
};
const svg = (k, s = 18) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
const GROUPS = [['page', 'Pages'], ['game', 'Games'], ['note', 'Notes'], ['setting', 'Settings'], ['action', 'Actions']];
const LIMIT = { page: 5, game: 6, note: 5, setting: 6, action: 5 };

let opts = { go() {}, pages: [], settings: [], actions: [] };
let ov = null, input = null, list = null, results = [], sel = 0, back = null;

export const searchOpen = () => Boolean(ov && !ov.hidden);

// Scoring: whole-word and prefix matches first, then word starts, then anywhere,
// then letters in order (so "lnch" still finds Launcher).
function score(q, text) {
  const t = text.toLowerCase();
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  const i = t.indexOf(q);
  if (i > 0 && /[\s\-_./(]/.test(t[i - 1])) return 60;
  if (i > 0) return 40;
  let j = 0, run = 0;
  for (const ch of t) { if (ch === q[j]) { j++; run++; if (j === q.length) break; } }
  return j === q.length && q.length > 2 ? 10 + run : 0;
}
function best(q, ...fields) {
  let s = 0;
  fields.forEach((f, k) => { if (f) s = Math.max(s, score(q, String(f)) * (k ? 0.6 : 1)); });
  return s;
}

function collect(q) {
  const out = [];
  const add = (kind, label, sub, s, run, g) => { if (s > 0) out.push({ kind, label, sub, s, run, g }); };
  for (const [id, label] of opts.pages) add('page', label, '', q ? best(q, label, id) : 1, () => opts.go(id));
  if (q) {
    for (const g of gameLibrary() ?? []) add('game', g.name, g.source ?? '', best(q, g.name), () => launch(g), g);
    for (const n of notesList()) add('note', n.title, n.text.slice(0, 60), best(q, n.title, n.text), () => { opts.go('notes'); openNote(n.id); });
    for (const [label, keys, run] of opts.settings) add('setting', label, '', best(q, label, keys), () => { opts.go('settings'); run?.(); });
    for (const [label, keys, run] of opts.actions) add('action', label, '', best(q, label, keys), run);
  }
  const res = [];
  for (const [kind] of GROUPS) res.push(...out.filter((r) => r.kind === kind).sort((a, b) => b.s - a.s).slice(0, LIMIT[kind]));
  return res;
}

function render() {
  const q = input.value.trim().toLowerCase();
  if (q === 'aster') starfield();
  results = collect(q);
  sel = Math.min(sel, Math.max(0, results.length - 1));
  if (!results.length) {
    list.innerHTML = `<div class="sr-none">Nothing found for “${esc(input.value.trim())}”</div>`;
    input.removeAttribute('aria-activedescendant');
    return;
  }
  let html = '', i = 0;
  for (const [kind, name] of GROUPS) {
    const rows = results.filter((r) => r.kind === kind);
    if (!rows.length) continue;
    html += `<div class="sr-group" role="presentation">${q ? name : 'Go to'}</div>`;
    for (const r of rows) {
      html += `<div class="sr-row${i === sel ? ' on' : ''}" role="option" id="sr-${i}" data-i="${i}" aria-selected="${i === sel}">
        <span class="sr-i" data-kind="${kind}">${svg(kind)}</span><span class="sr-t"><span class="sr-l">${esc(r.label)}</span>${r.sub ? `<span class="sr-s">${esc(r.sub)}</span>` : ''}</span>
        ${i === sel ? '<kbd class="sr-k">Enter</kbd>' : ''}</div>`;
      i++;
    }
  }
  list.innerHTML = html;
  input.setAttribute('aria-activedescendant', `sr-${sel}`);
  // Game covers: only for the rows shown, from the launcher's own cache.
  list.querySelectorAll('.sr-i[data-kind="game"]').forEach((slot) => {
    const r = results[Number(slot.parentElement.dataset.i)];
    coverFor(r.g).then((c) => { if (c && slot.isConnected) slot.innerHTML = `<img src="${esc(c.url)}" alt="" decoding="async">`; });
  });
}

function move(d) {
  if (!results.length) return;
  sel = (sel + d + results.length) % results.length;
  list.querySelectorAll('.sr-row').forEach((r) => {
    const on = Number(r.dataset.i) === sel;
    r.classList.toggle('on', on);
    r.setAttribute('aria-selected', String(on));
    r.querySelector('.sr-k')?.remove();
    if (on) { r.insertAdjacentHTML('beforeend', '<kbd class="sr-k">Enter</kbd>'); r.scrollIntoView({ block: 'nearest' }); }
  });
  input.setAttribute('aria-activedescendant', `sr-${sel}`);
}

function runSel(i = sel) {
  const r = results[i];
  if (!r) return;
  play('tap');
  closeSearch(false);
  r.run?.();
}

function build() {
  ov = document.createElement('div');
  ov.className = 'sr-ov';
  ov.hidden = true;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', 'Search');
  ov.innerHTML = `<canvas class="sr-stars" aria-hidden="true"></canvas><div class="sr-card">
    <label class="sr-bar">${svg('search', 20)}<input class="sr-in" type="text" placeholder="Search pages, games, notes and settings" spellcheck="false" autocomplete="off"
      role="combobox" aria-expanded="true" aria-controls="sr-list" aria-autocomplete="list" aria-label="Search"><kbd class="sr-k">Esc</kbd></label>
    <div class="sr-list" id="sr-list" role="listbox" aria-label="Results"></div></div>`;
  input = ov.querySelector('.sr-in');
  list = ov.querySelector('.sr-list');
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation(); // keys here never reach the page's shortcuts
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); runSel(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
    else if (e.key === 'Tab') e.preventDefault(); // focus stays in the box
  });
  list.addEventListener('pointermove', (e) => {
    const r = e.target.closest('.sr-row');
    if (r && Number(r.dataset.i) !== sel) move(Number(r.dataset.i) - sel);
  });
  list.addEventListener('click', (e) => { const r = e.target.closest('.sr-row'); if (r) runSel(Number(r.dataset.i)); });
  ov.addEventListener('pointerdown', (e) => { if (e.target === ov || e.target.classList.contains('sr-stars')) closeSearch(); });
  document.getElementById('app').append(ov);
}

export function openSearch() {
  if (!ov) build();
  if (searchOpen()) { input.select(); return; }
  back = document.activeElement;
  ensureLibrary();
  input.value = '';
  sel = 0;
  ov.hidden = false;
  render();
  input.focus({ preventScroll: true });
  play('open');
}

export function closeSearch(restore = true) {
  if (!searchOpen()) return;
  ov.hidden = true;
  stopStars();
  play('close');
  if (restore && back?.isConnected) back.focus?.({ preventScroll: true });
  back = null;
}

/** Shortcuts: Ctrl+K anywhere (even while typing in a field); / when not typing. */
export function initSearch(o) {
  opts = { ...opts, ...o };
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      searchOpen() ? closeSearch() : openSearch();
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.altKey && !e.metaKey && !searchOpen()
      && !e.target.closest('input, textarea, select, [contenteditable], .menu, .setup, .keys-ov, .mp-sheet')) {
      e.preventDefault();
      openSearch();
    }
  }, true);
}

// ---------- Easter egg: type "aster" ----------
// A burst of stars streaming outward in the album's colours, for about six
// seconds at most 30 frames a second, then it stops by itself. With reduced
// motion (or while a game runs) it's one still frame instead.
let starsRaf = 0, starsEnd = 0, starsShown = false;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

function starColours() {
  const cs = getComputedStyle(document.getElementById('app'));
  const dull = document.getElementById('app').classList.contains('dull');
  return dull ? ['#d8d8dc', '#a8a8b0', '#ffffff'] : ['--c1', '--c2', '--c3', '--accent'].map((v) => cs.getPropertyValue(v).trim() || '#fff').concat('#ffffff');
}

function starfield() {
  if (starsShown) return;
  starsShown = true;
  const c = ov.querySelector('.sr-stars');
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = c.width = Math.round(ov.clientWidth * dpr);
  const h = c.height = Math.round(ov.clientHeight * dpr);
  const ctx = c.getContext('2d');
  const cols = starColours();
  const N = 260;
  const stars = Array.from({ length: N }, () => ({ x: (Math.random() - 0.5) * w, y: (Math.random() - 0.5) * h, z: Math.random() * w, col: cols[(Math.random() * cols.length) | 0] }));
  ov.classList.add('stars-on');
  play('star', { force: false });
  const draw = (speed) => {
    ctx.fillStyle = 'rgba(4,4,10,0.35)';
    ctx.fillRect(0, 0, w, h);
    for (const s of stars) {
      const pz = s.z;
      s.z -= speed;
      if (s.z <= 1) { s.x = (Math.random() - 0.5) * w; s.y = (Math.random() - 0.5) * h; s.z = w; continue; }
      const k = w * 0.5;
      const x = w / 2 + (s.x / s.z) * k, y = h / 2 + (s.y / s.z) * k;
      const px = w / 2 + (s.x / pz) * k, py = h / 2 + (s.y / pz) * k;
      const a = Math.min(1, (1 - s.z / w) * 1.6);
      ctx.strokeStyle = s.col;
      ctx.globalAlpha = a;
      ctx.lineWidth = Math.max(0.6, (1 - s.z / w) * 2.6 * dpr);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(speed ? x : x + 0.5, speed ? y : y + 0.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  if (calm.matches || isGaming()) {
    ctx.clearRect(0, 0, w, h);
    draw(0);
    return;
  }
  starsEnd = performance.now() + 6000;
  let last = 0;
  const frame = (t) => {
    if (!searchOpen() || document.hidden || t > starsEnd) { stopStars(); return; }
    starsRaf = requestAnimationFrame(frame);
    if (t - last < 1000 / 30) return;
    last = t;
    const left = (starsEnd - t) / 6000; // fast at first, easing to a drift
    draw(w * 0.004 + w * 0.03 * left * left);
  };
  starsRaf = requestAnimationFrame(frame);
}

function stopStars() {
  cancelAnimationFrame(starsRaf);
  starsRaf = 0;
  if (!ov) return;
  ov.classList.remove('stars-on');
  const c = ov.querySelector('.sr-stars');
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  c.width = c.height = 0; // give the memory back
  starsShown = false;
}
