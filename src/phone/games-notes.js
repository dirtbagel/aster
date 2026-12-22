// The phone's Launcher and Notes pages. Launcher lists the games Aster found on the PC; a tap
// asks first, then starts the game on the PC (the phone only ever sends the game's short id:
// paths stay on the PC). Notes reads and edits the PC's notes: a change is saved to the PC
// with Save, or by itself when you leave the note or the screen locks. Until the PC has it, the
// phone keeps it open.
import { beforeRest, command } from './link.js';
import { dataPage, empty } from './data-page.js';
import { icon } from './icons.js';
import { closeSheet, openSheet } from './pages.js';
import { note } from './notices.js';
import { on } from './state.js';
import { esc } from '../util.js';

// ---------- Launcher ----------
let games = [];
// Each game gets a tile in a colour of its own, picked from its name, like the desktop's covers without art.
const hue = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

function launcher(box, list) {
  games = Array.isArray(list) ? list : [];
  if (!games.length) { box.innerHTML = empty('launcher', 'No games found yet', 'Open Launcher in Aster on your PC once, and your games show here too.'); return; }
  box.innerHTML = `<p class="p-lead">Tap a game to start it on your PC.</p><div class="lg-grid">${games.map((g, i) => `
    <button type="button" class="lg-tile" data-game="${i}" style="--h:${hue(g.name)}"><span class="lg-art" aria-hidden="true">${esc((g.name.match(/[A-Za-z0-9]/)?.[0] ?? '?').toUpperCase())}</span><span class="lg-name">${esc(g.name)}</span><span class="lg-src">${esc(g.source ?? '')}</span></button>`).join('')}</div>`;
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-game]');
  if (t) {
    const g = games[Number(t.dataset.game)];
    if (!g) return;
    openSheet(`<div class="p-sheet-h"><span>Start on your PC?</span><button type="button" class="p-icon-b" data-close aria-label="Close">${icon('close', 20)}</button></div>
      <p class="p-sheet-sub">${esc(g.name)} opens on your PC, not on this phone.</p>
      <div class="p-sheet-btns"><button type="button" class="p-btn" data-close>Cancel</button><button type="button" class="p-btn p-btn-main" data-start="${esc(g.id)}">Start</button></div>`);
    return;
  }
  const s = e.target.closest('[data-start]');
  if (s) {
    closeSheet();
    const g = games.find((x) => x.id === s.dataset.start);
    command('launch-game', { id: s.dataset.start }).then(() => note(`Starting ${g?.name ?? 'the game'} on your PC.`)).catch((err) => note(err.message));
  }
});

export const launcherPage = dataPage({ id: 'launcher', title: 'Launcher', icon: 'launcher', what: 'launcher', render: launcher });

// ---------- Notes ----------
let notes = [];
let editing = null; // { id, title, text, items, dirty, edits }
let notesBox = null;
const when = (ms) => (ms ? new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '');
const preview = (n) => (n.text || n.items.map((i) => `${i.done ? '✓' : '•'} ${i.text}`).join('  ')).slice(0, 140);

function notesList(box, list) {
  notesBox = box;
  if (editing) return; // a note being edited isn't swept away by a refresh
  notes = Array.isArray(list) ? list : [];
  if (!notes.length) { box.innerHTML = empty('notes', 'No notes yet', 'Notes you write in Aster on your PC show here, and you can edit them.'); return; }
  box.innerHTML = `<div class="nt-list">${notes.map((n, i) => `<button type="button" class="p-card nt-item" data-note="${i}"><b>${esc(n.title || 'Untitled')}</b><span>${esc(preview(n)) || '<i>Empty</i>'}</span><em>${esc(when(n.edited))}</em></button>`).join('')}</div>`;
}

