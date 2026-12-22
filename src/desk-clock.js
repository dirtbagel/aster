// Desk clock (1.6), the main window's side: Settings › Appearance › Clock (a live preview of
// every face, the clock's choices and when the idle screen comes up) and My page's Clock card.
// The faces themselves are in clock-faces.js and the idle screen in idle.js.
import { FACES, clockPrefs, createClock, setClockPref } from './clock-faces.js';
import { idleAfter, setIdleAfter, showIdleNow, songLine, sunToday } from './idle.js';
import { isGaming } from './launcher.js';
import { play } from './sounds.js';
import { el } from './dom.js';
import { toast } from './util.js';

// ---------- Settings › Appearance › Clock ----------
/** The Clock group's rows, built with Settings' own helpers. */
export function clockSettingsRows({ choice, sw }) {
  // Each face as a small live tile, ticking with the real time in your colours. Pick one.
  const pick = document.createElement('div');
  pick.className = 'ck-pick';
  pick.setAttribute('role', 'radiogroup');
  pick.setAttribute('aria-label', 'Clock face');
  const tiles = FACES.map(([k, name]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ck-tile';
    b.dataset.k = k;
    b.setAttribute('role', 'radio');
    const screen = document.createElement('span');
    screen.className = 'ck-screen';
    b.append(screen, Object.assign(document.createElement('span'), { className: 'ck-name', textContent: name }));
    b.onclick = () => { if (clockPrefs().face === k) return; setClockPref('face', k); mark(); showSub(); play('tap'); };
    // Previews are drawn once they're in the page (they size themselves to the tile).
    requestAnimationFrame(() => createClock(screen, { size: 'tile', face: k, sun: sunToday, still: isGaming }));
    return b;
  });
  const mark = () => tiles.forEach((t) => { const onNow = t.dataset.k === clockPrefs().face; t.classList.toggle('on', onNow); t.setAttribute('aria-checked', String(onNow)); });
  mark();
  pick.append(...tiles);
  const head = document.createElement('div');
  head.className = 'choice-row ck-head';
  head.append(Object.assign(document.createElement('span'), { textContent: 'Clock face' }));
  head.dataset.desc = 'For the idle screen, the dashboard’s Desk clock and My page’s Clock card.';

  const hours = choice('Hours', [['12', '12-hour'], ['24', '24-hour']], () => clockPrefs().hours, (v) => setClockPref('hours', v));
  const date = sw('Show the date', () => clockPrefs().date, (v) => setClockPref('date', v));
  const secs = sw('Show seconds', () => clockPrefs().secs, (v) => { setClockPref('secs', v); showSub(); });
  const smooth = sw('Smooth seconds hand', () => clockPrefs().smooth, (v) => setClockPref('smooth', v));
  smooth.dataset.desc = 'The Analogue face’s seconds hand sweeps instead of ticking.';
  smooth.classList.add('x-sub');
  const song = sw('Show what’s playing', () => clockPrefs().song, (v) => setClockPref('song', v));
  song.dataset.desc = 'One quiet line under the clock.';
  const idleRow = choice('Idle screen', [['0', 'Off'], ['5', '5 min'], ['15', '15 min'], ['30', '30 min']], () => String(idleAfter), (v) => setIdleAfter(v));
  idleRow.dataset.desc = 'After this long with nothing playing on the Music page, the clock fills the window. Music, a click or a key brings the player back.';
  const bg = choice('Background', [['nasa', 'NASA'], ['plain', 'Plain'], ['album', 'Album']], () => clockPrefs().bg, (v) => setClockPref('bg', v));
  bg.dataset.desc = 'NASA’s picture of the day, your page colours, or the last album cover, softly blurred.';
  const showNow = document.createElement('div');
  showNow.className = 'choice-row set-action';
  showNow.append(Object.assign(document.createElement('span'), { textContent: 'Desk clock' }));
  showNow.dataset.desc = 'Bring it up now. Clicking the time in the top bar does too, and so can a global shortcut or a Stream Deck key.';
  const go = Object.assign(document.createElement('button'), { type: 'button', className: 'set-btn', textContent: 'Show it now' });
  go.onclick = () => showIdleNow();
  showNow.append(go);
  for (const r of [hours, idleRow, bg, showNow]) r.classList.add('ck-wrap');
  function showSub() { smooth.hidden = !clockPrefs().secs || clockPrefs().face !== 'analogue'; }
  showSub();
  return [head, pick, hours, date, secs, smooth, song, idleRow, bg, showNow];
}

// ---------- My page › Clock card ----------
/** Fills a My page card with the chosen face at card size. Clicking the card opens the desk clock. */
export function clockCard(el, tools) {
  // The card keeps its clock across redraws (a size change, editing) so it never restarts.
  let host = el.querySelector(':scope > .mp-ck');
  el.querySelector(':scope > .mp-tools')?.remove();
  if (!host) {
    el.replaceChildren();
    host = document.createElement('div');
    host.className = 'mp-ck';
    el.append(host);
    createClock(host, { size: 'card', lines: () => [songLine()], sun: sunToday, still: isGaming });
  }
  if (tools) el.insertAdjacentHTML('afterbegin', tools);
  el.setAttribute('aria-label', 'Clock. Open the desk clock');
}
export const openDeskClock = () => showIdleNow();

// ---------- The clock in the top bar ----------
// A click opens the desk clock. While a game runs it stays away, and says so.
el.clock.addEventListener('click', () => { if (!showIdleNow()) toast('The desk clock waits until your game is over.'); });
