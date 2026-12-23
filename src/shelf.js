// The Shelf (2.1): drop files on it, drag them out to any app later. Aster keeps where a file is,
// never the file (src-tauri/src/shelf.rs, which also starts the drag out and reads Downloads).
// Aster Core stands the files on a lit shelf. In Retromorphism each is a save card in a slot: the
// same markup, dressed by styles/shelf.css and styles/retro/shelf.css.

import './styles/shelf.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { esc, pixels, statusLine, toast } from './util.js';
import { page } from './state.js';
import { calm } from './motion.js';
import { readCards } from './retro-clicks.js';
import { DOTS, dotted } from './shelf-dots.js';
import { play } from './sounds.js';
import { style } from './style.js';

const ROW = 4, ROOM = 12;
const box = document.querySelector('.pg-shelf');
const grid = box.querySelector('.sh-grid'), list = box.querySelector('.sh-list'), clear = box.querySelector('.sh-clear');
let items = [];       // what is on the shelf
let latest = [];      // the newest downloads
let over = 0;         // how many files are being held over the page
let arrived = null;   // paths that were here at the last look; anything else slides in

// ---------- Words ----------
const size = (n) => {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let u = 0;
  while (n >= 1000 && u < 4) { n /= 1024; u++; }
  return `${u && n < 10 ? n.toFixed(1) : Math.round(n)} ${n === 1 && !u ? 'byte' : units[u]}`;
};
const about = (f) => (f.missing ? 'Moved or deleted' : f.folder ? `${f.count >= 1000 ? '999+' : f.count} item${f.count === 1 ? '' : 's'}` : size(f.size));
function when(ms) {
  const d = new Date(ms), now = new Date(), mins = Math.round((now - d) / 60_000);
  if (mins < 60) return mins < 1 ? 'Just now' : `${mins} min ago`;
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000);
  if (days < 1) return `Today ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString([], days < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}
const kind = (f) => (f.kind.length > 6 ? '' : f.kind);

// ---------- Pictures ----------
// Windows' own small pictures, asked for once per file as it is now.
const pictures = new Map();
function picture(f) {
  const key = `${f.path}|${f.size}`;
  if (!pictures.has(key)) {
    if (pictures.size > 40) pictures.delete(pictures.keys().next().value);
    pictures.set(key, f.folder || f.missing ? Promise.resolve(null) : invoke('shelf_picture', { path: f.path }).then((p) => {
      const cv = pixels(p);
      return { url: cv.toDataURL(), dots: dotted(cv) };
    }).catch(() => null)); // most files have none
  }
  return pictures.get(key);
}
const FILE = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5"/></svg>';
const FOLDER = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const EJECT = '<svg class="sh-ej" aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><path d="M8 2.5 13.5 9h-11zM2.5 11h11v2.2h-11z"/></svg><span class="sh-times" aria-hidden="true">×</span>';

// ---------- The shelf ----------
const card = (art, label, f) => `<span class="sh-gold"></span><span class="sh-body"><i class="sh-grip"></i><span class="sh-screen">${art}<em>${esc(label)}</em></span></span>${f ?? ''}`;
function cell(f, i) {
  if (f) {
    const isNew = arrived && !arrived.has(f.path);
    return `<div class="sh-cell${f.folder ? ' folder' : ''}${f.missing ? ' gone' : ''}${isNew ? ' new' : ''}" data-i="${i}">
      <div class="sh-bay"><button type="button" class="sh-card" title="${esc(f.path)}" aria-label="${esc(`Open ${f.name}${f.missing ? ', moved or deleted' : ''}`)}">${card(`<span class="sh-art" style="--dots:url(${DOTS[f.folder ? 'folder' : 'file']})">${f.folder ? FOLDER : FILE}</span>`, kind(f))}</button><i class="sh-lip"></i></div>
      <b>${esc(f.name)}</b><small>${esc(about(f))}</small>
      <button type="button" class="sh-x" aria-label="${esc(`Take ${f.name} off the shelf`)}" title="Take it off the shelf">${EJECT}</button></div>`;
  }
  const next = i === items.length, held = next && over > 0;
  const words = held ? ['<span class="in-core">Let go here</span><span class="in-retro">Plug in here</span>', `${over} file${over === 1 ? '' : 's'}`]
    : ['<span class="in-core">Drop files</span><span class="in-retro">Empty slot</span>', next ? '<span class="in-core">or a folder</span><span class="in-retro">Drop a file here</span>' : ''];
  return `<div class="sh-cell vacant${next ? ' next' : ''}${held ? ' held' : ''}">
      <div class="sh-bay">${next ? `<span class="sh-card">${held ? card('', '', over > 1 ? `<span class="sh-n">${over}</span>` : '') : ''}<svg class="sh-plus" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>` : ''}<i class="sh-lip"></i></div>
      <b>${words[0]}</b><small>${words[1]}</small><span class="sh-x" aria-hidden="true">${EJECT}</span></div>`;
}
function draw() {
  const rows = Math.max(1, Math.ceil(Math.min(ROOM, items.length + (over ? 1 : 0)) / ROW));
  box.classList.toggle('none', !items.length && !over);
  box.classList.toggle('over', over > 0);
  clear.hidden = !items.length;
  grid.innerHTML = Array.from({ length: rows * ROW }, (_, i) => cell(items[i], i)).join('');
  for (const n of grid.querySelectorAll('[data-i]')) {
    picture(items[n.dataset.i]).then((p) => {
      if (!p) return;
      const art = n.querySelector('.sh-art');
      art.classList.add('pic');
      art.style = `--pic:url(${p.url});--dots:url(${p.dots[0]});--dots-lit:url(${p.dots[1]})`;
    });
  }
  arrived = new Set(items.map((f) => f.path));
}

function drawLatest() {
  const on = new Set(items.map((f) => f.path.toLowerCase()));
  list.innerHTML = latest.map((f, i) => {
    const here = on.has(f.path.toLowerCase());
    return `<li data-d="${i}"><span class="sh-k">${esc(kind(f).slice(0, 4)) || FILE}</span><span class="sh-l"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${esc(`${when(f.at)}, ${size(f.size)}`)}</small></span>
      <button type="button" class="sh-add" aria-label="${esc(here ? `${f.name} is on the shelf` : `Add ${f.name} to the shelf`)}"${here ? ' disabled' : ''}><span class="sh-long">${here ? 'On the shelf' : 'Add to shelf'}</span><span class="sh-short" aria-hidden="true">${here ? '✓' : '+'}</span></button></li>`;
  }).join('') || '<li class="mp-wait">Nothing in Downloads.</li>';
  for (const n of list.querySelectorAll('[data-d]')) picture(latest[n.dataset.d]).then((p) => { if (p) n.querySelector('.sh-k').innerHTML = `<img src="${p.url}" alt="">`; });
}

async function look() {
  try { items = await invoke('shelf_get'); } catch (e) { console.error('shelf', e); toast('Aster couldn’t read the shelf'); }
  draw();
  drawLatest();
}
async function lookLatest() {
  try { latest = await invoke('shelf_downloads'); drawLatest(); } catch (e) {
    console.error('downloads', e);
    list.innerHTML = `<li>${statusLine('offline', 'Aster couldn’t read your Downloads folder.')}</li>`;
  }
}
/** pages.js: the page has been opened. */
export function shown() {
  if (style === 'retro') readCards();
  look();
  lookLatest();
}

// ---------- Taking out, opening, dragging ----------
const say = (e) => toast(typeof e === 'string' ? e : 'That didn’t work');
const wait = (ms) => new Promise((r) => { setTimeout(r, calm() ? 0 : ms); });
async function eject(n) {
  if (n.classList.contains('up')) return;
  const f = items[n.dataset.i], at = Number(n.dataset.i);
  n.classList.add('up', 'going');
  play('eject');
  await wait(260);
  try { await invoke('shelf_remove', { path: f.path }); } catch (e) { say(e); }
  await look();
  (grid.querySelectorAll('button.sh-x')[Math.min(at, items.length - 1)] ?? list.querySelector('button'))?.focus({ preventScroll: true });
}
grid.addEventListener('click', (e) => {
  const n = e.target.closest('[data-i]');
  if (!n) return;
  if (e.target.closest('.sh-x')) { eject(n); return; }
  if (!e.target.closest('.sh-card') || dragged) return;
  const f = items[n.dataset.i];
  if (f.missing) toast('That file has moved or been deleted');
  else invoke('shelf_open', { path: f.path }).catch(say);
});

// Moved with the button held, a card leaves with the pointer: Windows has the mouse from there.
// `dragged`: the press became a drag, so it doesn't open the file. `out`: a card is out with Windows.
let held = null, dragged = false, out = false;
grid.addEventListener('pointerdown', (e) => {
  const n = e.target.closest('.sh-card')?.closest('[data-i]');
  dragged = false;
  held = n && e.button === 0 && !items[n.dataset.i].missing ? { n, x: e.clientX, y: e.clientY } : null;
});
document.addEventListener('pointermove', async (e) => {
  if (!held) return;
  if (!(e.buttons & 1)) { held = null; return; }
  if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < 5) return;
  const { n } = held;
  held = null;
  dragged = out = true;
  n.classList.add('up');
  play('eject');
  try { await invoke('shelf_drag', { path: items[n.dataset.i].path }); } catch (err) { say(err); }
  out = false;
  if (!n.isConnected) return;
  n.classList.remove('up');
  play('plug');
}, { passive: true });
document.addEventListener('pointerup', () => { held = null; });
grid.addEventListener('dragstart', (e) => e.preventDefault());

// ---------- Dropping ----------
const setOver = (n) => { if (n !== over) { over = n; draw(); } };
const here = (e) => page === 'shelf' && !out && e.dataTransfer?.types.includes('Files');
for (const t of ['dragenter', 'dragover']) document.addEventListener(t, (e) => { if (here(e)) setOver([...e.dataTransfer.items].filter((i) => i.kind === 'file').length || 1); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) setOver(0); });
document.addEventListener('dragend', () => setOver(0));
document.addEventListener('drop', (e) => {
  if (!here(e)) return;
  // The page can't see where the files are. WebView2 can, and tells shelf.rs, which answers with 'shelf'.
  // The message has to be plain text: Tauri's own listener comes first and fails on anything else,
  // and shelf.rs is then never told.
  const { webview } = window.chrome ?? {};
  if (webview?.postMessageWithAdditionalObjects) webview.postMessageWithAdditionalObjects('aster-shelf', e.dataTransfer.files);
  else toast('Windows’ WebView2 is too old for dropped files. Windows Update brings a newer one.');
  setOver(0);
});
listen('shelf', (e) => {
  const { added, left, nowhere } = e.payload;
  if (added) play('plug');
  if (left) toast(`The shelf holds ${ROOM}. ${left} file${left === 1 ? '' : 's'} didn’t fit.`);
  else if (nowhere) toast('That isn’t saved on this PC yet. Save it first, then drop it here.');
  look();
});

// ---------- Buttons ----------
clear.addEventListener('click', () => {
  play('eject');
  invoke('shelf_remove', { path: null }).then(look, say);
});
box.querySelector('.sh-folder').addEventListener('click', () => invoke('shelf_downloads_open').catch(say));
list.addEventListener('click', (e) => {
  const f = e.target.closest('.sh-add') && latest[e.target.closest('[data-d]').dataset.d];
  if (f) invoke('shelf_add', { path: f.path }).then(() => { play('plug'); return look(); }, say);
});
// Files come and go while Aster isn't looked at.
document.addEventListener('visibilitychange', () => { if (!document.hidden && page === 'shelf') shown(); });
window.addEventListener('aster:style', () => { if (style === 'retro' && page === 'shelf') readCards(); });
