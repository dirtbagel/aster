// Notes left Aster in 2.1. What was written there isn't lost: the first start saves each note as a
// text file in Documents › Aster notes. Aster's own copy is cleared only once every file is written;
// if anything goes wrong it all stays, and the next start tries again. main.js loads this only
// while there are notes to save.
import { invoke } from '@tauri-apps/api/core';
import { notice } from './notice.js';

const text = (v) => (typeof v === 'string' ? v : '');

/** The saved notes as { name, text } files, leaving out ones with nothing in them. */
export function noteFiles(raw) {
  let list;
  try { list = JSON.parse(raw); } catch { list = null; }
  // Not readable as notes: kept word for word rather than thrown away.
  if (!Array.isArray(list)) return raw.trim() ? [{ name: 'Notes from Aster', text: raw }] : [];
  return list.flatMap((n) => {
    if (!n || typeof n !== 'object') return text(n).trim() ? [{ name: 'Note', text: n }] : [];
    const items = (Array.isArray(n.items) ? n.items : []).filter((i) => text(i?.text).trim());
    const body = [text(n.text).trimEnd(), items.map((i) => `[${i.done ? 'x' : ' '}] ${i.text}`).join('\n')].filter(Boolean).join('\n\n');
    return body.trim() ? [{ name: text(n.title).trim() || 'Untitled', text: body }] : [];
  });
}

export async function saveNotes() {
  const raw = localStorage.getItem('notes') ?? '';
  const files = noteFiles(raw);
  if (files.length) {
    try {
      const { folder, count } = await invoke('notes_save', { files: files.map((f) => ({ ...f, text: f.text.replace(/\r?\n/g, '\r\n') })) });
      if (count !== files.length) throw new Error(`${count} of ${files.length} written`);
      if (localStorage.getItem('notes') !== raw) return; // changed meanwhile (a settings code): next time
      notice({
        id: 'notes-saved', kind: 'sun', label: 'Notes', title: 'Your notes are now text files', ms: 60_000,
        lines: [`Aster no longer has a Notes page. ${count === 1 ? 'Your note is' : `Your ${count} notes are`} in Documents › Aster notes.`],
        onOpen: () => invoke('notes_folder').catch(console.error),
      });
      console.info('Notes saved to', folder);
    } catch (e) { console.error('Notes not saved yet', e); return; }
  }
  localStorage.removeItem('notes');
  localStorage.removeItem('noteOpen');
}
