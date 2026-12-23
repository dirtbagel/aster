import { started } from './saved.js'; // first: it checks what is saved before anything reads it
import './upgrade.js'; // then: settings from an older Aster, brought up to date
import './style.js'; // the style's sheet, asked for as early as possible
import '@fontsource/bricolage-grotesque/600.css';
import '@fontsource/bricolage-grotesque/700.css';
import '@fontsource/bricolage-grotesque/800.css';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/geist-mono/400.css';
import './styles/player.css';
import './styles/views.css';
import './styles/shell.css';
import './styles/pages.css';
import './styles/surfaces.css';
import './styles/polish.css';
import './styles/settings.css';
import './styles/motion.css';
import './sky.css';
import './look.css';
import './about.css';
import './theme-editor.css';
import './layouts.css';
import './effects.css';
import './night.css';
import './sleep.css';
import './native.js';
import { marquee } from './marquee.js';

import { invoke } from '@tauri-apps/api/core';
import { safeListen } from './listen.js';
import { DEFAULT_PALETTE } from './color.js';
// These load first and in this order: some register their Settings rows (extras.js) as they load.
import './extras.js';
import { ambienceWantsWeather, gameCalm } from './ambience.js';
import { initGaming, linkChanged } from './gaming.js';
import { dashOpen, initDashboard } from './dashboard.js';
import { esc, redrawSettings, toast, trapTab } from './util.js';
import { showSys, sysHistoryWhen, sysPoint, sysShownWhen, sysUpdate } from './pcstats.js';
import { weatherCheck, weatherShownWhen } from './weather.js';
import { initMine, mineWantsSys, mineWantsWeather } from './mypage.js';
import { initLauncher, setGame } from './launcher.js';
import { initSearch } from './search.js';
import { initFocus, focusStart, focusToggle } from './focus.js';
import './themes.js';
import { playWelcome } from './sounds.js';
import './listening.js';
import { initDaily, dailyWantsWeather } from './daily.js';
import { initSkyAlerts } from './sky-alerts.js';
import { initOverhead } from './overhead-card.js';
import { initUpdates } from './updates.js';
import './sky-settings.js';
import './layouts.js';
import './cover-motion.js';
import './retro-keys.js';
import './retro-motion.js';

// The app's own modules. pages.js must be imported first: each of them imports the one
// before it (pages → window → visualizer → songinfo → spotify → player), so they run in
// that order, player first. Their other imports between each other only hand over functions
// and state, for use later: a module that needs one of the others while it loads can stop
// Aster from starting, which scripts/check-start.mjs looks for in every build.
import './pages.js';
import { dull, page, seen, spotify, locked, appName, setSpotifyState, setSeenState, setBootedState } from './state.js';
import { el, calm } from './dom.js';
import { send, render, tick, showArt, applyPalette, basePalette, choosePalette, volumeIs } from './player.js';
import { openSetup } from './spotify.js';
import { startShortcuts } from './shortcuts.js';
import { initControl } from './control.js';
import { initLink, onLink } from './link.js';
import { initLinkUi } from './link-ui.js';
import { showSetting } from './settings.js';
import { mediaKeys, setMediaKeys } from './media-keys.js';
import { toggleKeys } from './keys.js';
import { setFlipped } from './songinfo.js';
import { vizUpdate, vizFrame } from './visualizer.js';
import { isCore } from './style.js';
import { applyDull, applyDrag, setLocked, setAutostartState } from './window.js';
import { runAndTell } from './commands.js';
import { setPage, railBtns } from './pages.js';
// ---------- Start ----------

