// Wake-up (Settings › Clock and timers › Wake-up): at a set time on chosen days, if nothing is
// playing, Aster presses play on the music app Windows last reported and fades the volume
// up from low over about a minute. Off by default. It checks once a minute while it is on;
// a time missed while the PC slept still counts if Aster wakes within five minutes of it.
import { playPause, setVolume, vol } from './player.js';
import { snap } from './state.js';
import { canFade, fadeVolume } from './fade.js';
import { notice } from './notice.js';
import { isGaming } from './launcher.js';
import { mk } from './util.js';

const KEY = 'wake';
const LATE_MS = 5 * 60_000;
const FADE_MS = 60_000;
const WAIT_MS = 6000; // how long to wait for the app's own volume to show up after pressing play
// Monday first, as people read a week; the numbers are JavaScript's getDay().
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const DAY_NAMES = { 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday', 6: 'Saturday' };

function load() {
  const def = { on: false, time: '07:00', days: [1, 2, 3, 4, 5] };
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    return {
      on: o.on === true,
      time: typeof o.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.time) ? o.time : def.time,
      days: Array.isArray(o.days) ? o.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : def.days,
    };
  } catch { return def; }
}
let wake = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(wake)); } catch { /* storage full: keep in memory */ } };

let tick = 0;
// The day and time we last woke for, so one wake-up time wakes once, even if Aster restarts soon
// after, and another time set for later the same day still works. (Before 1.9.1, only the day.)
let firedFor = localStorage.getItem('wakeFired') ?? '';
const setFired = (d) => { firedFor = d; localStorage.setItem('wakeFired', d); };
let stopFade = null;

// Today's wake time, as a Date.
function todayAt(now) {
  const [h, m] = wake.time.split(':').map(Number);
  const t = new Date(now);
  t.setHours(h, m, 0, 0);
  return t;
}

const markOf = (at) => `${at.toDateString()} ${wake.time}`;

function check() {
  const now = new Date();
  const at = todayAt(now);
  const late = now - at;
  if (!wake.days.includes(at.getDay()) || late < 0 || late > LATE_MS) return;
  const mark = markOf(at);
  if (firedFor === mark || firedFor === at.toDateString()) return;
  setFired(mark);
  wakeUp();
}

function fadeUp(low, to) {
  stopFade?.();
  stopFade = fadeVolume(low, to, FADE_MS, () => { stopFade = null; });
}

function wakeUp() {
  if (snap?.playing || isGaming()) return;
  if (!snap?.active || !snap.canPlayPause) {
    notice({ id: 'wake', kind: 'sun', label: 'Wake-up', title: 'No music app to wake you with', lines: ['Open your music app and play something once, so Windows knows which one to use.'], ms: 15_000 });
    return;
  }
  // Start quiet. When the app's own volume is known before play, lower it first; otherwise
  // catch it as soon as Windows reports it after the music starts.
  if (canFade()) {
    const to = Math.round(vol.level * 100);
    const low = Math.min(5, to);
    setVolume(low);
    playPause();
    if (to > low) fadeUp(low, to);
    return;
  }
  playPause();
  let gaveUp = 0;
  const onVol = () => {
    if (!canFade()) return;
    window.removeEventListener('aster:volume', onVol);
    clearTimeout(gaveUp);
    const to = Math.round(vol.level * 100);
    const low = Math.min(5, to);
    if (to > low) fadeUp(low, to);
  };
  window.addEventListener('aster:volume', onVol);
  gaveUp = setTimeout(() => window.removeEventListener('aster:volume', onVol), WAIT_MS);
}

// The minute check runs only while wake-up is on.
function arm(changing = false) {
  clearInterval(tick);
  tick = 0;
  if (!wake.on || !wake.days.length) return;
  // Setting a time that has just passed shouldn't start the music straight away. (When Aster
  // itself starts a few minutes after the time, it still wakes you: that's opening at login.)
  // Only that time is passed over: the time box saves half-typed times too (07:00 on the way to
  // 07:30), and the one you end up with still has to wake you.
  const now = new Date();
  const at = todayAt(now);
  if (changing && now - at >= 0 && now - at <= LATE_MS) setFired(markOf(at));
  tick = setInterval(check, 60_000);
}

function setWake(change) {
  wake = { ...wake, ...change };
  save();
  arm(true);
}

/** When it wakes you, for the Settings menu. */
export const wakeSet = () => (wake.on ? new Date(`2000-01-01T${wake.time}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Off');

/** The Wake-up rows for Settings. `sw` is Settings' own switch maker. */
export function wakeSettingsRows({ sw }) {
  const on = sw('Wake up to music', () => wake.on, (v) => setWake({ on: v }));
  on.dataset.desc = 'At the time below, if nothing is playing, Aster presses play and fades the volume up over about a minute.';

  const timeRow = mk('div', 'choice-row wake-time');
  timeRow.append(mk('span', '', 'Time'));
  const input = mk('input', 'wake-input');
  input.type = 'time';
  input.value = wake.time;
  input.setAttribute('aria-label', 'Wake-up time');
  input.onchange = () => { if (/^\d\d:\d\d$/.test(input.value)) setWake({ time: input.value }); else input.value = wake.time; };
  timeRow.append(input);

  const dayRow = mk('div', 'choice-row wake-days');
  dayRow.append(mk('span', '', 'Days'));
  const seg = mk('span', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Wake-up days');
  for (const [d, label] of DAYS) {
    const b = mk('button', '', label);
    b.type = 'button';
    b.setAttribute('aria-label', DAY_NAMES[d]);
    const mark = () => { const is = wake.days.includes(d); b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is)); };
    b.onclick = () => {
      setWake({ days: wake.days.includes(d) ? wake.days.filter((x) => x !== d) : [...wake.days, d].sort() });
      mark();
    };
    mark();
    seg.append(b);
  }
  dayRow.append(seg);
  return [on, timeRow, dayRow];
}

arm();
