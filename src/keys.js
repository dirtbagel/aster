// Keyboard shortcuts and the shortcuts overlay (press ?).
import { toast } from './util.js';
import { searchOpen } from './search.js';
import { play } from './sounds.js';
import './settings.js'; // runs before this module (load order: see main.js)
import { dull, flipped } from './state.js';
import { el } from './dom.js';
import { renderSettings } from './settings.js';
import { setFlipped } from './songinfo.js';
import { setDull } from './window.js';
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
    if (!e.repeat) el.play.click();
    return;
  }
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey;
  if (e.code === 'KeyI' && plain) { if (page !== 'music') setPage('music'); setFlipped(!flipped); }
  if (e.code === 'KeyD' && plain && !e.repeat) {
    setDull(!dull);
    toast(dull ? 'Dull mode on' : 'Dull mode off');
    if (page === 'settings') renderSettings();
  }
  if (e.key === '?' && !e.ctrlKey && !e.altKey) toggleKeys();
  if (e.code === 'Escape' && keysOpen()) { toggleKeys(false); return; }
  if (e.code === 'Escape' && flipped) setFlipped(false);
});

// ---------- Shortcuts overlay (press ?) ----------
const SHORTCUTS = [
  ['Playback', [['Space', 'Play or pause'], ['I', 'Turn the cover over for song info']]],
  ['Pages', [['1', 'Music'], ['2', 'Weather'], ['3', 'PC stats'], ['4', 'Launcher'], ['5', 'Notes'], ['6', 'News'], ['7', 'World'], ['8', 'My page'], ['9', 'Settings']]],
  ['Look', [['Ctrl+K', 'Search anywhere'], ['/', 'Search'], ['D', 'Dull mode on or off'], ['M', 'Mini player'], ['?', 'Show or hide this list'], ['Esc', 'Close']]],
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
    keysEl.innerHTML = `<div class="keys-card"><div class="keys-h"><span>Keyboard shortcuts</span><button type="button" class="info-close keys-x" aria-label="Close">×</button></div>
      <div class="keys-cols">${SHORTCUTS.map(([g, list]) => `<section><h4>${g}</h4>${list.map(([k, t]) => `<div class="keys-row"><kbd>${k}</kbd><span>${t}</span></div>`).join('')}</section>`).join('')}</div></div>`;
    keysEl.addEventListener('click', (e) => { if (e.target === keysEl || e.target.closest('.keys-x')) toggleKeys(false); });
    keysEl.hidden = true;
    el.app.append(keysEl);
  }
  if (keysEl.hidden === on) play(on ? 'open' : 'close');
  if (on && keysEl.hidden) keysReturn = document.activeElement;
  keysEl.hidden = !on;
  if (on) keysEl.querySelector('.keys-x').focus();
  else if (keysReturn?.isConnected) { keysReturn.focus({ preventScroll: true }); keysReturn = null; }
}