// Readings are only fetched while their page is open (the weather also while the
// living background shows rain and snow; it is fetched at most every 15 minutes).
sysShownWhen(() => (page === 'pc' || (page === 'mine' && mineWantsSys())) && seen);
sysHistoryWhen(() => seen);
weatherShownWhen(() => dashOpen() || page === 'weather' || (page === 'mine' && mineWantsWeather()) || dailyWantsWeather() || ambienceWantsWeather());
// Sky alerts, the Overhead card and the morning card (they check on their own, only while Aster is seen).
for (const init of [initDaily, initSkyAlerts, initOverhead]) init({ seen: () => seen, go: (p) => setPage(p) });
initMine({ go: (p) => setPage(p), shown: () => page === 'mine', wants: () => { sysUpdate(); weatherCheck(); } });
initLauncher(el.launcher);
initFocus({ mount: el.topRight });
// Ctrl+K or / : search pages, games, settings and actions
const setting = (cat, group) => () => { setPage('settings'); showSetting(cat, group); };
initSearch({
  go: (p) => setPage(p),
  pages: railBtns.map((b) => [b.dataset.page, b.querySelector('span').textContent]),
  settings: [
    ['Keep on top', 'pin window always above', setting('general', 'Window')],
    ['Full screen', 'fullscreen f11 maximise', setting('general', 'Window')],
    ['Lock position and size', 'window move resize', setting('general', 'Window')],
    ['Open at login', 'startup autostart boot', setting('general', 'Window')],
    ['Media keys', 'keyboard play pause next previous', setting('general', 'Playback')],
    ['Scroll for volume', 'wheel mouse volume', setting('general', 'Playback')],
    ['Soft sounds', 'ui sound clicks chime volume', setting('general', 'Sounds')],
    ['Style', 'retromorphism retro aster core look skin design', setting('appearance', 'Look')],
    ['Theme', 'dark light look', setting('appearance', 'Look')],
    ['Wear', 'retromorphism retro clean loved used vintage scratches old age', setting('appearance', 'Look')],
    ['Dull mode', 'quiet plain grey look colours', setting('appearance', 'Look')],
    ['Background colours', 'theme album game cover space photo nasa preset', setting('appearance', 'Background colour')],
    ['Breathing light', 'glow animation pulse', setting('appearance', 'Glow')],
    ['Dim at night', 'night dark hours brightness', setting('appearance', 'Night')],
    ['Clock', 'desk clock idle screen face flip analogue orbit words 12 24 hour seconds date', setting('appearance', 'Clock')],
    ['Song mood', 'mood energy lively calm tempo stars dust aura speed', setting('appearance', 'Music')],
    ['Living background', 'effects rain snow wind storm frost real-time sky', setting('appearance', 'Background and weather')],
    ['Stars and sky', 'effects constellations moon meteor aurora eclipse', setting('appearance', 'Stars and sky')],
    ['Cover motion', 'effects album cover drift zoom', setting('appearance', 'Music')],
    ['Stars when paused', 'stars slow stop still pause', setting('appearance', 'Stars and sky')],
    ['Debug', 'test weather moon phase rain snow storm fog try sky', setting('debug')],
    ['Sidebar', 'pages order hide reorder menu', setting('sidebar')],
    ['Visualizer', 'bars wave intensity gradient spectrum needles trace meter', setting('visualizer')],
    ['Weather place', 'city location', setting('weather')],
    ['Morning card and sky alerts', 'daily planes overhead space station meteor aurora', setting('today', 'Today')],
    ['Sleep timer', 'sleep pause stop fade minutes night end of song', setting('today', 'Sleep timer')],
    ['Wake-up', 'wake alarm morning play music time days', setting('today', 'Wake-up')],
    ['Listening history', 'heat map recap clear songs', setting('today', 'Listening')],
    ['Play time', 'hours played games clear', setting('gaming', 'Play time')],
    ['Focus timer', 'pomodoro glow chime length', setting('focus')],
    ['Gaming', 'moods ticker overlay game', setting('gaming')],
    ['Dashboard', 'dashboard mini player small window panels layout compact wide two rows', setting('general', 'Dashboard')],
    ['PC sensors add-on', 'pawnio temperature cpu gpu power fan sensors hot celsius fahrenheit', setting('pc', 'Sensors')],
    ['Ping address', 'ping network latency jitter', setting('pc', 'Network')],
    ['Spotify account', 'connect disconnect sign in', setting('spotify')],
    ['Keyboard shortcuts', 'keys hotkeys', setting('keyboard')],
    ['Global shortcuts', 'hotkeys keys any app play pause next volume', setting('keyboard', 'Global shortcuts')],
    ['Stream Deck and controllers', 'elgato stream deck pair controller', setting('keyboard', 'Stream Deck and other controllers')],
    ['Phone link', 'phone mobile network access wifi pair qr code aster link remote', setting('network', 'Phone link')],
    ['Connected devices', 'phone paired forget disconnect devices alert log', setting('network', 'Connected devices')],
    ['Plugins', 'plugin import add remove cards extensions', setting('plugins')],
    ['Import plugin', 'plugin folder zip add', setting('plugins')],
    ['About', 'version credits privacy', setting('about')],
    ['Check for updates', 'update new version release', setting('about', 'Updates')],
  ],
  actions: [
    ['Play or pause', 'music toggle', () => runAndTell('play-pause')],
    ['Next song', 'skip track', () => runAndTell('next')],
    ['Previous song', 'back track', () => runAndTell('previous')],
    ['Song info', 'bpm key credits flip', () => { setPage('music'); setFlipped(true); }],
    ['Dull mode on or off', 'quiet grey', () => runAndTell('dull').then(() => toast(dull ? 'Dull mode on' : 'Dull mode off'))],
    ['Start focus timer', 'focus timer pomodoro', () => focusStart()],
    ['Pause or resume focus timer', 'focus pause resume', () => focusToggle()],
    ['Keep on top', 'pin window always', () => runAndTell('keep-on-top')],
    ['Full screen on or off', 'fullscreen f11', () => el.full.click()],
    ['Show keyboard shortcuts', 'keys help', () => toggleKeys(true)],
  ],
});
if (mediaKeys) setMediaKeys(true);
startShortcuts();
initControl().catch(console.error);
// The phone link (Settings › Network access) and its status light and alert.
onLink((l) => linkChanged(l.on));
initLink().then(initLinkUi).catch(console.error);
await initGaming({ repaint: () => applyPalette(basePalette), applyDull, settings: redrawSettings });
await initDashboard({ settings: redrawSettings });

