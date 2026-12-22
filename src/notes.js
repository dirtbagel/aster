// The Notes page: a few quick notes, each with free text and a checklist.
// Saved in Aster's own storage as you type (localStorage, like its settings).

import { readJson, setText, toast } from './util.js';
import { flip, leave, widen } from './motion.js';

const KEY = 'notes';
// The most one note holds, the same as from the phone, so one note can't use up all the room
// Aster has for saving (about 5 million letters for everything). A longer note from before
// this limit is kept whole; it just can't grow.
const MAX_TEXT = 100_000;
const MAX_ITEM = 2000;
const MAX_ITEMS = 500;
let notes = load();
let current = localStorage.getItem('noteOpen') ?? notes[0].id;
if (!notes.some((n) => n.id === current)) current = notes[0].id; // also the old Clipboard tab, now gone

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
    const was = unsaved;
    try { localStorage.setItem(KEY, JSON.stringify(notes)); unsaved = null; } catch { saveRest(); }
    if (unsaved !== was) renderFoot();
  };
  if (now) write(); else saveTimer = setTimeout(write, 400);
}
// There isn't room for everything: save the other notes, and leave the one that grew the most as it
// was last saved. Its new text stays on screen, and is saved once there is room.
let unsaved = null; // that note, or true when none could be saved
function saveRest() {
  const size = (n) => (n ? JSON.stringify(n).length : 0);
  const kept = readJson(KEY);
  const old = new Map((Array.isArray(kept) ? kept : []).filter(Boolean).map((n) => [n.id, n]));
  const grew = (n) => size(n) - size(old.get(n.id));
  const big = notes.reduce((a, b) => (grew(b) > grew(a) ? b : a));
  const told = unsaved;
  try {
    localStorage.setItem(KEY, JSON.stringify(notes.map((n) => (n === big ? old.get(n.id) : n)).filter(Boolean)));
    unsaved = big;
    if (told !== big) toast(`There isn't room to save “${big.title || 'Untitled'}”. Make it shorter. Your other notes are saved.`);
  } catch {
    unsaved = true;
    if (told !== true) toast('Notes could not be saved: there is no room left. Delete or shorten a note.');
  }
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
  tabs.replaceChildren(...btns, add);
}

function open(id) {
  current = id;
  try { localStorage.setItem('noteOpen', id); } catch { /* storage full: this note just won't be the one that opens next time */ }
  armed = false;
  renderTabs();
  renderNote();
}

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
text.maxLength = MAX_TEXT;
text.addEventListener('input', () => {
  if (text.value.length >= MAX_TEXT && note().text.length < MAX_TEXT) toast(`This note is full: ${MAX_TEXT.toLocaleString()} letters is the most one holds.`);
  note().text = text.value;
  grow();
  touched();
});

const full = () => { const is = note().items.length >= MAX_ITEMS; if (is) toast(`This list is full: ${MAX_ITEMS} items is the most one note holds.`); return is; };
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
    inp.maxLength = MAX_ITEM;
    inp.value = it.text;
    inp.placeholder = 'List item';
    inp.setAttribute('aria-label', 'List item');
    inp.oninput = () => { it.text = inp.value; touched(); };
    inp.onkeydown = (e) => {
      if (e.key === 'Enter') { // a new line below
        e.preventDefault();
        if (full()) return;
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
  if (full()) return;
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
function renderFoot() {
  const n = note();
  if (!n) return;
  const words = [n.text, ...n.items.map((i) => i.text)].join(' ').trim().split(/\s+/).filter(Boolean).length;
  setText(box.querySelector('.nt-edited'), unsaved === n || unsaved === true ? 'Not saved: no room left' : `Edited ${ago(n.edited)}`);
  setText(box.querySelector('.nt-words'), `${words} word${words === 1 ? '' : 's'}`);
}

/** The Notes page opened: the text box grows to fit now that it can be measured. */
export function notesShown() { grow(); renderFoot(); }

open(current);

/** Every note's id, title and text, for search. */
export const notesList = () => notes.map((n) => ({ id: n.id, title: n.title || 'Untitled', text: [n.text, ...(n.items ?? []).map((i) => i.text ?? '')].join(' ') }));
/** Every note in full, for the phone link (Notes on the phone). */
export const notesFull = () => notes.map((n) => ({ id: n.id, title: n.title, text: n.text, items: n.items.map((i) => ({ text: i.text ?? '', done: Boolean(i.done) })), edited: n.edited }));
/** A note edited on the phone. Returns false if it doesn't exist any more. */
export function saveNoteFrom(id, { title, text, items }) {
  const n = notes.find((x) => x.id === id);
  if (!n) return false;
  if (typeof title === 'string') n.title = title.slice(0, 60);
  if (typeof text === 'string') n.text = text.slice(0, Math.max(MAX_TEXT, n.text.length)); // never cuts a longer note from before
  if (Array.isArray(items)) n.items = items.slice(0, Math.max(MAX_ITEMS, n.items.length)).map((i) => ({ text: String(i?.text ?? '').slice(0, MAX_ITEM), done: Boolean(i?.done) }));
  n.edited = Date.now();
  save(true);
  if (id === current) open(id);
  return true;
}
/** Show one note (the caller switches to the Notes page). */
export function openNote(id) { if (notes.some((n) => n.id === id)) open(id); }
