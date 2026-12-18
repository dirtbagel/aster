// Clipboard history, kept inside Notes (the "Clipboard" tab). The last 25
// pieces of text you copy, newest first, kept in memory only: they are gone
// when Aster closes and never written to disk. Copies that apps mark as
// private (password managers do) are skipped by the watcher (clip.rs).
// Click one to copy it again.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { registerExtra, extra } from './extras.js';
import { toast } from './util.js';

registerExtra({
  key: 'clipHistory',
  label: 'Clipboard history',
  hint: 'Notes › Clipboard keeps the last 25 things you copy until Aster closes. Copies that apps mark as private, like passwords, are skipped.',
  def: true,
});

const MAX = 25;
let items = []; // { text, at }, newest first
let box = null;

const watch = () => invoke('clip_watch', { on: !!extra('clipHistory') }).catch(console.error);
watch();
window.addEventListener('aster:extras', (e) => {
  if (e.detail?.key !== 'clipHistory') return;
  watch();
  if (!e.detail.value) items = [];
  render();
});
listen('clip', ({ payload }) => {
  if (typeof payload !== 'string') return;
  items = [{ text: payload, at: Date.now() }, ...items.filter((i) => i.text !== payload)].slice(0, MAX);
  render();
}).catch(console.error);

function ago(ms) {
  const m = Math.floor((Date.now() - ms) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

const X = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function render() {
  if (!box?.isConnected || box.hidden) return;
  const head = document.createElement('div');
  head.className = 'cb-head';
  const note = document.createElement('span');
  note.textContent = 'Kept until Aster closes. Click one to copy it again.';
  head.append(note);
  if (items.length) {
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'cb-clear';
    clear.textContent = 'Clear';
    clear.onclick = () => { items = []; render(); };
    head.append(clear);
  }
  if (!extra('clipHistory')) {
    box.replaceChildren(Object.assign(document.createElement('p'), { className: 'cb-empty', textContent: 'Clipboard history is off. Turn it on in Settings › General › Notes.' }));
    return;
  }
  if (!items.length) {
    box.replaceChildren(head, Object.assign(document.createElement('p'), { className: 'cb-empty', textContent: 'Copy some text and it shows up here.' }));
    return;
  }
  const rows = items.map((it) => {
    const row = document.createElement('div');
    row.className = 'cb-item';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cb-copy';
    b.title = 'Copy again';
    const t = document.createElement('span');
    t.className = 'cb-text';
    t.textContent = it.text;
    const when = document.createElement('span');
    when.className = 'cb-when';
    when.textContent = ago(it.at);
    b.append(t, when);
    b.onclick = async () => {
      try { await navigator.clipboard.writeText(it.text); toast('Copied'); } catch { toast('Could not copy'); }
    };
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'nt-x';
    x.setAttribute('aria-label', 'Remove from history');
    x.innerHTML = X;
    x.onclick = () => { items = items.filter((i) => i !== it); render(); };
    row.append(b, x);
    return row;
  });
  box.replaceChildren(head, ...rows);
}

/** Notes shows the clipboard list in el (or hides it, then nothing renders). */
export function clipShow(el) { box = el; render(); }
