// The Notes page: a few quick notes, each with free text and a checklist.
// Saved in Aster's own storage as you type (localStorage, like its settings).

import { setText, toast } from './util.js';
import { flip, leave, widen } from './motion.js';
import { clipShow } from './clipboard.js';
import { extra } from './extras.js';

const CLIP = 'clip'; // the Clipboard tab's id

const KEY = 'notes';
let notes = load();
let current = localStorage.getItem('noteOpen') ?? notes[0].id;
if (current !== CLIP && !notes.some((n) => n.id === current)) current = notes[0].id;

function load() {
  try {
    const n = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(n) && n.length) {
      return n.filter(Boolean).map((x) => ({ ...blank(''), ...x, items: Array.isArray(x.items) ? x.items : [] }));
    }
  } catch { /* fall through to a fresh pad */ }
  return [blank('Scratch pad')];
}
function blank(title) {
  return { id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, title, text: '', items: [], edited: Date.now() };
}
let saveTimer = 0;
function save(now = false) {
  clearTimeout(saveTimer);
  const write = () => {
    try { localStorage.setItem(KEY, JSON.stringify(notes)); } catch { toast('Notes could not be saved'); }
  };
  if (now) write(); else saveTimer = setTimeout(write, 400);
}
window.addEventListener('beforeunload', () => save(true));
// Closing the window may not fire beforeunload, so also save whenever the page is hidden.
window.addEventListener('pagehide', () => save(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });
const note = () => notes.find((n) => n.id === current);
function touched() { note().edited = Date.now(); renderFoot(); save(); }

const box = document.querySelector('.pg-notes');
const tabs = box.querySelector('.nt-tabs');
const title = box.querySelector('.nt-title');
const text = box.querySelector('.nt-text');
const list = box.querySelector('.nt-items');
const del = box.querySelector('.nt-del');
const pad = box.querySelector('.nt-pad:not(.nt-clip)');
const clipBox = box.querySelector('.nt-clip');

// ---------- Tabs ----------
function renderTabs() {
  const btns = notes.map((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nt-tab';
    b.dataset.key = n.id;
    b.textContent = n.title || 'Untitled';
    if (n.id === current) { b.classList.add('on'); b.setAttribute('aria-current', 'true'); }
    b.onclick = () => open(n.id);
    return b;
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'nt-tab nt-add';
  add.dataset.key = '+';
  add.setAttribute('aria-label', 'New note');
  add.title = 'New note';
  add.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
  add.onclick = () => {
    const n = blank(`Note ${notes.length + 1}`);
    notes.push(n);
    save();
    open(n.id);
    title.focus();
    title.select();
  };
  // Clipboard history sits after the notes, only while it's switched on.
  const extras = [add];
  if (extra('clipHistory')) {
    const cb = document.createElement('button');
    cb.type = 'button';
    cb.className = 'nt-tab nt-cliptab';
    cb.dataset.key = 'clip';
    cb.textContent = 'Clipboard';
    if (current === CLIP) { cb.classList.add('on'); cb.setAttribute('aria-current', 'true'); }
    cb.onclick = () => open(CLIP);
    extras.push(cb);
  }
  tabs.replaceChildren(...btns, ...extras);
}

function open(id) {
  if (id === CLIP && !extra('clipHistory')) id = notes[0].id;
  current = id;
  localStorage.setItem('noteOpen', id);
  armed = false;
  renderTabs();
  const clip = id === CLIP;
  pad.hidden = clip;
  clipBox.hidden = !clip;
  clipShow(clipBox);
  if (!clip) renderNote();
}
// Turning clipboard history off in Settings takes its tab away.
window.addEventListener('aster:extras', (e) => {
  if (e.detail?.key !== 'clipHistory') return;
  if (current === CLIP && !e.detail.value) open(notes[0].id); else renderTabs();
});

// ---------- The note ----------
function grow() { text.rows = note()?.items?.length ? 1 : 3; text.style.height = 'auto'; text.style.height = `${text.scrollHeight}px`; }
function renderNote() {
  const n = note();
  title.value = n.title;
  text.value = n.text;
  grow();
  renderItems();
  renderFoot();
  setDel();
}
title.addEventListener('input', () => { note().title = title.value; touched(); renderTabs(); });
title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.focus(); } });
text.addEventListener('input', () => { note().text = text.value; grow(); touched(); });

