// Small notices on the phone: a line when something didn't work ("Aster didn't answer in
// time"), and the PC's own notices (the sleep timer ended, a game recap is ready, the PC is
// running hot). Each shows for a few seconds at the top and can be tapped away. Nothing here
// makes a sound or vibrates; the phone stays a quiet screen.
import { icon } from './icons.js';
import { on } from './state.js';
import { esc } from '../util.js';

const box = document.querySelector('.p-notices');
const KINDS = { sleep: 'moon', recap: 'launcher', hot: 'pc' };
const MAX = 3;

function show(title, lines, kind, ms) {
  const n = document.createElement('div');
  n.className = `p-note${kind ? ` p-note-${kind}` : ''}`;
  n.setAttribute('role', 'status');
  n.innerHTML = `${icon(KINDS[kind] ?? 'info', 20)}<div class="p-note-t"><b>${esc(title)}</b>${lines.map((l) => `<span>${esc(l)}</span>`).join('')}</div>`;
  n.addEventListener('click', () => n.remove());
  box.prepend(n);
  while (box.children.length > MAX) box.lastElementChild.remove();
  setTimeout(() => n.remove(), ms);
}

/** A short line for the person, such as why a button didn't work. */
export function note(text) { show(text, [], '', 4000); }

// Notices from the PC carry only words: the kind picks the little picture.
on('notice', (m) => {
  const kind = Object.hasOwn(KINDS, m?.kind) ? m.kind : '';
  const lines = Array.isArray(m?.lines) ? m.lines.filter((l) => typeof l === 'string').slice(0, 3) : [];
  show(typeof m?.title === 'string' ? m.title.slice(0, 120) : 'Aster', lines, kind, 9000);
});
