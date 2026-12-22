// The Settings page: a list of categories with search, and the chosen one's
// settings in grouped rows beside it (in a narrow window: the list, then the
// category with a back arrow). Also the About pane and the media-keys switch.
import appIcon from '../src-tauri/icons/128x128.png';
import { invoke } from '@tauri-apps/api/core';
import { autoUpdate, checkForUpdate, found, installUpdate, installing, onUpdateChange, setAutoUpdate, updateProgress } from './updates.js';
import { extrasRows } from './extras.js';
import { moodsCard } from './gaming.js';
import { esc, toast } from './util.js';
import { pickPlace, wxPlace } from './weather.js';
import { register as registerKey, unregister as unregisterKey } from '@tauri-apps/plugin-global-shortcut';
import { focusSettingsRows } from './focus.js';
import { dashSettingsRows, pcSettingsGroups } from './pcsettings.js';
import { themeSettingsRows } from './themes.js';
import { themeEditorRows } from './theme-editor.js';
import { layoutSettingsRows } from './layouts.js';
import { clockSettingsRows } from './desk-clock.js';
import { play } from './sounds.js';
import { showDaily } from './daily.js';
import { listenClear } from './listening.js';
import { playClear } from './playtime.js';
import { notice } from './notice.js';
import { forgetNotGame, notGamesList } from './launcher.js';
import { seasonPreview, seasonPreviewAllowed, setSeasonPreview } from './seasons.js';
import { moveRailPage, railHidden, railOrder, railShown, resetRail, setRailHidden } from './sidebar.js';
import './spotify.js'; // runs before this module (load order: see main.js)
import { moodForget } from './song-mood.js';
import { APP_VERSION, appName, breathOn, dull, dullGaming, theme, locked, nightDim, nightFrom, nightTo, setBreathOnState, setDullGamingState, setNightFromState, setNightToState, setVizGradientState, setVizStyleState, snap, spotify, vizGradient, vizIntensity, vizOn, vizStyle } from './state.js';
import { calm, el } from './dom.js';
import { setWheelVolState, wheelVol } from './player.js';
import { disconnectSpotify, openSetup } from './spotify.js';
import { setVizIntensity, setVizOn, vizUpdate } from './visualizer.js';
import { applyDull, autostart, fullscreen, nightCheck, pinned, setAutostart, setDull, setFullscreen, setLocked, setNightDim, setPinned, setTheme } from './window.js';
import { runCommand } from './commands.js';
import { pluginsGroups } from './plugins-settings.js';
import { globalKeysGroup } from './shortcuts.js';
import { controlGroup } from './control.js';
import { settingsCodeGroup } from './settings-code.js';
import { sleepSettingsRow } from './sleep.js';
import { wakeSettingsRows } from './wake.js';
import { linkSettingsGroups, resetLinkAsk } from './link-settings.js';
import { onLink } from './link.js';
import { livePreviewRows } from './sky-preview.js';
import { debugGroups } from './debug-settings.js';
import './star-pause.js';