function renderItems(focus = -1) {
  const n = note();
  list.replaceChildren(...n.items.map((it, i) => {
    const row = document.createElement('div');
    row.className = 'nt-item';
    row.classList.toggle('done', it.done);
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = it.done;
    cb.setAttribute('aria-label', 'Done');
    cb.onchange = () => { it.done = cb.checked; row.classList.toggle('done', it.done); touched(); };
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'nt-line';
    inp.value = it.text;
    inp.placeholder = 'List item';
    inp.setAttribute('aria-label', 'List item');
    inp.oninput = () => { it.text = inp.value; touched(); };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') { // a new line below
        e.preventDefault();
        n.items.splice(i + 1, 0, { text: '', done: false });
        touched();
        renderItems(i + 1);
      } else if (e.key === 'Backspace' && !inp.value) { // an empty line goes away
        e.preventDefault();
        n.items.splice(i, 1);
        touched();
        renderItems(Math.max(0, i - 1));
        if (!n.items.length) text.focus();
      }
    };
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'nt-x';
    x.setAttribute('aria-label', 'Remove item');
    x.innerHTML = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    x.onclick = () => { n.items.splice(i, 1); touched(); renderItems(); };
    row.append(cb, inp, x);
    return row;
  }));
  if (focus >= 0) list.querySelectorAll('.nt-line')[focus]?.focus();
}
box.querySelector('.nt-check').onclick = () => {
  note().items.push({ text: '', done: false });
  touched();
  renderItems(note().items.length - 1);
};

// Delete: the button asks once ("Delete?"), a second click deletes.
let armed = false, armTimer = 0;
function setDel() {
  widen(del, () => {
    del.classList.toggle('armed', armed);
    setText(del.querySelector('span'), armed ? 'Delete?' : '');
  });
  del.setAttribute('aria-label', armed ? 'Click again to delete this note' : 'Delete this note');
}
del.onclick = () => {
  if (!armed) {
    armed = true;
    setDel();
    clearTimeout(armTimer);
    armTimer = setTimeout(() => { armed = false; setDel(); }, 3000);
    return;
  }
  const gone = note();
  clearTimeout(armTimer);
  leave(tabs.querySelector(`.nt-tab.on[data-key="${CSS.escape(gone.id)}"]`), () => {
    if (!notes.includes(gone)) return;
    notes = notes.filter((n) => n !== gone);
    if (!notes.length) notes = [blank('Scratch pad')];
    save(true);
    toast(`Deleted ${gone.title || 'the note'}`);
    flip(tabs, (el) => el.dataset.key, () => open(notes[0].id));
  });
};

// ---------- Footer ----------
function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
}
export function renderFoot() {
  const n = note();
  if (!n) return;
  const words = [n.text, ...n.items.map((i) => i.text)].join(' ').trim().split(/\s+/).filter(Boolean).length;
  setText(box.querySelector('.nt-edited'), `Edited ${ago(n.edited)}`);
  setText(box.querySelector('.nt-words'), `${words} word${words === 1 ? '' : 's'}`);
}

/** The Notes page opened: the text box grows to fit now that it can be measured. */
export function notesShown() { if (current === CLIP) clipShow(clipBox); else { grow(); renderFoot(); } }

open(current);

/** Every note's id, title and text, for search. */
export const notesList = () => notes.map((n) => ({ id: n.id, title: n.title || 'Untitled', text: [n.text, ...(n.items ?? []).map((i) => i.text ?? '')].join(' ') }));
/** Show one note (the caller switches to the Notes page). */
export function openNote(id) { if (notes.some((n) => n.id === id)) open(id); }
