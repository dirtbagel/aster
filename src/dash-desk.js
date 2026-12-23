// The dashboard's Desk clock layout (1.6): the dashboard window becomes a full-size clock for a
// second screen or a bedside monitor, in the face picked in Settings › Clock and timers › Clock and idle screen, with
// the weather and the song as small lines underneath (each can be hidden in the dashboard's
// chooser). Double-click, or F11, to fill the screen. Night dimming (Settings › Look) lowers it too, and the bar fades away until the pointer comes near.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createClock, refreshClocks } from './clock-faces.js';

const win = getCurrentWindow();
const on = (k) => localStorage.getItem(k) !== '0';

/**
 * Sets up the Desk clock inside the dashboard. `root` is the dashboard, `snap()` the song,
 * `day()` the forecast the main window sends, `deg` how a temperature is written.
 */
export function initDesk({ root, snap, day, deg }) {
  const box = document.createElement('div');
  box.className = 'db-desk';
  box.hidden = true;
  box.setAttribute('data-tauri-drag-region', '');
  root.querySelector('.db-grid').after(box);
  let clock = null;
  let full = false;

  const song = () => {
    const s = snap();
    if (!on('deskSong') || !s?.active || !s.title) return '';
    return `${s.playing ? '' : 'Paused · '}${s.title}${s.artist ? ` · ${s.artist}` : ''}`;
  };
  const weather = () => {
    const d = day();
    if (!on('deskWx') || !d?.now) return '';
    return [d.place, `${deg(d.now.temp)} ${d.now.text}`, `H ${deg(d.now.hi)} L ${deg(d.now.lo)}`].filter(Boolean).join(' · ');
  };
  const sun = () => {
    const d = day();
    return d?.sunrise && d?.sunset ? { rise: new Date(d.sunrise), set: new Date(d.sunset) } : null;
  };

  // Night dimming follows the main window's hours, checked once a minute while it shows.
  let wakeUntil = 0;
  function dim() {
    if (Date.now() < wakeUntil) { root.classList.remove('dimmed'); return; }
    const h = new Date().getHours();
    const from = Number(localStorage.getItem('nightFrom') ?? 23), to = Number(localStorage.getItem('nightTo') ?? 7);
    const night = localStorage.getItem('nightDim') === '1' && from !== to && (from < to ? h >= from && h < to : h >= from || h < to);
    root.classList.toggle('dimmed', night);
  }
  let dimTimer = 0;
  // Moving the mouse over it lights it up for a minute, as in the main window.
  root.addEventListener('pointermove', () => {
    if (!root.classList.contains('dimmed')) return;
    wakeUntil = Date.now() + 60_000;
    dim();
  }, { passive: true });

  async function setFull(v) {
    const mark = (now) => { full = now; root.classList.toggle('db-full', now); };
    mark(v);
    try { await win.setFullscreen(v); } catch (e) { console.error('Desk clock full screen', e); mark(!v); }
  }
  box.addEventListener('dblclick', () => setFull(!full));

  return {
    /**
     * Shows or hides the clock (the Desk clock layout was picked, or another one). Resolves once
     * full screen has been left, so the window can then take the new layout's size.
     */
    async show(v) {
      box.hidden = !v;
      root.classList.toggle('db-desk-on', v);
      clearInterval(dimTimer);
      dimTimer = 0;
      if (v) {
        clock ??= createClock(box, { size: 'full', lines: () => [song(), weather()], sun, still: () => root.classList.contains('gaming') });
        dim();
        dimTimer = setInterval(dim, 60_000);
        refreshClocks();
      } else {
        root.classList.remove('dimmed');
        if (full) await setFull(false);
      }
    },
    /** New song or weather: redraw the lines under the clock. */
    refresh() { if (!box.hidden) refreshClocks(); },
    /** Esc leaves full screen first. Returns true when it did. */
    leaveFull() { if (!full) return false; setFull(false); return true; },
    /** What the chooser offers in this layout. */
    choices: () => [
      { id: 'deskWx', label: 'Weather', about: 'Under the clock', on: on('deskWx') },
      { id: 'deskSong', label: 'Song', about: 'Under the clock', on: on('deskSong') },
      { id: 'full', label: 'Fill the screen', about: 'Or double-click the clock', on: full },
    ],
    /** A chooser button for this layout was pressed. */
    pick(k) {
      if (k === 'full') setFull(!full);
      else localStorage.setItem(k, on(k) ? '0' : '1');
      refreshClocks();
    },
  };
}
