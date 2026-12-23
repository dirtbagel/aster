// The command layer: one place that can do what the buttons and keys do (play, skip, volume,
// pages, Dull mode…) and report what Aster is showing. Keys, search actions and media keys use
// it now; plugins (1.3 Phase 2) will use it too, so every command checks its input and says
// in plain words why it can't run. Nothing here is private: no Spotify ids, tokens or paths.
import { dull, page, snap, spotify } from './state.js';
import { currentPosition, playPause, send, setMuted, setVolume, vol } from './player.js';
import { isSpotify, currentTrack, toggleLike } from './spotify.js';
import { pinned, setDull, setPinned } from './window.js';
import { dashOpen, day, toggleDash } from './dashboard.js';
import { weatherNow } from './weather.js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { toast } from './util.js';
import { isGaming } from './launcher.js';
import { cancelSleep, sleepAtSongEnd, sleepStatus, startSleep } from './sleep.js';
import { statsBrief } from './stats-brief.js';
import { hideIdle, idleShown, showIdleNow } from './idle.js';

const TOGGLE = ['on', 'off', 'toggle'];
// The page ids plugins use; the Apps page is the launcher inside Aster, and News is World's first view.
const PAGE_IDS = { music: 'music', weather: 'weather', pc: 'pc', apps: 'launcher', shelf: 'shelf', activity: 'activity', news: 'news', world: 'world', mine: 'mine', settings: 'settings' };

const cmd = (name, description, args = {}) => Object.freeze({ name, description, args: Object.freeze(args) });
export const COMMANDS = Object.freeze([
  cmd('play-pause', 'Play if paused, pause if playing.'),
  cmd('play', 'Start playing (does nothing if already playing).'),
  cmd('pause', 'Pause (does nothing if already paused).'),
  cmd('next', 'Skip to the next song.'),
  cmd('previous', 'Go back to the previous song.'),
  cmd('volume-up', 'Raise the volume.', { step: { min: 1, max: 20, default: 5 } }),
  cmd('volume-down', 'Lower the volume.', { step: { min: 1, max: 20, default: 5 } }),
  cmd('volume-set', 'Set the volume.', { level: { min: 0, max: 100, required: true } }),
  cmd('mute', 'Mute or unmute.', { state: { values: TOGGLE, default: 'toggle' } }),
  cmd('like', 'Save the current Spotify song to Liked Songs, or remove it.', { state: { values: TOGGLE, default: 'toggle' } }),
  cmd('open-page', 'Open one of Aster\'s pages.', { page: { values: Object.keys(PAGE_IDS), required: true } }),
  cmd('dull', 'Turn Dull mode on or off.', { state: { values: TOGGLE, default: 'toggle' } }),
  cmd('dashboard', 'Open or close the dashboard.', { state: { values: TOGGLE, default: 'toggle' } }),
  cmd('keep-on-top', 'Keep Aster above other windows, or stop.', { state: { values: TOGGLE, default: 'toggle' } }),
  cmd('sleep-15', 'Pause the music in 15 minutes (the sleep timer).'),
  cmd('sleep-30', 'Pause the music in 30 minutes (the sleep timer).'),
  cmd('sleep-60', 'Pause the music in 60 minutes (the sleep timer).'),
  cmd('sleep-end-of-song', 'Pause the music when this song ends.'),
  cmd('sleep-cancel', 'Stop the sleep timer.'),
  cmd('show-hide', 'Show Aster, or hide it by minimising.', { state: { values: ['show', 'hide', 'toggle'], default: 'toggle' } }),
  cmd('desk-clock', 'Show the desk clock (the idle screen\'s clock), or close it.', { state: { values: ['show', 'hide', 'toggle'], default: 'show' } }),
  // The phone link can only be turned on by its switch in Settings › Shortcuts and devices › Phone link, never by a command.
  cmd('phone-link-off', 'Turn the phone link off (only Settings can turn it on).'),
  cmd('phone-link-reset', 'Disconnect every phone, forget their pairings and show a new code.'),
]);

const fail = (reason) => ({ ok: false, reason });
const OK = { ok: true };

