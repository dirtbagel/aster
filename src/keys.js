// Keyboard shortcuts and the shortcuts overlay (press ?).
import { toast, trapTab } from './util.js';
import { searchOpen } from './search.js';
import { play } from './sounds.js';
import './settings.js'; // runs before this module (load order: see main.js)
import { dull, flipped } from './state.js';
import { el } from './dom.js';
import { renderSettings } from './settings.js';
import { setFlipped } from './songinfo.js';
import { fullscreen, pinned, setFullscreen } from './window.js';
import { runAndTell } from './commands.js';
import { railShown } from './sidebar.js';
import { page, setPage } from './pages.js';

// Media keys on a keyboard work too while the window has focus.
let tabbing = false;
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbing = true; }, true);
document.addEventListener('pointerdown', () => { tabbing = false; }, true);
document.addEventListener('keydown', (e) => {
  if (searchOpen()) return;
  // Inside an overlay, keys belong to it (Esc or ? closes the shortcuts list)
  if (e.target.closest('.keys-ov')) { if ((e.code === 'Escape' || e.key === '?') && keysOpen()) toggleKeys(false); return; }
  if (e.target.closest('input, textarea, select, [contenteditable], .menu, .setup, .mp-sheet')) return;
  // Space plays or pauses even after a click left a button focused (unless
  // you're moving around with Tab, when Space presses the focused button).
  if (e.code === 'Space') {
    if (e.target.closest('button') && tabbing) return;
    e.preventDefault();
    if (!e.repeat) runAndTell('play-pause');
    return;
  }
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (e.code === 'KeyI' && plain) { if (page !== 'music') setPage('music'); setFlipped(!flipped); }
  if (e.code === 'KeyD' && plain && !e.repeat) {
    runAndTell('dull').then(() => {
      toast(dull ? 'Dull mode on' : 'Dull mode off');
      if (page === 'settings') renderSettings();
    });
  }
  if (e.code === 'KeyT' && plain && !e.repeat) {
    runAndTell('keep-on-top').then(() => toast(pinned ? 'Keeping Aster on top' : 'Aster no longer stays on top'));
  }
  if (e.code === 'F11') { e.preventDefault(); if (!e.repeat) setFullscreen(!fullscreen); return; }
  if (e.key === '?' && !e.ctrlKey && !e.altKey) toggleKeys();
  if (e.code === 'Escape' && keysOpen()) { toggleKeys(false); return; }
  if (e.code === 'Escape' && flipped) { setFlipped(false); return; }
  if (e.code === 'Escape' && fullscreen) setFullscreen(false);
});

// ---------- Shortcuts overlay (press ?) ----------
// Pages follow the sidebar's order (Settings › Sidebar), so the list is built each time it opens.
const PAGE_NAMES = { music: 'Music', weather: 'Weather', pc: 'PC stats', launcher: 'Launcher', notes: 'Notes', news: 'News', world: 'World', mine: 'My page' };
const shortcuts = () => [
  ['Playback', [['Space', 'Play or pause'], ['I', 'Turn the cover over for song info']]],
  ['Pages', [...railShown().map((p, i) => [String(i + 1), PAGE_NAMES[p]]), ['9', 'Settings']]],
  ['Window', [['T', 'Keep on top'], ['F11', 'Full screen'], ['M', 'Dashboard']]],
  ['Look', [['Ctrl+K', 'Search anywhere'], ['/', 'Search'], ['D', 'Dull mode on or off'], ['?', 'Show or hide this list'], ['Esc', 'Close, or leave full screen']]],
];
let keysEl = null;
let keysReturn = null; // what had focus before the list opened, to give it back
const keysOpen = () => Boolean(keysEl && !keysEl.hidden);
export function toggleKeys(on = !keysOpen()) {
  if (!keysEl) {
    keysEl = document.createElement('div');
    keysEl.className = 'keys-ov';
    keysEl.setAttribute('role', 'dialog');
    keysEl.setAttribute('aria-modal', 'true');
    keysEl.setAttribute('aria-label', 'Keyboard shortcuts');
    keysEl.innerHTML = '<div class="keys-card"><div class="keys-h"><span>Keyboard shortcuts</span><button type="button" class="info-close keys-x" aria-label="Close">×</button></div><div class="keys-cols"></div></div>';
    keysEl.addEventListener('click', (e) => { if (e.target === keysEl || e.target.closest('.keys-x')) toggleKeys(false); });
    keysEl.hidden = true;
    trapTab(keysEl);
    el.app.append(keysEl);
  }
  if (keysEl.hidden === on) play(on ? 'open' : 'close');
  if (on && keysEl.hidden) {
    keysReturn = document.activeElement;
    keysEl.querySelector('.keys-cols').innerHTML = shortcuts().map(([g, list]) => `<section><h4>${g}</h4>${list.map(([k, t]) => `<div class="keys-row"><kbd>${k}</kbd><span>${t}</span></div>`).join('')}</section>`).join('');
  }
  keysEl.hidden = !on;
  if (on) keysEl.querySelector('.keys-x').focus();
  else if (keysReturn?.isConnected) { keysReturn.focus({ preventScroll: true }); keysReturn = null; }
}

