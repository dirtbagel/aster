// Slide-in notices: a small card at the top right for things happening now
// (a plane overhead, the space station rising, an aurora chance). At most two
// show at once; each slides away after a while or with its ×. Nothing is drawn
// while none shows.

import { esc } from './util.js';
import { extra } from './extras.js';

// Settings for these features live in the shared Extras store (see sky-settings.js).
export const pref = (key, def) => extra(key) ?? def;

const ICONS = {
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  station: '<rect x="9" y="9" width="6" height="6" rx="1"/><path d="M3 6h4v12H3zM17 6h4v12h-4zM7 12h2M15 12h2"/>',
  meteor: '<path d="M4 4l9 9M8 3l7 7M3 8l7 7"/><circle cx="17" cy="17" r="3.5"/>',
  aurora: '<path d="M3 19c2-6 4-9 6-9s2.5 5 4 5 3-7 4.5-7S20 12 21 14"/><path d="M3 21h18"/>',
  update: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1"/>',
};
export const icon = (name, size = 18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] ?? ICONS.sun}</svg>`;

let stack = null;
function host() {
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'al-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.getElementById('app').append(stack);
  }
  return stack;
}
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Show a notice. kind: a colour and icon name (plane, station, meteor, aurora).
 * label: small coloured header. title, lines[]: the text. credit: the data's source.
 * onOpen: what clicking the card does. Returns a function that closes it early.
 */
export function notice({ id, kind, label, title, lines = [], credit = '', onOpen, ms = 20_000 }) {
  const box = host();
  if (id && box.querySelector(`[data-id="${CSS.escape(id)}"]`)) return () => {};
  const n = document.createElement('section');
  n.className = `al-card al-${kind}`;
  if (id) n.dataset.id = id;
  n.innerHTML = `<div class="al-h">${icon(kind, 16)}<span class="al-l">${esc(label)}</span>
      <button type="button" class="al-x" aria-label="Dismiss">×</button></div>
    <span class="al-t">${esc(title)}</span>
    ${lines.filter(Boolean).map((l) => `<span class="al-s">${esc(l)}</span>`).join('')}
    ${credit ? `<span class="al-c">${esc(credit)}</span>` : ''}`;
  let timer = 0;
  const close = () => {
    clearTimeout(timer);
    if (!n.isConnected || n.classList.contains('out')) return;
    n.classList.add('out');
    setTimeout(() => n.remove(), calm() ? 0 : 320);
  };
  n.querySelector('.al-x').onclick = (e) => { e.stopPropagation(); close(); };
  n.onclick = () => { onOpen?.(); close(); };
  // Hovering keeps it up.
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, ms); };
  n.onmouseenter = () => clearTimeout(timer);
  n.onmouseleave = arm;
  while (box.children.length >= 2) box.firstElementChild.remove();
  box.append(n);
  requestAnimationFrame(() => n.classList.add('in'));
  arm();
  return close;
}