// An on/off/toggle (or show/hide/toggle) argument as a wanted boolean, given what it is now.
// `values` starts with the word for yes. Returns null when invalid.
function wanted(args, now, values = TOGGLE) {
  const s = args.state ?? 'toggle';
  if (s !== 'toggle' && !values.includes(s)) return null;
  return s === 'toggle' ? !now : s === values[0];
}
const badState = (values = TOGGLE) => fail(`The state must be ${values.map((v) => `"${v}"`).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`);

// Whole number in a range, or null when it isn't a number. Out-of-range values are clamped.
function whole(v, min, max, fallback) {
  if (v === undefined) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.min(max, Math.max(min, Math.round(v)));
}

const needPlaying = () => (snap?.active ? null : fail('Nothing is playing.'));
const needVolume = () => (vol.available ? null : fail('No app is playing whose volume could be set.'));
const volumePct = () => Math.round(vol.level * 100);

const RUN = {
  'play-pause': () => {
    if (needPlaying()) return needPlaying();
    if (!snap.canPlayPause) return fail('This player can\'t be paused or played from here.');
    playPause();
    return OK;
  },
  play: () => (snap?.playing ? OK : RUN['play-pause']()),
  pause: () => (snap?.active && !snap.playing ? OK : RUN['play-pause']()),
  next: () => {
    if (needPlaying()) return needPlaying();
    if (!snap.canNext) return fail('This player can\'t skip to the next song.');
    send({ type: 'next' });
    return OK;
  },
  previous: () => {
    if (needPlaying()) return needPlaying();
    if (!snap.canPrev) return fail('This player can\'t go back to the previous song.');
    send({ type: 'previous' });
    return OK;
  },
  'volume-up': (a) => nudge(a, 1),
  'volume-down': (a) => nudge(a, -1),
  'volume-set': (a) => {
    if (needVolume()) return needVolume();
    const level = whole(a.level, 0, 100, null);
    if (level === null) return fail('The volume level must be a number from 0 to 100.');
    setVolume(level);
    return OK;
  },
  mute: (a) => {
    if (needVolume()) return needVolume();
    const on = wanted(a, vol.muted);
    if (on === null) return badState();
    if (on !== vol.muted) setMuted(on);
    return OK;
  },
  like: async (a) => {
    const on = wanted(a, Boolean(currentTrack()?.liked));
    if (on === null) return badState();
    if (!spotify.connected) return fail('Connect Spotify in Settings to like songs.');
    if (spotify.needsReconnect) return fail('Reconnect Spotify in Settings to like songs.');
    if (!isSpotify() || !snap?.title) return fail('Liking only works while Spotify is playing a song.');
    if (!currentTrack()) return fail('Spotify is catching up. Try again in a moment.');
    return (await toggleLike(on)) ? OK : fail('Spotify wouldn\'t save that just now.');
  },
  'open-page': (a) => {
    const id = PAGE_IDS[a.page];
    if (!id) return fail('That page doesn\'t exist.');
    window.dispatchEvent(new CustomEvent('aster:go', { detail: id })); // pages.js
    return OK;
  },
  dull: (a) => {
    const on = wanted(a, dull);
    if (on === null) return badState();
    if (on !== dull) setDull(on);
    return OK;
  },
  dashboard: async (a) => {
    const on = wanted(a, dashOpen());
    if (on === null) return badState();
    if (on !== dashOpen()) await toggleDash(on);
    return OK;
  },
  'keep-on-top': (a) => {
    const on = wanted(a, pinned);
    if (on === null) return badState();
    if (on !== pinned) setPinned(on);
    return OK;
  },
  'sleep-15': () => { startSleep(15); return OK; },
  'sleep-30': () => { startSleep(30); return OK; },
  'sleep-60': () => { startSleep(60); return OK; },
  'sleep-end-of-song': () => { const why = sleepAtSongEnd(); return why ? fail(why) : OK; },
  'sleep-cancel': () => { cancelSleep(); return OK; },
  'show-hide': async (a) => {
    const win = getCurrentWindow();
    // The dashboard can hide the main window outright, so hidden counts as well as minimised.
    const visible = (await win.isVisible().catch(() => true)) && !(await win.isMinimized().catch(() => false));
    const show = wanted(a, visible, ['show', 'hide']);
    if (show === null) return badState(['show', 'hide', 'toggle']);
    if (show) { await win.unminimize(); await win.show(); await win.setFocus(); } else await win.minimize();
    return OK;
  },
  // Brings Aster forward with the clock filling the window (Settings › Clock and timers › Clock and idle screen).
  // Closing it goes back to the page you were on.
  'desk-clock': async (a) => {
    const show = wanted({ state: a.state ?? 'show' }, idleShown(), ['show', 'hide']);
    if (show === null) return badState(['show', 'hide', 'toggle']);
    if (!show) { hideIdle(); return OK; }
    if (isGaming()) return fail('The desk clock waits until the game is closed.');
    const win = getCurrentWindow();
    await win.unminimize(); await win.show(); await win.setFocus();
    showIdleNow();
    return OK;
  },
  'phone-link-off': async () => {
    try { await invoke('link_off'); return OK; } catch (e) { return fail(typeof e === 'string' ? e : 'The phone link didn’t turn off just now.'); }
  },
  'phone-link-reset': async () => {
    const s = await invoke('link_state').catch(() => null);
    if (!s?.running) return fail('The phone link is off.');
    await invoke('link_reset');
    return OK;
  },
};

