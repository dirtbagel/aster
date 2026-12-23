// A phone page that shows something the PC already has (the weather, PC stats, the news…):
// it asks when it opens, again every so often while it stays open, and never while hidden.
// While it waits it shows the same soft loading shapes as the desktop; if the PC can't answer
// it says why in plain words and tries again by itself.
import { get } from './link.js';
import { icon } from './icons.js';
import { esc } from '../util.js';

export const waiting = (rows = 3) => `<div class="p-wait" aria-label="Loading">${'<i></i>'.repeat(rows)}</div>`;
export const empty = (ic, title, hint = '') => `<div class="p-empty">${icon(ic, 30)}<b>${esc(title)}</b>${hint ? `<span>${esc(hint)}</span>` : ''}</div>`;

/**
 * spec: id, title, icon, inBar, what (the get, or a function that names it), args() (its arguments), every (ms between asks),
 * render(box, data) to draw it, and head(box) for anything above (tabs).
 */
export function dataPage(spec) {
  let box = null, timer = 0, seq = 0, open = false, had = false;
  async function load() {
    const mine = ++seq;
    try {
      const data = await get(typeof spec.what === 'function' ? spec.what() : spec.what, spec.args?.());
      if (mine !== seq || !open) return;
      had = true;
      spec.render(box, data);
    } catch (e) {
      if (mine !== seq || !open) return;
      if (!had) box.innerHTML = empty('info', 'Not here just now', e.message);
    }
  }
  return {
    id: spec.id, title: spec.title, icon: spec.icon, inBar: Boolean(spec.inBar),
    build(el) {
      el.innerHTML = `<h1 class="p-title">${esc(spec.title)}</h1><div class="p-head"></div><div class="p-content">${waiting()}</div>`;
      spec.head?.(el.querySelector('.p-head'), () => { had = false; box.innerHTML = waiting(); load(); });
      box = el.querySelector('.p-content');
    },
    show() {
      open = true;
      clearInterval(timer);
      load();
      if (spec.every) timer = setInterval(() => { if (!document.hidden) load(); }, spec.every);
    },
    hide() { open = false; clearInterval(timer); timer = 0; },
    reload: () => load(),
  };
}
