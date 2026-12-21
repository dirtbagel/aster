// The sleep timer: pause the music after 15 to 90 minutes, or at the end of this song.
// In the last 30 seconds the music app's volume fades down; once paused it goes back to
// where it was, so the next play isn't silent. It lives only until Aster closes (not saved).
// While it runs, the moon button by the volume is lit and its title says the time left,
// updated once a minute: nothing on screen redraws every second.
import { currentPosition, playPause, setVolume, vol } from './player.js';
import { snap } from './state.js';
import { el } from './dom.js';
import { canFade, fadeVolume } from './fade.js';
import { toast } from './util.js';
import { play as chime } from './sounds.js';

export const SLEEP_MINUTES = [15, 30, 60, 90];
const FADE_MS = 30_000;

// { kind: 'min', minutes, endsAt } or { kind: 'end', key, lastPos, lastAt, wasPlaying }, or null when off.
let timer = null;
let fadeAt = 0;
let endAt = 0;
let tick = 0;
let stopFade = null;
let fadeFrom = null; // the level to put back after pausing, while a fade has run

const minutesLeft = () => (timer?.kind === 'min' ? Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 60_000)) : null);
const plural = (n) => `${n} minute${n === 1 ? '' : 's'}`;

/** What the sleep timer is doing, for controllers and plugins: null when off. */
export const sleepStatus = () => (timer ? { minutesLeft: minutesLeft(), endOfSong: timer.kind === 'end' } : null);
/** The current setting, as Settings' choice keys: 'off', '15'… or 'end'. */
const sleepKey = () => (!timer ? 'off' : timer.kind === 'end' ? 'end' : String(timer.minutes));

function changed() {
  const on = Boolean(timer);
  const btn = el.sleep;
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  const words = !on ? 'Sleep timer' : timer.kind === 'end' ? 'Sleep timer: pauses at the end of this song'
    : minutesLeft() <= 1 ? 'Sleep timer: pausing in under a minute' : `Sleep timer: ${plural(minutesLeft())} left`;
  btn.title = words;
  btn.setAttribute('aria-label', words);
  for (const b of document.querySelectorAll('.sleep-seg button')) {
    const is = b.dataset.k === sleepKey();
    b.classList.toggle('on', is);
    b.setAttribute('aria-checked', String(is));
  }
  window.dispatchEvent(new Event('aster:sleep')); // the command layer's status listens
}

function clearTimers() {
  clearTimeout(fadeAt); clearTimeout(endAt); clearInterval(tick);
  fadeAt = endAt = tick = 0;
  stopFade?.();
  stopFade = null;
}

// Pause now, then put the volume back once the pause has landed.
function finish() {
  const back = fadeFrom;
  clearTimers();
  window.removeEventListener('aster:media', onMedia);
  timer = null;
  fadeFrom = null;
  if (snap?.playing && snap.canPlayPause) playPause();
  if (back !== null) setTimeout(() => { if (vol.available) setVolume(back); }, 800);
  changed();
  window.dispatchEvent(new Event('aster:sleep-done')); // a phone on the link shows a notice
}

function startFade() {
  fadeAt = 0;
  if (!snap?.playing || !canFade()) return;
  fadeFrom = Math.round(vol.level * 100);
  // If someone turns it up or down during the fade, they're awake: leave their level alone.
  stopFade = fadeVolume(fadeFrom, 0, FADE_MS, (whole) => { stopFade = null; if (!whole) fadeFrom = null; });
}

/** Pause after `minutes`. Replaces any timer already running. */
export function startSleep(minutes) {
  cancelSleep(true);
  timer = { kind: 'min', minutes, endsAt: Date.now() + minutes * 60_000 };
  const ms = minutes * 60_000;
  fadeAt = setTimeout(startFade, Math.max(0, ms - FADE_MS));
  endAt = setTimeout(finish, ms);
  tick = setInterval(changed, 60_000);
  changed();
}

// Which song this is; some apps change only the title, so all of it counts.
const songKey = () => JSON.stringify([snap?.trackKey, snap?.active, snap?.title, snap?.artist]);

// End of song: the song changing (or starting over on repeat) means this one is over.
function onMedia() {
  if (timer?.kind !== 'end') return;
  if (!snap?.active) { finish(); return; }
  const pos = currentPosition();
  const dur = snap.durationMs || 0;
  // Where the song would be by now, from the last update, to spot a jump back to the start.
  const was = timer.lastPos + (timer.wasPlaying ? Date.now() - timer.lastAt : 0);
  const restarted = dur > 10_000 && was > dur - 5000 && pos < 3000;
  if (songKey() !== timer.key || restarted) { finish(); return; }
  Object.assign(timer, { lastPos: pos, lastAt: Date.now(), wasPlaying: snap.playing });
}

