// The phone's Launcher page: the games Aster found on the PC. A tap asks first, then starts the game
// on the PC (the phone only ever sends the game's short id: paths stay on the PC).
import { command } from './link.js';
import { dataPage, empty } from './data-page.js';
import { icon } from './icons.js';
import { closeSheet, openSheet } from './pages.js';
import { note } from './notices.js';
import { esc } from '../util.js';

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