applyPalette(DEFAULT_PALETTE);
choosePalette();
setSpotifyState(await invoke('spotify_status').catch(() => spotify));
await safeListen('media', (e) => render(e.payload));
await safeListen('art', (e) => showArt(e.payload));
await safeListen('volume', (e) => volumeIs(e.payload));
invoke('volume_set', {}).catch(console.error);
await safeListen('viz', (e) => vizFrame(e.payload));
// Out of sight (covered, locked, displays off): the visualizer and readings stop, and the
// 'unseen' class pauses the CSS effects (stars, snow, rain) until it's back.
await safeListen('seen', (e) => { setSeenState(e.payload); el.app.classList.toggle('unseen', !e.payload); vizUpdate(); sysUpdate(); if (e.payload) tick(); });
await safeListen('sys', (e) => showSys(e.payload));
await safeListen('sys_point', (e) => sysPoint(e.payload));
await safeListen('game', (e) => { setGame(e.payload); vizUpdate(); sysUpdate(); });
setAutostartState(await invoke('autostart_get').catch(() => false));
applyDrag();
if (locked) setLocked(true);
setBootedState(true);
initUpdates();
// Notes from before 2.1 become text files in Documents (notes-saved.js).
if (localStorage.getItem('notes') !== null) import('./notes-saved.js').then((m) => m.saveNotes()).catch(console.error);
// The welcome sound, a moment after start-up so a game already running has been noticed.
setTimeout(playWelcome, 600);