function nudge(a, dir) {
  if (needVolume()) return needVolume();
  const step = whole(a.step, 1, 20, 5);
  if (step === null) return fail('The step must be a number from 1 to 20.');
  setVolume(volumePct() + dir * step);
  return OK;
}

export async function runCommand(name, args = {}) {
  if (typeof name !== 'string' || !Object.hasOwn(RUN, name)) return fail('That command doesn\'t exist.');
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return fail('The command\'s settings must be an object.');
  try {
    return await RUN[name](args);
  } catch (e) {
    console.error('Command', name, e);
    return fail('That didn\'t work just now.');
  }
}

// For keys and search inside the window: runs the command and shows why it couldn't run,
// so a key press never fails silently.
export async function runAndTell(name, args) {
  const r = await runCommand(name, args);
  if (!r.ok) toast(r.reason);
  return r;
}

export function nowPlaying() {
  const has = Boolean(snap?.active);
  const liked = has && spotify.connected && isSpotify() && currentTrack() ? Boolean(currentTrack().liked) : null;
  return {
    title: has ? snap.title ?? '' : '',
    artist: has ? snap.artist ?? '' : '',
    album: has && snap.album !== snap.title ? snap.album ?? '' : '',
    app: has ? snap.activeName ?? '' : '',
    playing: Boolean(has && snap.playing),
    positionMs: has ? Math.round(currentPosition()) : 0,
    durationMs: has ? snap.durationMs ?? 0 : 0,
    canNext: Boolean(has && snap.canNext),
    canPrevious: Boolean(has && snap.canPrev),
    canSeek: Boolean(has && snap.canSeek),
    liked,
    volume: { available: vol.available, level: vol.available ? volumePct() : 0, muted: Boolean(vol.available && vol.muted) },
    page,
    dull,
    onTop: pinned,
    dashboard: dashOpen(),
    sleep: sleepStatus(),
    ...statsBrief(), // read-only: this week's listening and play time (1.5)
  };
}

// Temperatures are in the unit Aster's weather feed uses; sunrise and sunset are ISO local times.
export function weatherBrief() {
  const d = day();
  if (!d.now || !weatherNow().place) return null;
  return { place: d.place, temp: d.now.temp, condition: d.now.text, high: d.now.hi, low: d.now.lo, sunrise: d.sunrise, sunset: d.sunset };
}

// Tells you when what nowPlaying() reports may have changed, at most four times a second.
// The listeners are added with the first subscriber, so nothing runs for users with no plugins.
const EVENTS = ['aster:media', 'aster:volume', 'aster:pin', 'aster:dash', 'aster:page', 'aster:dull', 'aster:sleep'];
const listeners = new Set();
let pending = 0;
let lastFire = 0;
function schedule() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = 0;
    lastFire = Date.now();
    const s = nowPlaying();
    for (const fn of listeners) { try { fn(s); } catch (e) { console.error('Status listener', e); } }
  }, Math.max(0, 250 - (Date.now() - lastFire)));
}
export function onStatus(fn) {
  if (!listeners.size) for (const ev of EVENTS) window.addEventListener(ev, schedule);
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
    if (!listeners.size) { for (const ev of EVENTS) window.removeEventListener(ev, schedule); clearTimeout(pending); pending = 0; }
  };
}
