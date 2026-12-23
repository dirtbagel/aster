// Settings › Pages and dashboard › Sidebar pages: each page with arrows (or drag the handle) to move it, and a switch to hide it.
import { PAGE_NAMES } from './page-list.js';
import { el } from './dom.js';
import { describe, group, onSync, svg, sw } from './set-ui.js';
import { moveRailPage, railHidden, railOrder, railShown, resetRail, setRailHidden } from './sidebar.js';
import { play } from './sounds.js';
import { esc } from './util.js';

/** Its rows. A new order draws them again; hiding one only changes the numbers beside them. */
export function sidebarGroups({ redraw }) {
  const ICONS = {};
  for (const b of el.rail.querySelectorAll('.rail-item[data-page]')) ICONS[b.dataset.page] = b.querySelector('svg')?.innerHTML ?? '';
  const rows = railOrder().map((p, i, all) => {
    const row = sw(PAGE_NAMES[p], () => !railHidden(p), (on) => setRailHidden(p, !on));
    row.classList.add('set-page');
    row.dataset.page = p;
    const lab = row.querySelector(':scope > span');
    lab.classList.add('set-lab');
    lab.innerHTML = `<span class="set-pi">${svg(ICONS[p], 18)}</span><span>${esc(PAGE_NAMES[p])}</span>`;
    describe(row, () => (railHidden(p) ? 'Hidden. Still in search (Ctrl+K).' : ''));
    const key = Object.assign(document.createElement('kbd'), { className: 'set-key' });
    const number = () => { key.textContent = String(railShown().indexOf(p) + 1 || ''); };
    number();
    onSync(row, number);
    const arrows = document.createElement('span');
    arrows.className = 'set-arrows';
    for (const [d, label, path] of [[-1, 'up', 'M6 15l6-6 6 6'], [1, 'down', 'M6 9l6 6 6-6']]) {
      const a = document.createElement('span');
      a.setAttribute('role', 'button');
      a.tabIndex = 0;
      a.className = 'set-arrow';
      a.setAttribute('aria-label', `Move ${PAGE_NAMES[p]} ${label}`);
      a.innerHTML = svg(`<path d="${path}"/>`, 14);
      const go = (e) => { e.stopPropagation(); e.preventDefault(); moveRailPage(p, i + d); play('tap'); redraw(); el.settings.querySelector(`.set-page[data-page="${p}"] .set-arrow:nth-child(${d < 0 ? 1 : 2})`)?.focus(); };
      a.onclick = go;
      a.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') go(e); };
      if ((d < 0 && i === 0) || (d > 0 && i === all.length - 1)) a.setAttribute('aria-disabled', 'true');
      arrows.append(a);
    }
    const grip = Object.assign(document.createElement('span'), { className: 'set-grip', title: 'Drag to move' });
    grip.innerHTML = svg('<circle cx="9" cy="6" r=".8"/><circle cx="15" cy="6" r=".8"/><circle cx="9" cy="12" r=".8"/><circle cx="15" cy="12" r=".8"/><circle cx="9" cy="18" r=".8"/><circle cx="15" cy="18" r=".8"/>', 16);
    grip.addEventListener('pointerdown', (e) => dragRow(e, row, p, redraw));
    grip.addEventListener('click', (e) => e.stopPropagation());
    row.prepend(grip);
    row.insertBefore(key, row.querySelector('.switch'));
    row.insertBefore(arrows, key);
    return row;
  });
  const settingsRow = document.createElement('div');
  settingsRow.className = 'choice-row set-value set-page';
  settingsRow.innerHTML = `<span class="set-grip off"></span><span class="set-lab"><span class="set-pi">${svg(el.rail.querySelector('[data-page="settings"] svg')?.innerHTML ?? '', 18)}</span><span>Settings</span></span><span class="set-val">Always shown</span><kbd class="set-key">9</kbd>`;
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'set-link';
  reset.textContent = 'Back to the usual order';
  reset.onclick = () => { resetRail(); redraw(); };
  const g = group('', [...rows, settingsRow], 'Drag the handle, or use the arrows, to change the order. The number keys follow it. Right-click the sidebar to come back here.');
  g.append(reset);
  return [g];
}

// Drag a page's row by its handle; the order changes when you let go.
function dragRow(e, row, p, redraw) {
  e.preventDefault();
  e.stopPropagation();
  const card = row.parentElement;
  const rows = [...card.querySelectorAll('.set-page[data-page]')];
  const from = rows.indexOf(row);
  const tops = rows.map((r) => r.getBoundingClientRect());
  const startY = e.clientY;
  let to = from;
  row.classList.add('dragging');
  row.setPointerCapture?.(e.pointerId);
  const move = (ev) => {
    const dy = ev.clientY - startY;
    row.style.transform = `translateY(${dy}px)`;
    const mid = tops[from].top + tops[from].height / 2 + dy;
    to = tops.findIndex((r) => mid < r.bottom);
    if (to < 0) to = rows.length - 1;
    rows.forEach((r, i) => {
      if (r === row) return;
      const shift = from < to && i > from && i <= to ? -tops[from].height : from > to && i >= to && i < from ? tops[from].height : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    rows.forEach((r) => { r.style.transform = ''; });
    row.classList.remove('dragging');
    if (to !== from) { moveRailPage(p, to); play('tap'); }
    redraw();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}
