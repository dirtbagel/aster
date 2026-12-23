// Choosing what's in the dashboard (right-click, or the sliders button). It stands where the song
// was, so each choice shows beside it as you make it. In the Desk clock it's a card over the clock.

import { LAYOUTS, allPanels, dashFull, dashLayout, dashPanels, setDashLayout, toggleDashPanel } from './dashcfg.js';
import { esc, mk, setAttr } from './util.js';

// Small pictures of the layouts: the player is the bright part.
const box = (x, y, w, h, o = .34) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2.5" fill="currentColor" opacity="${o}"/>`;
const PICTURES = {
  compact: box(10, 11, 18, 13, 1) + box(30, 11, 11, 13) + box(43, 11, 11, 13),
  wide: box(2, 11, 20, 13, 1) + box(24, 11, 18, 13) + box(44, 11, 18, 13),
  two: box(2, 4, 18, 27, 1) + box(22, 4, 40, 12.5) + box(22, 18.5, 40, 12.5),
  desk: `${box(11, 3, 42, 28)}<text x="32" y="22.5" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor">4:12</text>`,
};

/** `grid` is where it goes, `desk` the Desk clock (its own choices), `closed()` runs when it shuts. */
export function initChooser({ root, grid, desk, closed }) {
  const el = mk('section', 'db-choose');
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Your dashboard');
  el.innerHTML = `<h2>Your dashboard</h2><button type="button" class="db-done">Done</button>
    <div class="c-tiles" role="radiogroup" aria-label="Layout">${Object.entries(LAYOUTS).map(([k, v]) => `<button type="button" class="c-tile" role="radio" data-layout="${k}"><svg viewBox="0 0 64 34" aria-hidden="true">${PICTURES[k]}</svg><span>${v.label}</span></button>`).join('')}</div>
    <div class="c-rows"></div>`;
  grid.prepend(el);
  const rows = el.querySelector('.c-rows');
  const note = mk('p', 'c-note');

  // The rows are made again only when there are other rows to show, so the one you're on keeps the focus.
  let made = '';
  function sync() {
    if (el.hidden) return;
    const L = dashLayout();
    for (const t of el.querySelectorAll('.c-tile')) {
      setAttr(t, 'aria-checked', String(t.dataset.layout === L));
      t.tabIndex = t.dataset.layout === L ? 0 : -1;
    }
    const list = L === 'desk' ? desk.choices() : allPanels();
    const key = list.map((r) => r.id + r.label).join();
    if (key !== made) {
      made = key;
      rows.innerHTML = list.map((r) => `<button type="button" class="c-row" role="switch" data-id="${esc(r.id)}"><span><b>${esc(r.label)}</b>${r.about ? `<small>${esc(r.about)}</small>` : ''}</span><i></i></button>`).join('');
    }
    const on = new Set(L === 'desk' ? list.filter((r) => r.on).map((r) => r.id) : dashPanels().map((p) => p.id));
    const full = L === 'desk' ? '' : dashFull();
    for (const b of rows.querySelectorAll('.c-row')) {
      setAttr(b, 'aria-checked', String(on.has(b.dataset.id)));
      b.disabled = Boolean(full) && !on.has(b.dataset.id);
    }
    note.textContent = full;
    if (full) rows.append(note); else note.remove();
  }

  function toggle(on = el.hidden) {
    if (on === !el.hidden) return;
    el.hidden = !on;
    root.classList.toggle('choosing', on);
    if (!on) { closed(); return; }
    sync();
    el.querySelector('.c-tile[aria-checked="true"]').focus({ preventScroll: true });
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.layout) setDashLayout(b.dataset.layout);
    else if (!b.dataset.id) toggle(false);
    else if (dashLayout() === 'desk') { desk.pick(b.dataset.id); sync(); }
    else toggleDashPanel(b.dataset.id);
  });
  // The layouts are one stop for Tab; the arrows move between them.
  el.querySelector('.c-tiles').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const tiles = [...el.querySelectorAll('.c-tile')];
    const t = tiles.at((tiles.indexOf(e.target.closest('.c-tile')) + step) % tiles.length);
    setDashLayout(t.dataset.layout);
    t.focus();
  });
  return { toggle, sync, isOpen: () => !el.hidden };
}