function editor() {
  const n = editing;
  notesBox.innerHTML = `<div class="nt-ed">
    <div class="nt-bar"><button type="button" class="p-btn nt-back">${icon('back', 18)}Notes</button><span class="nt-state" aria-live="polite"></span><button type="button" class="p-btn p-btn-main nt-save">Save</button></div>
    <input class="nt-title" maxlength="60" aria-label="Title" placeholder="Title" value="${esc(n.title)}">
    ${n.items.length ? `<ul class="nt-items">${n.items.map((it, i) => `<li><button type="button" class="nt-check${it.done ? ' on' : ''}" data-i="${i}" aria-label="Done" aria-pressed="${it.done}">${it.done ? icon('check', 16) : ''}</button><input class="nt-it" data-i="${i}" value="${esc(it.text)}" aria-label="List item"></li>`).join('')}</ul>
      <button type="button" class="p-btn nt-add">${icon('plus', 16)}Add an item</button>` : ''}
    ${n.text || !n.items.length ? `<textarea class="nt-text" aria-label="Note" placeholder="Write something…">${esc(n.text)}</textarea>` : ''}
  </div>`;
  const ed = notesBox.querySelector('.nt-ed');
  const dirty = () => { editing.dirty = true; editing.edits += 1; ed.querySelector('.nt-state').textContent = 'Not saved yet'; };
  ed.querySelector('.nt-title').addEventListener('input', (e) => { editing.title = e.target.value; dirty(); });
  ed.querySelector('.nt-text')?.addEventListener('input', (e) => { editing.text = e.target.value; dirty(); });
  ed.addEventListener('input', (e) => { if (e.target.matches('.nt-it')) { editing.items[Number(e.target.dataset.i)].text = e.target.value; dirty(); } });
  ed.addEventListener('click', (e) => {
    const c = e.target.closest('.nt-check');
    if (c) { const it = editing.items[Number(c.dataset.i)]; it.done = !it.done; dirty(); editor(); notesBox.querySelector('.nt-state').textContent = 'Not saved yet'; }
    if (e.target.closest('.nt-add')) { editing.items.push({ text: '', done: false }); dirty(); editor(); notesBox.querySelector('.nt-it:last-of-type')?.focus(); }
    if (e.target.closest('.nt-save')) saveNote();
    if (e.target.closest('.nt-back')) leave();
  });
}

// One save at a time: coming back to the page can ask twice for the same one.
let saving = null;
function saveNote() {
  if (!editing) return Promise.resolve(true);
  if (saving?.n !== editing || saving.edits !== editing.edits) {
    const it = { n: editing, edits: editing.edits };
    it.done = sendNote(it).finally(() => { if (saving === it) saving = null; });
    saving = it;
  }
  return saving.done;
}
async function sendNote({ n, edits }) {
  try {
    await command('note-save', { id: n.id, title: n.title, text: n.text, items: n.items });
    if (n.edits !== edits) return true; // more was typed meanwhile, and is still to save
    n.dirty = false;
    const state = notesBox?.querySelector('.nt-state');
    if (state && editing === n) state.textContent = 'Saved on your PC';
    return true;
  } catch (e) {
    if (!document.hidden) note(e.message);
    if (!e.away) n.refused = true; // the PC answered: that note is gone, so asking again won't help
    return false;
  }
}
async function leave() {
  if (editing?.dirty && (!(await saveNote()) || editing?.dirty)) return;
  editing = null;
  notesPage.reload();
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-note]');
  if (!t) return;
  const n = notes[Number(t.dataset.note)];
  if (!n) return;
  editing = { id: n.id, title: n.title ?? '', text: n.text ?? '', items: n.items.map((i) => ({ ...i })), dirty: false, edits: 0 };
  editor();
});

const base = dataPage({ id: 'notes', title: 'Notes', icon: 'notes', what: 'notes', every: 15_000, render: notesList });
export const notesPage = {
  ...base,
  // Leaving the page keeps what you typed: it is saved to the PC on the way out. Whatever the PC
  // didn't get stays here, open, and is sent when the page shows again.
  hide() {
    base.hide();
    if (document.hidden) return; // the phone is resting: beforeRest saves it
    letGo();
  },
  show() {
    // Saved before the phone slept: start from the PC's copy again, which may have changed since.
    if (rested && !editing?.dirty) editing = null;
    rested = false;
    base.show();
    if (editing?.dirty) saveNote();
  },
};
async function letGo() {
  const n = editing;
  if (n?.dirty) await saveNote();
  if (editing === n && (!n?.dirty || n.refused)) editing = null;
}
let rested = false;
beforeRest(() => { rested = true; return editing?.dirty ? saveNote() : null; });
// The link is back while another page shows: send what is still waiting.
on('link', (s) => { if (s.state === 'in' && editing?.dirty) saveNote(); });
