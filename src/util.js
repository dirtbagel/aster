// Small helpers shared by every part of Aster.

export const $ = (id) => document.getElementById(id);
// Write only when it changed: rewriting the same text still makes the page lay out and redraw.
export const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };
export const setAttr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
// Make outside text (place names, anything from a website) safe to put inside HTML.
export const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** An element with a class and some text. */
export const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
export const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

/** The pixels Windows gave for an icon or a small picture ({ w, h, rgba }), on a canvas. */
export function pixels(p) {
  const cv = mk('canvas');
  cv.width = p.w; cv.height = p.h;
  cv.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(atob(p.rgba), (ch) => ch.charCodeAt(0)), p.w, p.h), 0, 0);
  return cv;
}
// Settings, if it's open, looks at its values again (settings.js), after a change made somewhere else.
export const redrawSettings = () => window.dispatchEvent(new Event('aster:settings'));

// A dialog that covers the page keeps Tab inside it: past the last control
// back to the first, and the other way with Shift+Tab.
const TABBABLE = 'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';
export function trapTab(box) {
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const list = [...box.querySelectorAll(TABBABLE)].filter((n) => n.checkVisibility?.() ?? true);
    if (!list.length) { e.preventDefault(); return; }
    const first = list[0], last = list[list.length - 1];
    const inside = box.contains(document.activeElement) && list.includes(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
  });
}

// A short message at the bottom of the window.
let toastTimer = null;
export function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

// A friendly empty, loading or error state: an icon, a line, a hint and maybe a button.
const EMPTY_ICONS = {
  cloud: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/><path d="M4 4l16 16"/>',
  news: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  pin: '<path d="M12 21s-6-5.3-6-11a6 6 0 0 1 12 0c0 5.7-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  game: '<path d="M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.3 1.9L15 14H9l-1.7 1.9A3 3 0 0 1 2 14v-1a4 4 0 0 1 4-4z"/><path d="M7 12v2M6 13h2M16.5 12.5h.01M18 14h.01"/>',
  wait: '<circle cx="12" cy="12" r="8" stroke-dasharray="4 4"/>',
};
// A card's status line (design spec › Status): a 7px dot and a short label, never colour
// alone. kind: offline (amber), down (red), setup (grey) or ok (green). action is HTML.
export const statusLine = (kind, text, action = '') => `<div class="st-line st-${kind}"><i aria-hidden="true"></i><span>${esc(text)}</span>${action}</div>`;

export function emptyState(icon, title, hint = '', action = '') {
  return `<div class="empty"><span class="empty-i"><svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${EMPTY_ICONS[icon] ?? ''}</svg></span><span class="empty-t">${esc(title)}</span>${hint ? `<span class="empty-h">${esc(hint)}</span>` : ''}${action}</div>`;
}

// While something loads: soft placeholder shapes in the layout of what's coming,
// with a slow shimmer, the way Apple and Google apps load lists and grids. The
// layout doesn't jump when the real content arrives, and a screen reader still
// hears the label.
const bar = (w, cls = '') => `<i class="sk-bar ${cls}" style="width:${w}%"></i>`;
export function loadingState(kind, label) {
  const said = `<span class="sr-only" role="status">${esc(label)}</span>`;
  if (kind === 'tiles') {
    return said + Array.from({ length: 6 }, () => `<span class="sk-tile" aria-hidden="true"><i class="sk-block"></i>${bar(70)}</span>`).join('');
  }
  if (kind === 'rows') {
    const widths = [[92, 64], [84, 48], [88, 58], [76, 40]];
    return `${said}<div class="sk-rows" aria-hidden="true">${widths.map(([a, b]) => `<span class="sk-row"><i class="sk-block sk-thumb"></i><span class="sk-lines">${bar(a)}${bar(b)}${bar(28, 'sk-small')}</span></span>`).join('')}</div>`;
  }
  // 'weather': a hero line, a big number, then a strip of hours and a list of days
  return `${said}<div class="sk-wx" aria-hidden="true">${bar(38)}<i class="sk-block sk-hero"></i><i class="sk-block sk-strip"></i><i class="sk-block sk-list"></i></div>`;
}