// ---------- Categories ----------
// Three blocks in the list: how Aster looks and behaves, its features, then
// accounts and info. `tile` is the colour of the small icon square.
const CATS = [
  { id: 'general', name: 'General', tile: '#8a8a96', icon: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>' },
  { id: 'appearance', name: 'Appearance', tile: '#5b8def', icon: '<path d="M12 3a9 9 0 1 0 0 18 4.5 4.5 0 0 0 0-9 4.5 4.5 0 0 1 0-9z"/>' },
  { id: 'sidebar', name: 'Sidebar', tile: '#2fb8ac', icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16"/>' },
  { id: 'visualizer', name: 'Visualizer', tile: '#e0609a', icon: '<path d="M4 14v4M8 10v8M12 6v12M16 10v8M20 13v5"/>' },
  { id: 'weather', name: 'Weather', tile: '#4f8fe0', gap: true, icon: '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/>' },
  { id: 'today', name: 'Today and listening', tile: '#e0a83a', icon: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>' },
  { id: 'focus', name: 'Focus', tile: '#7b8cff', icon: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>' },
  { id: 'gaming', name: 'Gaming', tile: '#d8409c', icon: '<path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 4a2.5 2.5 0 0 1-4.3 1.3L14.5 16h-5l-1.6 1.8a2.5 2.5 0 0 1-4.3-1.3l-.6-4A4 4 0 0 1 7 8z"/><path d="M7.5 11v3M6 12.5h3"/>' },
  { id: 'pc', name: 'PC stats', tile: '#1fb894', icon: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>' },
  { id: 'spotify', name: 'Spotify', tile: '#1db954', gap: true, icon: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5c3-1 6.5-.7 9 .8M8 12.6c2.5-.7 5.3-.4 7.4.8M8.6 15.4c2-.5 4-.3 5.6.6"/>' },
  { id: 'keyboard', name: 'Keyboard', tile: '#6b6b78', icon: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>' },
  { id: 'plugins', name: 'Plugins', tile: '#9b7bd8', icon: '<path d="M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/>' },
  { id: 'network', name: 'Network access', tile: '#3a8fb7', icon: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>' },
  { id: 'debug', name: 'Debug', tile: '#5f6b7a', icon: '<path d="M9 3h6M10 3v6l-5 8.6A2.3 2.3 0 0 0 7 21h10a2.3 2.3 0 0 0 2-3.4L14 9V3M7.5 15h9"/>' },
  { id: 'about', name: 'About', tile: '#ff9a6b', gap: true, icon: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>' },
];
const PAGE_NAMES = { music: 'Music', weather: 'Weather', pc: 'PC stats', launcher: 'Launcher', notes: 'Notes', news: 'News', world: 'World', mine: 'My page' };
const svg = (inner, size = 16) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

// Settings comes back where you left it, so you can pop out to see what a setting changed and
// straight back in. After five minutes away it starts again from the top (General, or the list
// in a narrow window), since by then the old place is more surprising than useful.
const FRESH_AFTER = 5 * 60_000;
const awayTooLong = () => Date.now() - (Number(localStorage.getItem('setLeftAt')) || 0) > FRESH_AFTER;
let cat = CATS.some((c) => c.id === localStorage.getItem('setCat')) && !awayTooLong() ? localStorage.getItem('setCat') : 'general';
let narrowView = 'list'; // in a narrow window: 'list' or 'detail'
let query = '';
let inSettings = false;
function startFresh() {
  cat = 'general';
  narrowView = 'list';
  query = '';
  localStorage.setItem('setCat', cat);
  shownView = null; // no slide-in for this first view
}
window.addEventListener('aster:page', () => {
  // Sent as the page changes, before the page's class is set; the saved page is already the new one.
  const on = localStorage.getItem('page') === 'settings';
  if (on === inSettings) return;
  inSettings = on;
  if (!on) { localStorage.setItem('setLeftAt', String(Date.now())); resetLinkAsk(); }
  else if (awayTooLong()) startFresh();
});
// Closing Aster while Settings is open counts as leaving it.
window.addEventListener('pagehide', () => { if (inSettings) localStorage.setItem('setLeftAt', String(Date.now())); });

/** Opens Settings at a category (and optionally scrolls to one of its groups). */
export function openSettingsAt(id, group) {
  // Go to the page first: coming back after a while resets Settings, and the place asked for wins.
  window.dispatchEvent(new CustomEvent('aster:go', { detail: 'settings' }));
  if (CATS.some((c) => c.id === id)) { cat = id; localStorage.setItem('setCat', id); }
  narrowView = 'detail';
  query = '';
  renderSettings();
  if (group) showSetting(id, group);
}

// ---------- Settings page ----------
// Background changes (a controller connecting, a plugin loading) redraw Settings only while it's
// open; opening Settings draws it fresh anyway.
const redrawIfShown = () => { if (el.app.classList.contains('page-settings')) renderSettings(); };
let renderScope = null;
export function renderSettings() {
  // Opening Aster straight onto Settings sends no page change; note that it is showing.
  if (el.app.classList.contains('page-settings')) inSettings = true;
  // Rows that watch the window or the update state stop when Settings is drawn again (the old rows are gone).
  renderScope?.abort();
  renderScope = new AbortController();
  const { signal } = renderScope;
  const sw = (label, get, set) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toggle-item';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(get()));
    b.innerHTML = `<span>${label}</span><span class="switch" aria-hidden="true"></span>`;
    b.onclick = async () => { await set(!get()); b.setAttribute('aria-checked', String(get())); play(get() ? 'on' : 'off'); };
    return b;
  };
  // A label and a few choices side by side; set(key) runs when one is picked.
  const choice = (label, opts, get, set) => {
    const row = document.createElement('div');
    row.className = 'choice-row';
    row.append(Object.assign(document.createElement('span'), { textContent: label }));
    const seg = document.createElement('span');
    seg.className = 'seg';
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', label);
    const mark = () => seg.querySelectorAll('button').forEach((x) => {
      const on = x.dataset.k === String(get());
      x.classList.toggle('on', on);
      x.setAttribute('aria-checked', String(on));
    });
    for (const [k, t] of opts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t;
      b.dataset.k = k;
      b.setAttribute('role', 'radio');
      b.onclick = async () => { if (String(get()) === k) return; await set(k); mark(); play('tap'); };
      seg.append(b);
    }
    mark();
    row.append(seg);
    return row;
  };
  // A label (and a line under it) with one button on the right.
  const action = (label, text, fn, desc = '') => {
    const row = document.createElement('div');
    row.className = 'choice-row set-action';
    row.append(Object.assign(document.createElement('span'), { textContent: label }));
    if (desc) row.dataset.desc = desc;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-btn';
    b.textContent = text;
    b.onclick = fn;
    row.append(b);
    return row;
  };
  // A label and a value, nothing to change.
  const value = (label, text) => {
    const row = document.createElement('div');
    row.className = 'choice-row set-value';
    row.append(Object.assign(document.createElement('span'), { textContent: label }), Object.assign(document.createElement('span'), { className: 'set-val', textContent: text }));
    return row;
  };
  const desc = (row, text) => { row.dataset.desc = text; row.removeAttribute('title'); return row; };
  const vizBtn = sw('Visualizer', () => vizOn, (on) => setVizOn(on));
  const breathBtn = sw('Breathing light', () => breathOn, (on) => { setBreathOnState(on); localStorage.setItem('breath', on ? '1' : '0'); vizUpdate(); });
  desc(breathBtn, 'The glow behind the player slowly breathes while music plays.');
  const gradBtn = sw('Gradient colours', () => vizGradient, (on) => { setVizGradientState(on); localStorage.setItem('vizGrad', on ? '1' : '0'); });
  // Bars, Wave, Rings, Dust, Aurora or Constellation
  const styleBtn = choice('Visualizer style', [['bars', 'Bars'], ['wave', 'Wave'], ['rings', 'Rings'], ['dust', 'Dust'], ['aurora', 'Aurora'], ['constellation', 'Constellation']], () => vizStyle,
    (v) => { setVizStyleState(v); localStorage.setItem('vizStyle', v); });
  styleBtn.classList.add('lay-pick', 'viz-pick'); // the label on its own line, the six styles in rows under it
  desc(styleBtn, 'Rings pulse out from the cover with the beat; Dust is drifting grains that glint now and then; Aurora is a slow curtain of light under faint stars; Constellation is a field of floating stars that joins up with the bass.');
  // Subtle / Normal / Bold
  const intRow = document.createElement('div');
  intRow.className = 'choice-row';
  intRow.innerHTML = '<span>Intensity</span>';
  const intSeg = document.createElement('span');
  intSeg.className = 'seg';
  intSeg.setAttribute('role', 'radiogroup');
  intSeg.setAttribute('aria-label', 'Visualizer intensity');
  for (const [key, label] of [['subtle', 'Subtle'], ['normal', 'Normal'], ['bold', 'Bold']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.setAttribute('role', 'radio');
    const mark = () => { b.classList.toggle('on', vizIntensity === key); b.setAttribute('aria-checked', String(vizIntensity === key)); };
    mark();
    b.onclick = () => { setVizIntensity(key); intSeg.querySelectorAll('button').forEach((x) => x.dispatchEvent(new Event('mark'))); };
    b.addEventListener('mark', mark);
    intSeg.append(b);
  }
  intRow.append(intSeg);

  // Dim at night, with its hours
  const hourSel = (get, set, label) => {
    const sel = document.createElement('select');
    sel.className = 'hour-sel';
    sel.setAttribute('aria-label', label);
    for (let h = 0; h < 24; h++) {
      const o = document.createElement('option');
      o.value = String(h);
      o.textContent = new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
      sel.append(o);
    }
    sel.value = String(get());
    sel.onchange = () => { set(Number(sel.value)); nightCheck(); };
    return sel;
  };
  const hoursRow = document.createElement('div');
  hoursRow.className = 'choice-row hours-row';
  hoursRow.hidden = !nightDim;
  const from = hourSel(() => nightFrom, (v) => { setNightFromState(v); localStorage.setItem('nightFrom', String(v)); }, 'Dim from');
  const to = hourSel(() => nightTo, (v) => { setNightToState(v); localStorage.setItem('nightTo', String(v)); }, 'Dim until');
  hoursRow.append(Object.assign(document.createElement('span'), { textContent: 'From' }), from,
    Object.assign(document.createElement('span'), { textContent: 'to' }), to);
  const dimBtn = sw('Dim at night', () => nightDim, (on) => { setNightDim(on); hoursRow.hidden = !on; });

  // Weather place: search a city, or go back to "near me"
  const wxRow = document.createElement('div');
  wxRow.className = 'wx-pick';
  const wxLabel = document.createElement('div');
  wxLabel.className = 'choice-row';
  wxLabel.innerHTML = '<span>Weather for</span>';
  const wxName = document.createElement('span');
  wxName.className = 'hint';
  wxName.textContent = wxPlace ? `${wxPlace.name}${wxPlace.auto ? ' (near you)' : ''}` : 'Near you';
  wxLabel.append(wxName);
  const wxInput = document.createElement('input');
  wxInput.className = 'pl-filter wx-search';
  wxInput.type = 'search';
  wxInput.placeholder = 'Search a city';
  wxInput.setAttribute('aria-label', 'Search a city for the weather');
  wxInput.spellcheck = false;
  const wxResults = document.createElement('div');
  wxResults.className = 'wx-results';
  const showPlaces = (list) => {
    wxResults.replaceChildren(...list.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = p.name;
      b.onclick = async () => { await pickPlace(p); renderSettings(); };
      return b;
    }));
  };
  wxInput.onkeydown = async (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter' || !wxInput.value.trim()) return;
    try {
      const list = await invoke('weather_place', { query: wxInput.value.trim() });
      if (!list.length) { wxResults.innerHTML = '<div class="hint wx-none">No places found</div>'; return; }
      showPlaces(list);
    } catch (err) { toast(String(err)); }
  };
  const near = document.createElement('button');
  near.type = 'button';
  near.textContent = 'Use my location';
  near.hidden = !wxPlace || wxPlace.auto;
  near.onclick = async () => {
    try { await pickPlace({ ...(await invoke('weather_locate')), auto: true }); renderSettings(); } catch (err) { toast(String(err)); }
  };
  wxRow.append(wxLabel, wxInput, wxResults, near);
  const themeRow = choice('Theme', [['dark', 'Dark'], ['light', 'Light']], () => theme, (t) => setTheme(t));
  desc(themeRow, 'Either way the sidebar and the cards match.');
  const dullBtn = sw('Dull mode', () => dull, (on) => setDull(on));
  desc(dullBtn, 'No page colours, no album wash and no glow. Press D.');
  const dullGameBtn = sw('Dull while gaming', () => dullGaming, (on) => { setDullGamingState(on); localStorage.setItem('dullGaming', on ? '1' : '0'); applyDull(); });
  desc(dullGameBtn, 'Switches to Dull mode while a game runs.');
  dullGameBtn.hidden = dull;
  dullBtn.addEventListener('click', () => { dullGameBtn.hidden = dull; });
  breathBtn.hidden = dull;
  dullBtn.addEventListener('click', () => { breathBtn.hidden = dull; });
  // Playback: media keys and scrolling for volume
  const mediaBtn = sw('Media keys control Aster', () => mediaKeys, (on) => setMediaKeys(on));
  desc(mediaBtn, 'Only needed if your media keys don’t already work. They then go to the player Aster shows, even from other apps.');
  const wheelBtn = sw('Scroll on the player for volume', () => wheelVol, (on) => { setWheelVolState(on); localStorage.setItem('wheelVol', on ? '1' : '0'); });

  // Window
  const pinBtn = desc(sw('Keep on top', () => pinned, (on) => setPinned(on)), 'Aster stays above other windows. Same as the pin in the top bar, or press T.');
  const fullRow = action('Full screen', fullscreen ? 'Leave full screen' : 'Enter full screen', () => setFullscreen(!fullscreen), 'Fills the screen Aster is on. Press F11, or Esc to leave.');
  const lockBtn = desc(sw('Lock position and size', () => locked, (on) => setLocked(on)), 'The window can’t be dragged or resized.');
  const loginBtn = sw('Open at login', () => autostart, (on) => setAutostart(on));

  // Every optional touch from the shared Extras store, by key. Any not placed
  // below lands in General › More, so a new one is never lost.
  const xs = new Map(extrasRows(sw).map((r) => [r.dataset.extra, r]));
  const x = (...keys) => keys.map((k) => { const r = xs.get(k); xs.delete(k); return r; }).filter(Boolean);
  const [srcRow, presetRow, whenRow, themeHint] = themeSettingsRows({ choice });

  // Today and listening: the two buttons
  const dailyNow = action('Show the morning card', 'Show it now', () => showDaily());
  const clearListen = action('Listening history', 'Clear', () => {
    listenClear();
    moodForget();
    notice({ id: 'cleared', kind: 'sun', label: 'Listening', title: 'Listening history cleared', ms: 4000 });
  });

  const clearPlay = action('Play time', 'Clear', () => {
    playClear();
    notice({ id: 'cleared', kind: 'sun', label: 'Gaming', title: 'Play time cleared', ms: 4000 });
  });

  // Spotify
  const acct = spotify.connected
    ? action('Spotify account', 'Disconnect', () => disconnectSpotify(), 'Up next, likes and sharper album covers come from your account.')
    : action('Spotify account', 'Connect', () => openSetup(), 'Connect for up next, likes and sharper album covers.');

  // Gaming: apps you said aren't games
  const notGames = notGamesList();
  const notGameRows = notGames.length ? notGames.map((n) => {
    const row = value(n, '');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gm-x';
    b.title = 'Count it as a game again';
    b.setAttribute('aria-label', `Count ${n} as a game again`);
    b.innerHTML = svg('<path d="M6 6l12 12M18 6L6 18"/>', 14);
    b.onclick = () => { forgetNotGame(n); renderSettings(); };
    row.querySelector('.set-val').replaceWith(b);
    return row;
  }) : [Object.assign(document.createElement('p'), { className: 'set-note', textContent: 'None yet. Right-click the last-played card on the Launcher page when it shows an app that isn’t a game.' })];

  // A titled group of rows on one rounded surface, with an optional note under it.
  const group = (title, rows, foot = '') => {
    const g = document.createElement('section');
    g.className = 'set-group';
    if (title) g.append(Object.assign(document.createElement('h4'), { className: 'set-gt', textContent: title }));
    const c = document.createElement('div');
    c.className = 'set-card';
    for (const r of rows.filter(Boolean)) {
      // A row's longer explanation shows as a small line under its label.
      const text = r.dataset?.desc || (r.matches?.('.toggle-item, .choice-row') ? r.title : '');
      if (text && !r.querySelector('.set-desc')) {
        const lab = r.querySelector(':scope > .set-lab') || r.querySelector(':scope > span');
        if (lab) {
          lab.classList.add('set-lab');
          lab.append(Object.assign(document.createElement('small'), { className: 'set-desc', textContent: text }));
          r.removeAttribute('title');
        }
      }
      c.append(r);
    }
    g.append(c);
    if (foot) g.append(Object.assign(document.createElement('p'), { className: 'set-foot', textContent: foot }));
    return g;
  };
  // gaming.js builds the per-game list as a card; here it becomes a group.
  const moods = moodsCard((t, icon, ...kids) => group('Per game', kids));

  // Seasons: the main switch turns every seasonal touch off, the day's figures included.
  // Like the glow, it has nothing to show in Dull mode.
  const seasonsG = group('Seasons', x('seasonal', 'seasonRail', 'seasonParticles', 'seasonMain'));
  seasonsG.hidden = dull;
  dullBtn.addEventListener('click', () => { seasonsG.hidden = dull; });

  const panes = {
    general: [
      group('Window', [pinBtn, fullRow, lockBtn, loginBtn]),
      group('Dashboard', [...dashSettingsRows({ sw, choice, action, signal }), ...x('miniHideMain')]),
      group('Playback', [mediaBtn, wheelBtn]),
      group('Sounds', x('sounds', 'soundVol', 'welcomeSound')),
    ],
    appearance: [
      group('', livePreviewRows({ sw })),
      group('Look', [themeRow, dullBtn]),
      group('Layout', layoutSettingsRows({ choice, sw })),
      group('Clock', clockSettingsRows({ choice, sw })),
      group('Background colour', [srcRow, presetRow, whenRow, themeHint, ...x('smoothChange')]),
      group('Theme editor', themeEditorRows({ choice })),
      group('Glow', [breathBtn, ...x('beatAura')]),
      group('Night', [dimBtn, hoursRow]),
      group('Effects', x('livingBg', 'livingWx', 'livingCloud', 'skyDay', 'skyWind', 'skyStorm', 'skyFrost', 'railStars', 'starsPause', 'realStars', 'realMoon', 'meteorNights', 'auroraSky', 'eclipseMarks', 'coverMotion', 'songMood')),
      seasonsG,
    ],
    sidebar: sidebarGroups(group, sw),
    visualizer: [group('Visualizer', [vizBtn, styleBtn, intRow, gradBtn])],
    weather: [group('Place', [wxRow])],
    today: [
      group('Today', [...x('dailyOn', 'dailyHour'), dailyNow, ...x('ovOn', 'ovRadius', 'skyOn', 'skyStation', 'skyMeteors', 'skyAurora', 'alertsGaming')]),
      group('Listening', [...x('listenOn', 'heatWeeks'), clearListen]),
      group('Sleep timer', [sleepSettingsRow()], 'Also on the moon button by the volume. It stops if Aster closes.'),
      group('Wake-up', wakeSettingsRows({ sw }), 'Aster needs to be running, and the PC awake, at that time. If nothing is playing, it presses play on the music app Windows last used.'),
    ],
    focus: [group('Focus timer', focusSettingsRows({ sw, choice }))],
    gaming: [
      group('While you play', [dullGameBtn, ...x('gameEffects', 'gameRecap', 'recapMin', 'autoMoods', 'moodGlow')]),
      group('Overlay ticker', x('ticker', 'tickerWhen', 'tickerEdge', 'tickerSide', 'tickerSize', 'tickerBg', 'tickerSong', 'tickerTemps', 'tickerClock')),
      moods,
      group('Play time', [...x('playOn'), clearPlay], 'Kept only on this PC. The Games page can sort by it, and My page and the dashboard have a Play time card.'),
      group('Apps that aren’t games', notGameRows),
    ],
    pc: pcSettingsGroups(group, { sw, choice, action, signal }, (...k) => x(...k)),
    spotify: [group('Account', [acct])],
    keyboard: [
      group('Shortcuts', [
        value('Search', 'Ctrl+K'), value('Play or pause', 'Space'), value('Song info', 'I'),
        value('Switch pages', '1 to 9'), value('Dull mode', 'D'), value('Keep on top', 'T'),
        value('Full screen', 'F11'), value('Dashboard', 'M'), value('All shortcuts', '?'),
      ], 'Number keys follow the sidebar’s order. Settings is always 9.'),
      globalKeysGroup(group, redrawIfShown),
      controlGroup(group, redrawIfShown),
    ],
    plugins: pluginsGroups(group, redrawIfShown),
    network: linkSettingsGroups(group, { sw, choice }, () => { if (cat === 'network') redrawIfShown(); }),
    debug: debugGroups(group, { sw, choice, action }, renderSettings),
    about: aboutGroups(group, sw, signal),
  };
  if (xs.size) panes.general.push(group('More', [...xs.values()]));

  // ----- Layout -----
  const side = document.createElement('div');
  side.className = 'set-side';
  side.append(Object.assign(document.createElement('h2'), { className: 'set-title', textContent: 'Settings' }));
  const search = document.createElement('label');
  search.className = 'set-search';
  search.innerHTML = svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>', 15);
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Search settings';
  input.setAttribute('aria-label', 'Search settings');
  input.spellcheck = false;
  input.value = query;
  search.append(input);
  const list = document.createElement('nav');
  list.className = 'set-cats';
  list.setAttribute('aria-label', 'Settings categories');
  for (const c of CATS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set-cat';
    if (c.gap) b.classList.add('gap');
    b.style.setProperty('--tile', c.tile);
    b.innerHTML = `<span class="set-tile">${svg(c.icon, 14)}</span><span class="set-cat-n">${esc(c.name)}</span>${svg('<path d="M9 6l6 6-6 6"/>', 14).replace('<svg', '<svg class="set-chev"')}`;
    if (c.id === cat) b.setAttribute('aria-current', 'true');
    b.onclick = () => { cat = c.id; localStorage.setItem('setCat', cat); narrowView = 'detail'; query = ''; renderSettings(); play('tap'); el.settings.querySelector('.set-detail')?.scrollTo(0, 0); };
    list.append(b);
  }
  side.append(search, list);

  const detail = document.createElement('div');
  detail.className = 'set-detail';
  const head = document.createElement('div');
  head.className = 'set-dhead';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'set-back';
  back.setAttribute('aria-label', 'All settings');
  back.innerHTML = svg('<path d="M15 6l-6 6 6 6"/>', 18);
  back.onclick = () => { narrowView = 'list'; renderSettings(); };
  const cur = CATS.find((c) => c.id === cat);
  const h = document.createElement('h3');
  h.className = 'set-dt';
  h.style.setProperty('--tile', cur.tile);
  h.innerHTML = `<span class="set-tile">${svg(cur.icon, 16)}</span>${esc(cur.name)}`;
  head.append(back, h);
  detail.append(head);
  for (const c of CATS) {
    const pane = document.createElement('div');
    pane.className = 'set-pane';
    pane.dataset.cat = c.id;
    pane.dataset.name = c.name;
    pane.hidden = c.id !== cat;
    pane.append(...panes[c.id]);
    detail.append(pane);
  }
  const none = Object.assign(document.createElement('p'), { className: 'set-none', textContent: 'No settings match.' });
  none.hidden = true;
  detail.append(none);

  // Search: every category's rows whose words match, under their category's name.
  const filter = () => {
    const q = query.trim().toLowerCase();
    el.settings.classList.toggle('searching', Boolean(q));
    let any = false;
    for (const pane of detail.querySelectorAll('.set-pane')) {
      let paneHit = false;
      for (const g of pane.querySelectorAll('.set-group')) {
        const gt = g.querySelector('.set-gt')?.textContent.toLowerCase() ?? '';
        let groupHit = false;
        for (const r of g.querySelector('.set-card').children) {
          const hit = !q || gt.includes(q) || r.textContent.toLowerCase().includes(q) || pane.dataset.name.toLowerCase().includes(q);
          r.classList.toggle('set-miss', !hit);
          groupHit ||= hit && !r.hidden;
        }
        g.classList.toggle('set-miss', !groupHit);
        // The first row that shows has no divider above it.
        const rowsShown = [...g.querySelector('.set-card').children].filter((r) => !r.hidden && !r.classList.contains('set-miss'));
        g.querySelectorAll('.set-first').forEach((r) => r.classList.remove('set-first'));
        if (q && rowsShown[0]) rowsShown[0].classList.add('set-first');
        paneHit ||= groupHit;
      }
      pane.hidden = q ? !paneHit : pane.dataset.cat !== cat;
      any ||= paneHit;
    }
    none.hidden = !q || any;
    for (const b of list.children) b.classList.toggle('dim', Boolean(q));
  };
  input.oninput = () => { query = input.value; if (query) narrowView = 'detail'; filter(); el.settings.dataset.view = query ? 'detail' : narrowView; };
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') { input.value = ''; input.oninput(); } };

  el.settings.replaceChildren(side, detail);
  el.settings.dataset.view = narrowView;
  if (query) { filter(); requestAnimationFrame(() => input.focus()); }
  // A new category (or the list/category step in a narrow window) slides its groups in.
  // A redraw of the same view stays still. Rows that appear later (a switch's sub-rows,
  // search matches) fade in once the page has settled (style.css › Settings motion).
  const view = `${cat}|${narrowView}`;
  el.settings.classList.toggle('set-switch', shownView !== null && view !== shownView);
  shownView = view;
  el.settings.classList.remove('settled');
  requestAnimationFrame(() => requestAnimationFrame(() => el.settings.classList.add('settled')));
}
let shownView = null;

// ---------- Settings › Sidebar ----------
// Each page with arrows (or drag the handle) to move it, and a switch to hide it.
function sidebarGroups(group, sw) {
  const ICONS = {};
  for (const b of el.rail.querySelectorAll('.rail-item[data-page]')) ICONS[b.dataset.page] = b.querySelector('svg')?.innerHTML ?? '';
  const shown = railShown();
  const rows = railOrder().map((p, i, all) => {
    const row = sw(PAGE_NAMES[p], () => !railHidden(p), (on) => { setRailHidden(p, !on); queueMicrotask(renderSettings); });
    row.classList.add('set-page');
    row.dataset.page = p;
    const n = shown.indexOf(p);
    const lab = row.querySelector(':scope > span');
    lab.classList.add('set-lab');
    lab.innerHTML = `<span class="set-pi">${svg(ICONS[p], 18)}</span><span>${esc(PAGE_NAMES[p])}</span>`;
    if (n < 0) row.dataset.desc = 'Hidden. Still in search (Ctrl+K).';
    const key = Object.assign(document.createElement('kbd'), { className: 'set-key', textContent: n >= 0 ? String(n + 1) : '' });
    const arrows = document.createElement('span');
    arrows.className = 'set-arrows';
    for (const [d, label, path] of [[-1, 'up', 'M6 15l6-6 6 6'], [1, 'down', 'M6 9l6 6 6-6']]) {
      const a = document.createElement('span');
      a.setAttribute('role', 'button');
      a.tabIndex = 0;
      a.className = 'set-arrow';
      a.setAttribute('aria-label', `Move ${PAGE_NAMES[p]} ${label}`);
      a.innerHTML = svg(`<path d="${path}"/>`, 14);
      const go = (e) => { e.stopPropagation(); e.preventDefault(); moveRailPage(p, i + d); play('tap'); renderSettings(); el.settings.querySelector(`.set-page[data-page="${p}"] .set-arrow:nth-child(${d < 0 ? 1 : 2})`)?.focus(); };
      a.onclick = go;
      a.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') go(e); };
      if ((d < 0 && i === 0) || (d > 0 && i === all.length - 1)) a.setAttribute('aria-disabled', 'true');
      arrows.append(a);
    }
    const grip = Object.assign(document.createElement('span'), { className: 'set-grip', title: 'Drag to move' });
    grip.innerHTML = svg('<circle cx="9" cy="6" r=".8"/><circle cx="15" cy="6" r=".8"/><circle cx="9" cy="12" r=".8"/><circle cx="15" cy="12" r=".8"/><circle cx="9" cy="18" r=".8"/><circle cx="15" cy="18" r=".8"/>', 16);
    grip.addEventListener('pointerdown', (e) => dragRow(e, row, p));
    grip.addEventListener('click', (e) => e.stopPropagation());
    row.prepend(grip);
    row.insertBefore(key, row.querySelector('.switch'));
    row.insertBefore(arrows, key);
    return row;
  });
  const settingsRow = document.createElement('div');
  settingsRow.className = 'choice-row set-value set-page';
  settingsRow.innerHTML = `<span class="set-grip off"></span><span class="set-lab"><span class="set-pi">${svg(el.rail.querySelector('[data-page="settings"] svg')?.innerHTML ?? '', 18)}</span><span>Settings</span></span><span class="set-val">Always shown</span><kbd class="set-key">9</kbd>`;
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'set-link';
  reset.textContent = 'Back to the usual order';
  reset.onclick = () => { resetRail(); renderSettings(); };
  const g = group('Pages', [...rows, settingsRow], 'Drag the handle, or use the arrows, to change the order. Number keys 1 to 8 follow it. Right-click the sidebar to come back here.');
  g.append(reset);
  return [g];
}

// Drag a page's row by its handle; the order changes when you let go.
function dragRow(e, row, p) {
  e.preventDefault();
  e.stopPropagation();
  const card = row.parentElement;
  const rows = [...card.querySelectorAll('.set-page[data-page]')];
  const from = rows.indexOf(row);
  const tops = rows.map((r) => r.getBoundingClientRect());
  const startY = e.clientY;
  let to = from;
  row.classList.add('dragging');
  row.setPointerCapture?.(e.pointerId);
  const move = (ev) => {
    const dy = ev.clientY - startY;
    row.style.transform = `translateY(${dy}px)`;
    const mid = tops[from].top + tops[from].height / 2 + dy;
    to = tops.findIndex((r) => mid < r.bottom);
    if (to < 0) to = rows.length - 1;
    rows.forEach((r, i) => {
      if (r === row) return;
      const shift = from < to && i > from && i <= to ? -tops[from].height : from > to && i >= to && i < from ? tops[from].height : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const up = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    rows.forEach((r) => { r.style.transform = ''; });
    row.classList.remove('dragging');
    if (to !== from) { moveRailPage(p, to); play('tap'); }
    renderSettings();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
}

// Right-click the sidebar (not the player docked in it) to arrange it.
el.rail.addEventListener('contextmenu', (e) => {
  if (el.panel.contains(e.target)) return;
  e.preventDefault();
  openSettingsAt('sidebar');
});
// The logo opens About.
const mark = el.rail.querySelector('.rail-mark');
if (mark) {
  mark.addEventListener('click', () => openSettingsAt('about'));
  mark.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSettingsAt('about'); } });
}
// Keep the switch and button in step when the pin or F11 change them.
for (const ev of ['aster:pin', 'aster:full']) window.addEventListener(ev, () => { if (el.app.classList.contains('page-settings') && cat === 'general' && !query) renderSettings(); });

// ---------- Settings › About ----------
// The version, updates, where Aster's data comes from and what it keeps.
// Each licence's credit (SOURCES.md lists the terms). Every source here allows
// Aster to be sold or shared; add new ones only if theirs do too.
const CREDITS = [
  ['Weather', 'MET Norway, CC BY 4.0', 'met'],
  ['Weather licence', 'creativecommons.org/licenses/by/4.0', 'ccby'],
  ['Weather alerts', 'US National Weather Service', 'nws'],
  ['Place search', '© OpenStreetMap contributors, ODbL', 'osm'],
  ['Song facts', 'MusicBrainz and ReccoBeats', 'musicbrainz'],
  ['Album covers', 'Cover Art Archive', 'caa'],
  ['Account, queue and likes', 'Spotify Web API', 'spotify'],
  ['Space photo', 'NASA', 'nasa'],
  ['Earthquakes', 'USGS', 'usgs'],
  ['Storms', 'National Hurricane Center', 'nhc'],
  ['Aurora forecast and K index', 'NOAA Space Weather Prediction Center', 'swpc'],
  ['Star positions', 'Yale Bright Star Catalogue (public domain)', 'bsc'],
  ['Launches', 'The Space Devs', 'll2'],
  ['Space station', 'CelesTrak', 'celestrak'],
  ['Planes and routes', '© adsb.lol, ODbL', 'adsblol'],
  ['Route data', 'Virtual Radar Server standing data, CC0', 'vrs'],
  ['Maps', '© OpenStreetMap contributors', 'osm'],
  ['In-depth PC stats', 'PawnIO, through the PC sensors add-on', 'pawnio'],
];
let updateMsg = '';
function aboutGroups(group, sw, signal) {
  const top = document.createElement('div');
  top.className = 'about-top';
  top.style.setProperty('--about-icon', `url("${appIcon}")`);
  top.innerHTML = `<span class="about-mark" aria-hidden="true"></span><span class="about-id"><span class="set-logo">${esc(appName)}</span><span class="hint">Version ${esc(APP_VERSION || '–')}</span></span>`;
  const check = document.createElement('button');
  check.type = 'button';
  check.className = 'ghost-btn about-check';
  check.textContent = 'Check for updates';
  const status = document.createElement('div');
  status.className = 'hint about-status';
  status.setAttribute('aria-live', 'polite');
  // What the last check found, and the button that acts on it.
  const show = () => {
    if (installing) {
      const p = updateProgress();
      status.textContent = p == null ? 'Getting the update…' : p >= 1 ? 'Installing… Aster will open again in a moment.' : `Downloading the update… ${Math.round(p * 100)}%`;
      check.disabled = true;
      return;
    }
    check.disabled = false;
    if (!found) { status.textContent = updateMsg; return; }
    if (!found.available) { status.textContent = updateMsg = "You're up to date."; return; }
    status.textContent = updateMsg = `Version ${found.version} is out.`;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'pill-btn about-get';
    if (found.canInstall) {
      go.textContent = 'Update now';
      go.onclick = () => installUpdate();
    } else {
      go.textContent = 'Open the download page';
      go.onclick = () => invoke('about_open', { what: 'releases' }).catch((e) => toast(String(e)));
    }
    status.append(' ', go);
  };
  signal.addEventListener('abort', onUpdateChange(show));
  show();
  check.onclick = async () => {
    check.disabled = true;
    status.textContent = 'Checking…';
    try {
      await checkForUpdate();
    } catch (e) {
      updateMsg = '';
      status.textContent = String(e);
      check.disabled = false;
      return;
    }
    show();
  };
  top.append(check);
  const credits = document.createElement('dl');
  credits.className = 'about-credits';
  for (const [what, who, key] of CREDITS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'about-link';
    b.textContent = who;
    b.title = 'Open their website';
    b.onclick = () => invoke('about_open', { what: key }).catch((e) => toast(String(e)));
    const dd = document.createElement('dd');
    dd.append(b);
    credits.append(Object.assign(document.createElement('dt'), { textContent: what }), dd);
  }
  const privacy = document.createElement('p');
  privacy.className = 'about-p';
  privacy.textContent = 'Your settings, notes and pinned apps stay on this PC. Aster has no account and sends no tracking or usage data. '
    + 'It asks the services above only for what a page shows (your weather place, the song playing for song info or Song mood), and only while that page or setting needs it. '
    + 'A connected Spotify account talks to Spotify directly, and its sign-in is stored on this PC. '
    + 'To look for updates, Aster downloads a small file from its GitHub releases when it starts and twice a day; it sends nothing about you. '
    + 'The phone link (Settings › Network access) is off unless you install and switch it on; then it sends only to phones you paired on your home network, never to a server. '
    + 'Connecting features (controllers, Stream Deck and other plugins, and the phone link) are used at your own risk: Aster’s developer is not liable for anything that happens when using them. '
    + 'The privacy policy below lists every service and what each one gets.';
  const link = (text, what) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'about-link';
    b.textContent = text;
    b.onclick = () => invoke('about_open', { what }).catch((e) => toast(String(e)));
    return b;
  };
  const repo = document.createElement('p');
  repo.className = 'about-links';
  repo.append(link('Privacy policy', 'privacy'), link('Licence (MIT)', 'licence'), link('Open-source licences', 'notices'), link('Report a problem', 'issues'), link('Aster on GitHub', 'repo'));
  const auto = sw('Update automatically', () => autoUpdate, (on) => setAutoUpdate(on));
  auto.dataset.desc = 'When Aster starts and a new version is out, it installs right away. Updates found later wait for you.';
  const head = group('', [top, status]);
  head.classList.add('set-about-g');
  const privacyG = group('Privacy', [privacy, repo]);
  privacyG.classList.add('set-about-g');
  const pawn = document.createElement('p');
  pawn.className = 'about-p';
  pawn.textContent = 'PawnIO is needed for in-depth PC stats: the CPU’s temperature and power on PC stats and in the dashboard. '
    + 'Aster’s small sensor service reads it, so Aster itself never runs as administrator. Add or remove both in Settings › PC stats. Drive temperatures, and NVIDIA cards’ clocks, power and fan, come from Windows and the graphics driver without it.';
  const creditsG = group('Where the data comes from', [credits, pawn]);
  creditsG.classList.add('set-about-g');
  const out = [head, group('Updates', [auto]), settingsCodeGroup(group, sw), creditsG, privacyG];
  if (seasonPreviewAllowed()) out.splice(2, 0, seasonPreviewGroup(group));
  return out;
}

// Sunrise builds only: pretend it's another date and time, to check every season's touches.
// Kept until Aster closes (sessionStorage), and never shown in everyday Aster.
function seasonPreviewGroup(group) {
  const row = document.createElement('div');
  row.className = 'choice-row set-action';
  row.dataset.desc = 'Shows the seasonal touches for any date and time. Only in Sunrise; forgotten when Aster closes.';
  row.append(Object.assign(document.createElement('span'), { textContent: 'Preview a date' }));
  const wrap = document.createElement('span');
  wrap.className = 'ssn-prev';
  const input = document.createElement('input');
  input.type = 'datetime-local';
  input.className = 'set-input';
  input.setAttribute('aria-label', 'Date and time to preview');
  input.value = seasonPreview();
  input.onchange = () => setSeasonPreview(input.value);
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'set-btn';
  clear.textContent = 'Today';
  clear.onclick = () => { input.value = ''; setSeasonPreview(''); };
  wrap.append(input, clear);
  row.append(wrap);
  return group('Seasons preview', [row]);
}

// ---------- Media keys ----------
// While the switch is on, Aster takes the keyboard's play/pause, next and previous keys
// (even when another app has focus) and sends them to the player it shows, so they always
// match what you see. Off, Windows handles them as usual.
const MEDIA_KEYS = { MediaPlayPause: () => runCommand('play-pause'), MediaTrackNext: () => runCommand('next'), MediaTrackPrevious: () => runCommand('previous') };
// Off by default: Windows already sends these keys to the app that's playing.
export let mediaKeys = localStorage.getItem('mediaKeys') === '1';
export async function setMediaKeys(on) {
  mediaKeys = on;
  localStorage.setItem('mediaKeys', on ? '1' : '0');
  const keys = Object.keys(MEDIA_KEYS);
  try {
    await unregisterKey(keys).catch(() => {});
    if (on) {
      await registerKey(keys, (e) => {
        if (e.state !== 'Pressed') return;
        if (!snap?.active) { toast('Nothing is playing'); return; }
        MEDIA_KEYS[e.shortcut]?.();
      });
    }
  } catch (e) {
    console.error('Media keys', e);
    if (on) toast('Another app is using the media keys');
  }
}

// Search (Ctrl+K) entries open a category and bring one of its groups into view.
export function showSetting(id, groupTitle) {
  if (id !== cat || query) { cat = id; query = ''; narrowView = 'detail'; localStorage.setItem('setCat', id); renderSettings(); }
  if (!groupTitle) return;
  requestAnimationFrame(() => {
    const g = [...el.settings.querySelectorAll(`.set-pane[data-cat="${id}"] .set-group`)].find((x) => x.querySelector('.set-gt')?.textContent.trim() === groupTitle);
    if (!g) return;
    g.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    g.classList.remove('set-flash');
    void g.offsetWidth;
    g.classList.add('set-flash');
  });
}

// The phone link changed (switched, a phone came or went): redraw Network access if it is showing.
onLink(() => { if (cat === 'network' && !query) redrawIfShown(); });

// A plugin turned on or off, imported or removed: redraw its list if it is showing.
window.addEventListener('aster:plugins', () => { if (cat === 'plugins') redrawIfShown(); });
