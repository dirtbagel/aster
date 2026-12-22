// Small motions shared by the pages (1.2):
// - Tabs, segment buttons and size pickers: the highlight slides to the one you
//   pick instead of jumping (a short-lived copy of it glides from the old spot).
// - leave(): something being removed shrinks and fades before it goes.
// - flip(): after a list changes, the items that stay glide to their new places.
// - The play button's ring on a press.
// All of it is skipped with Windows' "reduce motion" and while a game runs, and
// only moves and fades things, so it costs next to nothing.

import { isCore } from './style.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const app = document.getElementById('app');
export const calm = () => reduce.matches || Boolean(app?.classList.contains('gaming'));

const EASE = 'cubic-bezier(.2, .7, .2, 1)';
const SLAM = 'cubic-bezier(.6, 0, 1, .6)'; // Retromorphism: speeds up and stops dead

// ---------- Sliding highlight ----------
const GROUPS = '.wd-seg, .nt-tabs, .mp-sizes, .settings .seg';
const ON = ':scope > :is(.on, [aria-checked="true"])';

// The picked item's spot inside its group, as left/top/width/height.
const spot = (el, box) => {
  const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  return { left: a.left - b.left - box.clientLeft, top: a.top - b.top - box.clientTop, width: a.width, height: a.height };
};

document.addEventListener('click', (e) => {
  const box = e.target.closest?.(GROUPS);
  if (!box || calm()) return;
  const was = box.querySelector(ON);
  if (!was) return;
  const from = spot(was, box);
  const at = { x: e.clientX, y: e.clientY };
  const byKey = e.detail === 0; // a keyboard "click": no pointer spot to find a redrawn group by
  // Let the page handle the click (it may redraw the whole group), then glide.
  requestAnimationFrame(() => {
    let now = box;
    if (!now.isConnected) {
      // Redrawn: find the new group by its name, or else under the pointer
      const name = box.getAttribute('aria-label');
      now = (name && [...document.querySelectorAll(GROUPS)].find((g) => g.getAttribute('aria-label') === name))
        || (!byKey && document.elementFromPoint(at.x, at.y)?.closest(GROUPS));
      if (!now) return;
    }
    const to = now.querySelector(ON);
    if (!to || (now === box && to === was)) return;
    const end = spot(to, now);
    if (Math.abs(end.left - from.left) < 1 && Math.abs(end.top - from.top) < 1) return;
    glide(now, to, from, end);
  });
}, true);

function glide(box, to, from, end) {
  // The picked item's own background steps aside (with no fade) while the copy glides in.
  // Turn its transition off first, so the colour read is where it ends up.
  to.style.transition = 'none';
  const cs = getComputedStyle(to);
  const g = document.createElement('span');
  g.className = 'm-glider';
  g.setAttribute('aria-hidden', 'true');
  Object.assign(g.style, { background: cs.background, boxShadow: isCore() ? '' : cs.boxShadow, borderRadius: cs.borderRadius, left: `${end.left}px`, top: `${end.top}px`, width: `${end.width}px`, height: `${end.height}px` });
  box.querySelector(':scope > .m-glider')?.remove();
  box.prepend(g);
  box.classList.add('m-gliding');
  const a = g.animate([
    { transform: `translate(${from.left - end.left}px, ${from.top - end.top}px)`, width: `${from.width}px`, height: `${from.height}px` },
    { transform: 'none', width: `${end.width}px`, height: `${end.height}px` },
  ], isCore() ? { duration: 280, easing: EASE } : { duration: 130, easing: SLAM });
  const done = () => {
    g.remove();
    if (!box.querySelector(':scope > .m-glider')) box.classList.remove('m-gliding');
    void to.offsetWidth; // take the background back at once, then let it transition again
    to.style.transition = '';
  };
  a.onfinish = done;
  a.oncancel = done;
}

// ---------- Play: a ring spreads out on each press ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.play');
  if (!b || b.disabled || calm()) return;
  b.classList.remove('m-burst');
  void b.offsetWidth; // restart the ring on quick presses
  b.classList.add('m-burst');
});
document.addEventListener('animationend', (e) => { if (e.animationName === 'm-burst') e.target.classList.remove('m-burst'); });

// ---------- Leaving ----------
// Shrink and fade `el`, then run `then` (which removes it). Runs `then` at once when calm.
export function leave(el, then) {
  if (!el || calm()) { then(); return; }
  let ran = false;
  const go = () => { if (!ran) { ran = true; then(); } };
  el.style.pointerEvents = 'none';
  el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.9)' }], { duration: 180, easing: 'ease-in', fill: 'forwards' }).onfinish = go;
  setTimeout(go, 400); // in case the animation never ends (window hidden)
}

// ---------- Closing the gap ----------
// Remember where the children of `box` are, run `change`, then glide the ones
// that are still there (matched by `key`) from their old place to the new one.
export function flip(box, key, change) {
  if (!box || calm()) { change(); return; }
  const before = new Map();
  for (const el of box.children) {
    const k = key(el);
    if (k != null) before.set(k, el.getBoundingClientRect());
  }
  change();
  for (const el of box.children) {
    const was = before.get(key(el));
    if (!was) continue;
    const r = el.getBoundingClientRect();
    const dx = was.left - r.left, dy = was.top - r.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 280, easing: EASE, composite: 'add' });
  }
}

// ---------- Widening ----------
// Run `change`, then ease `el`'s width from what it was to what it is now.
export function widen(el, change) {
  if (!el || calm()) { change(); return; }
  const w = el.getBoundingClientRect().width;
  change();
  const n = el.getBoundingClientRect().width;
  if (Math.abs(n - w) < 1) return;
  el.animate([{ width: `${w}px` }, { width: `${n}px` }], { duration: 220, easing: EASE });
}