/** Pause when this song ends. Returns a reason when it can't start, or ''. */
export function sleepAtSongEnd() {
  if (!snap?.active || !snap.title) return 'Nothing is playing.';
  if (!snap.canPlayPause) return 'This player can\'t be paused from here.';
  cancelSleep(true);
  timer = { kind: 'end', key: songKey(), lastPos: currentPosition(), lastAt: Date.now(), wasPlaying: snap.playing };
  window.addEventListener('aster:media', onMedia);
  changed();
  return '';
}

/** Stops the timer. If the volume was fading, it goes straight back. */
export function cancelSleep(quiet = false) {
  if (!timer) return;
  const back = fadeFrom;
  clearTimers();
  window.removeEventListener('aster:media', onMedia);
  timer = null;
  fadeFrom = null;
  if (back !== null && vol.available) setVolume(back);
  if (!quiet) changed();
}

/** Runs a choice key ('off', '15'…, 'end'), saying why when it can't. */
function pick(k) {
  if (k === 'off') { cancelSleep(); return; }
  if (k === 'end') { const why = sleepAtSongEnd(); if (why) toast(why); return; }
  startSleep(Number(k));
}

// ---------- The moon button and its menu ----------

function renderMenu() {
  const item = (k, text) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', String(sleepKey() === k));
    b.textContent = text;
    b.onclick = () => { closeSleepMenu(); el.sleep.focus(); pick(k); chime('tap'); };
    return b;
  };
  const head = Object.assign(document.createElement('div'), { className: 'hint sleep-head', textContent: 'Pause the music in' });
  const items = [head, ...SLEEP_MINUTES.map((m) => item(String(m), `${m} minutes`)), item('end', 'End of this song')];
  if (timer) {
    items.push(Object.assign(document.createElement('div'), { className: 'sep' }));
    const stop = item('off', 'Cancel the timer');
    stop.classList.add('menu-quiet');
    items.push(stop);
  }
  el.sleepMenu.replaceChildren(...items);
}

function openSleepMenu() {
  renderMenu();
  el.sleepMenu.hidden = false;
  el.sleep.setAttribute('aria-expanded', 'true');
  el.sleepMenu.querySelector('button')?.focus();
}
function closeSleepMenu() {
  el.sleepMenu.hidden = true;
  el.sleep.setAttribute('aria-expanded', 'false');
}

el.sleep.onclick = () => (el.sleepMenu.hidden ? openSleepMenu() : closeSleepMenu());
document.addEventListener('pointerdown', (e) => {
  if (!el.sleepMenu.hidden && !e.target.closest('.sleep-wrap')) closeSleepMenu();
});
el.sleepMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); closeSleepMenu(); el.sleep.focus(); return; }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const list = [...el.sleepMenu.querySelectorAll('button')];
  const at = list.indexOf(document.activeElement);
  list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
});

/** The Settings row (Today and listening): the same choices side by side. */
export function sleepSettingsRow() {
  const row = document.createElement('div');
  row.className = 'choice-row';
  row.dataset.desc = 'Pauses the music and puts the volume back. The last 30 seconds fade down when Aster can control the app’s own volume.';
  row.append(Object.assign(document.createElement('span'), { textContent: 'Pause the music' }));
  const seg = document.createElement('span');
  seg.className = 'seg sleep-seg';
  seg.setAttribute('role', 'radiogroup');
  seg.setAttribute('aria-label', 'Sleep timer');
  for (const [k, t] of [['off', 'Off'], ...SLEEP_MINUTES.map((m) => [String(m), `${m} min`]), ['end', 'End of song']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t;
    b.dataset.k = k;
    b.setAttribute('role', 'radio');
    const is = sleepKey() === k;
    b.classList.toggle('on', is);
    b.setAttribute('aria-checked', String(is));
    b.onclick = () => { if (sleepKey() !== k) { pick(k); chime('tap'); } };
    seg.append(b);
  }
  row.append(seg);
  return row;
}

// Closing Aster mid-fade would leave the music app nearly silent for next time: put it back.
window.addEventListener('pagehide', () => { if (fadeFrom !== null && vol.available) setVolume(fadeFrom); });

changed();
