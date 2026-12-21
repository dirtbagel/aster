// Aster on your phone (1.7): a mini Aster in the phone's browser, served by Aster Link from the
// PC over home Wi-Fi. The PC is in charge: it sends the song, the cover, the visualizer's
// levels, its look and what its pages show, and the phone only draws them and passes on the
// buttons you press (src-tauri/link/src/proto.rs has every message). Every setting stays on the
// PC. The phone keeps only its pairing key, and reaches nothing but the PC that served it.
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '../sky.css';
import '../look.css';
import './phone.css';
import './pages.css';
import { connect, hasKey, pair } from './link.js';
import { addPage, buildNav, go, refresh } from './pages.js';
import { musicPage } from './music.js';
import { minePage } from './mine.js';
import { pcPage, weatherPage } from './info.js';
import { launcherPage, notesPage } from './games-notes.js';
import { newsPage, worldPage } from './news-world.js';
import { closeMode } from './modes.js';
import { on, ph } from './state.js';
import './look.js';
import './notices.js';

const app = document.getElementById('app');
const shell = app.querySelector('.p-shell');
const gate = app.querySelector('.p-gate');
const state = gate.querySelector('.p-gate-state');
const form = gate.querySelector('.p-pair');
const code = form.querySelector('#p-code');
const retryBtn = gate.querySelector('.p-retry');

// Upright, the bar holds Music, My page, Weather and PC stats; the rest are under More.
for (const p of [musicPage, minePage, weatherPage, pcPage, launcherPage, notesPage, newsPage, worldPage]) addPage(p);
buildNav();
go('music');

// ---------- Signing in ----------
function showGate(text, { pairing = false, retry = false } = {}) {
  closeMode();
  shell.hidden = true;
  gate.hidden = false;
  state.textContent = text;
  form.hidden = !pairing;
  retryBtn.hidden = !retry;
  if (pairing) setTimeout(() => code.focus({ preventScroll: true }), 50);
}

let lostTimer = 0;
on('link', (s) => {
  clearTimeout(lostTimer);
  switch (s.state) {
    case 'in':
      gate.hidden = true;
      shell.hidden = false;
      code.value = '';
      refresh();
      break;
    case 'pair':
      showGate(s.reason || 'Pair this phone with Aster on your PC.', { pairing: true });
      break;
    case 'off':
      showGate(`${s.reason} Turn it on again in Aster’s Settings › Network access, then try again.`, { retry: true });
      break;
    case 'lost':
      // A short drop (Wi-Fi roaming, the PC busy) shouldn't flash the sign-in screen.
      lostTimer = setTimeout(() => showGate('Aster isn’t answering. Is the PC on, with the phone link on?', { retry: true }), 4000);
      break;
    case 'connecting':
      if (!ph.signedIn && !gate.hidden) { state.textContent = 'Connecting to Aster…'; retryBtn.hidden = true; }
      break;
    default: break;
  }
});

form.addEventListener('submit', (e) => { e.preventDefault(); state.textContent = 'Pairing…'; pair(code.value); });
code.addEventListener('input', () => {
  // Typed as six numbers, shown as two groups of three like the PC shows it.
  const d = code.value.replace(/\D/g, '').slice(0, 6);
  const v = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
  if (v !== code.value) code.value = v;
});
retryBtn.addEventListener('click', () => connect(true));

if (!hasKey()) state.textContent = 'Connecting to Aster…';
connect(true);
