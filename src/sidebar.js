// The sidebar's order and which pages it shows (Settings › Sidebar).
// Settings always sits last, on 9. Number keys 1–8 follow the order of the pages
// that show; a hidden page can still be opened from search (Ctrl+K).
import { el } from './dom.js';

export const RAIL_PAGES = ['music', 'weather', 'pc', 'launcher', 'notes', 'news', 'world', 'mine'];

const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
let order = read('railOrder');
// Keep only known pages, once each, and add any page a newer version brought in.
order = [...new Set([...(Array.isArray(order) ? order : []).filter((p) => RAIL_PAGES.includes(p)), ...RAIL_PAGES])];
let hidden = new Set((read('railHidden') ?? []).filter((p) => RAIL_PAGES.includes(p)));

export const railOrder = () => [...order];
export const railHidden = (p) => hidden.has(p);
/** The pages that show, in order: what keys 1–8 open. */
export const railShown = () => order.filter((p) => !hidden.has(p));

function save() {
  localStorage.setItem('railOrder', JSON.stringify(order));
  localStorage.setItem('railHidden', JSON.stringify([...hidden]));
}

/** Puts the rail's buttons in order, hides the hidden ones and numbers the rest. */
export function applyRail() {
  const gap = el.rail.querySelector('.rail-gap');
  const btns = Object.fromEntries([...el.rail.querySelectorAll('.rail-item[data-page]')].map((b) => [b.dataset.page, b]));
  const shown = railShown();
  for (const p of order) {
    const b = btns[p];
    if (!b) continue;
    el.rail.insertBefore(b, gap);
    b.hidden = hidden.has(p);
    const name = b.querySelector('span')?.textContent ?? p;
    const n = shown.indexOf(p);
    b.title = n >= 0 ? `${name} (${n + 1})` : name;
  }
  window.dispatchEvent(new Event('aster:rail'));
}

export function moveRailPage(p, to) {
  const from = order.indexOf(p);
  if (from < 0) return;
  to = Math.max(0, Math.min(order.length - 1, to));
  if (to === from) return;
  order.splice(from, 1);
  order.splice(to, 0, p);
  save();
  applyRail();
}

export function setRailHidden(p, off) {
  if (off) hidden.add(p); else hidden.delete(p);
  // At least one page stays, so the sidebar is never empty.
  if (railShown().length === 0) hidden.delete(p);
  save();
  applyRail();
}

export function resetRail() {
  order = [...RAIL_PAGES];
  hidden = new Set();
  save();
  applyRail();
}

applyRail();
