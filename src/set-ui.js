// The pieces every settings page is made of: a switch, a choice, a button row, a value,
// and the titled group that holds them.
//
// A row shows what is true now and can look again: its sync() reads the value once more, and
// syncRows() asks every row on screen. So one changed setting never means drawing the others anew,
// which made buttons flicker and the page jump to the top (2.0).
import { play } from './sounds.js';
import { mk } from './util.js';

export const svg = (inner, size = 16) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

/** A plain button for a row. `label` is what a screen reader hears where the words alone don't say enough. */
export const btn = (text, fn, { cls = 'set-btn', label } = {}) => {
  const b = Object.assign(mk('button', cls, text), { type: 'button', onclick: fn });
  if (label) b.setAttribute('aria-label', label);
  return b;
};

/** Adds something a row checks again whenever a setting changes. */
export const onSync = (row, fn) => { const first = row.sync; row.sync = () => { first?.(); fn(); }; return row; };
/** A row that is only there while test() says so. */
export const showWhen = (row, test) => { const look = () => { row.hidden = !test(); }; look(); return onSync(row, look); };
/** Brings every row inside `root` up to date. */
export const syncRows = (root) => { for (const r of root.querySelectorAll('.set-card > *')) r.sync?.(); };
/** Says that a row changed something; Settings answers by bringing the others up to date. */
export const changed = (node) => node.dispatchEvent(new Event('aster:set', { bubbles: true }));

/** A switch. set(on) may take a moment; the switch then shows what get() says. */
export const sw = (label, get, set) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'toggle-item';
  b.setAttribute('role', 'switch');
  b.sync = () => b.setAttribute('aria-checked', String(get()));
  b.sync();
  b.innerHTML = `<span>${label}</span><span class="switch" aria-hidden="true"></span>`;
  b.onclick = async () => { await set(!get()); b.sync(); play(get() ? 'on' : 'off'); changed(b); };
  return b;
};

/** The small line under a row's label; a function when it follows a setting. */
export const describe = (row, text) => {
  const live = typeof text === 'function';
  row.dataset.desc = live ? text() : text;
  row.removeAttribute('title');
  if (live) row.dataset.live = '';
  if (live) onSync(row, () => { const small = row.querySelector('.set-desc'); if (small) small.textContent = text(); });
  return row;
};

// A label and a few choices side by side; set(key) runs when one is picked.
export const choice = (label, opts, get, set) => {
  const row = document.createElement('div');
  row.className = 'choice-row';
  row.append(Object.assign(document.createElement('span'), { textContent: label }));
  const seg = document.createElement('span');
  seg.className = 'seg';
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', label);
  const mark = () => seg.querySelectorAll('button').forEach((x) => {
    const on = x.dataset.k === String(get());
    x.classList.toggle('on', on);
    x.setAttribute('aria-checked', String(on));
  });
  for (const [k, t] of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    b.dataset.k = k;
    b.setAttribute('role', 'radio');
    b.onclick = async () => { if (String(get()) === k) return; await set(k); mark(); play('tap'); changed(b); };
    seg.append(b);
  }
  mark();
  row.sync = mark;
  row.append(seg);
  return row;
};

// A label (and a line under it) with one button on the right. Its words can be a function.
export const action = (label, text, fn, desc) => {
  const row = document.createElement('div');
  row.className = 'choice-row set-action';
  row.append(Object.assign(document.createElement('span'), { textContent: label }));
  if (desc) describe(row, desc);
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'set-btn';
  const word = () => { const t = typeof text === 'function' ? text() : text; if (b.textContent !== t) b.textContent = t; };
  word();
  if (typeof text === 'function') onSync(row, word);
  b.onclick = async () => { await fn(); changed(b); };
  row.append(b);
  return row;
};

// A label and a value, nothing to change.
export const value = (label, text) => {
  const row = document.createElement('div');
  row.className = 'choice-row set-value';
  row.append(Object.assign(document.createElement('span'), { textContent: label }), Object.assign(document.createElement('span'), { className: 'set-val', textContent: text }));
  return row;
};

// A titled group of rows on one rounded surface, with an optional note under it.
export const group = (title, rows, foot = '') => {
  const g = document.createElement('section');
  g.className = 'set-group';
  if (title) g.append(Object.assign(document.createElement('h4'), { className: 'set-gt', textContent: title }));
  const c = document.createElement('div');
  c.className = 'set-card';
  for (const r of rows.filter(Boolean)) {
    // A row's longer explanation shows as a small line under its label.
    const text = r.dataset?.desc || (r.matches?.('.toggle-item, .choice-row') ? r.title : '');
    if ((text || r.dataset?.live === '') && !r.querySelector('.set-desc')) {
      const lab = r.querySelector(':scope > .set-lab') || r.querySelector(':scope > span');
      if (lab) {
        lab.classList.add('set-lab');
        lab.append(Object.assign(document.createElement('small'), { className: 'set-desc', textContent: text }));
        r.removeAttribute('title');
      }
    }
    c.append(r);
  }
  g.append(c);
  if (foot) g.append(Object.assign(document.createElement('p'), { className: 'set-foot', textContent: foot }));
  return g;
};