// ---------- First run: a short welcome, once ----------
if (!localStorage.getItem('welcomed')) {
  const w = document.createElement('div');
  w.className = 'keys-ov welcome';
  w.setAttribute('role', 'dialog');
  w.setAttribute('aria-modal', 'true');
  w.setAttribute('aria-label', 'Welcome to Aster');
  const tip = (icon, t, d) => `<div class="wel-tip"><span class="wel-i"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></span><span><b>${t}</b>${d}</span></div>`;
  w.innerHTML = `<div class="keys-card wel-card">
    <div class="wel-mark"></div>
    <h2 class="wel-h">Welcome to ${esc(appName)}</h2>
    <p class="wel-p">A calm companion for the music you play, your PC and your day.</p>
    ${tip('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>', 'Just play something.', 'Spotify, a browser or any music app. Aster follows along and takes on the colours of the cover.')}
    ${tip('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', 'Pages on the left.', 'Press 1 to 9 to jump between them. My page puts your favourites together.')}
    ${tip('<circle cx="12" cy="12" r="4"/><path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21"/>', 'Make it quieter.', 'Press D for Dull mode, or ? for every shortcut.')}
    <div class="wel-actions">${spotify.connected ? '' : '<button type="button" class="ghost-btn wel-sp">Connect Spotify</button>'}<button type="button" class="pill-btn wel-go">Get started</button></div>
  </div>`;
  const done = () => { localStorage.setItem('welcomed', '1'); w.remove(); };
  w.querySelector('.wel-go').onclick = done;
  w.querySelector('.wel-sp')?.addEventListener('click', () => { done(); openSetup(); });
  w.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(); } });
  trapTab(w);
  el.app.append(w);
  w.querySelector('.wel-go').focus({ preventScroll: true });
}
setPage(page);
document.addEventListener('visibilitychange', vizUpdate);

// The background drift: each blob eases out to its far point and back (38, 44 and 52 s round
// trips), moving in one small step every 2 s. Set here rather than as a CSS animation so the
// blobs paint flat with the page instead of being layers re-blended under every frame.
const DRIFT = [
  { el: document.querySelector('.b1'), half: 38, to: [8, 6, 1.06] },
  { el: document.querySelector('.b2'), half: 44, to: [-6, -8, 0.95] },
  { el: document.querySelector('.b3'), half: 52, to: [10, -12, 1.1] },
];
const DRIFT_STEP_S = 2;
let driftT = 0;
function driftStep() {
  if (document.hidden || !seen || calm.matches || dull || gameCalm() || !isCore()) return;
  driftT += DRIFT_STEP_S;
  for (const d of DRIFT) {
    const steps = d.half / DRIFT_STEP_S, k = Math.floor(driftT / DRIFT_STEP_S) % (2 * steps);
    const p = (k <= steps ? k : 2 * steps - k) / steps; // out, then back
    const [x, y, sc] = d.to;
    d.el.style.transform = p ? `translate(${(x * p).toFixed(3)}%, ${(y * p).toFixed(3)}%) scale(${(1 + (sc - 1) * p).toFixed(4)})` : '';
  }
}
setInterval(driftStep, DRIFT_STEP_S * 1000);

// ---------- Memory ----------
// Once the pointer has been away from the window for a little while, ask WebView2
// to keep its memory low (it only drops caches it can rebuild, so this is safe even
// while the window has focus); back to normal as soon as the pointer comes back.
{
  let over = false, low = false, timer = 0;
  const apply = () => {
    clearTimeout(timer);
    const want = !over;
    if (!want) { if (low) { low = false; invoke('memory_low', { on: false }).catch(() => {}); } return; }
    if (!low) timer = setTimeout(() => { low = true; invoke('memory_low', { on: true }).catch(() => {}); }, 10_000);
  };
  document.documentElement.addEventListener('pointerenter', () => { over = true; apply(); });
  document.documentElement.addEventListener('pointerleave', () => { over = false; apply(); });
  apply();
}
send({ type: 'refresh' });

// Long song titles and artist names scroll when they don't fit
marquee(document.getElementById('title'));
marquee(document.getElementById('artist'));

if (started()) toast('That settings code stopped Aster from starting, so your old settings are back.');
