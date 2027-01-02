// What each topic in Settings holds, by its path in set-map.js. settings.js builds a topic only
// when it is opened (or something is typed in the search box).
//
// TOPIC_ROWS[path](ctx) returns the topic's groups; ctx.redraw() draws this one topic again, for
// the few that gain or lose rows, and ctx.signal ends when it leaves the screen. Everything else
// keeps itself right through set-ui.js › syncRows. NOW[path]() is the word or two shown beside the
// topic in the menu.
import { invoke } from '@tauri-apps/api/core';
import { clockPrefs, FACES } from './clock-faces.js';
import { controlGroup, controlOn } from './control.js';
import { showDaily } from './daily.js';
import { dashLayout, LAYOUTS } from './dashcfg.js';
import { debugGroups } from './debug-settings.js';
import { debugNow, testingWeather } from './debug.js';
import { clockSettingsRows } from './desk-clock.js';
import { extra, extraDef, extraKeys, setExtra } from './extras.js';
import { focusSettingsRows } from './focus.js';
import { moodsCard } from './gaming.js';
import { forgetNotGame, notGamesList } from './launcher.js';
import { browsersIgnored, ignoreBrowsers, ignoredApps, isIgnored, playerApps, setIgnored } from './ignored.js';
import { layout, layoutSettingsRows, LAYOUT_NAMES } from './layouts.js';
import { linkSettingsGroups } from './link-settings.js';
import { link } from './link.js';
import { listenClear } from './listening.js';
import { mediaKeys, setMediaKeys } from './media-keys.js';
import { notice } from './notice.js';
import { dashSettingsRows, pcSettingsGroups } from './pcsettings.js';
import { playClear } from './playtime.js';
import { averagesClear } from './averages.js';
import { setWheelVolState, wheelVol } from './player.js';
import { pluginsGroups } from './plugins-settings.js';
import { backupGroups, privacyGroups, sourceGroups, versionGroups } from './set-about.js';
import { sidebarGroups } from './set-sidebar.js';
import { action, changed, choice, describe, group, showWhen, svg, sw, value } from './set-ui.js';
import { globalKeysGroup } from './shortcuts.js';
import { livePreviewRows } from './sky-preview.js';
import { showSetup } from './setup-page.js';
import { sleepKey, sleepSettingsRow } from './sleep.js';
import { moodForget } from './song-mood.js';
import { detailsClear } from './song-details.js';
import { disconnectSpotify, openSetup } from './spotify.js';
import { APP_VERSION, breathOn, dull, dullGaming, locked, nightDim, nightFrom, nightTo, setBreathOnState, setDullGamingState, setNightFromState, setNightToState, setVizGradientState, setVizStyleState, spotify, theme, vizGradient, vizIntensity, vizOn, vizStyle } from './state.js';
import { DISPLAYS, display, setDisplay } from './retro-viz.js';
import { isCore, STYLES, style } from './style.js';
import { retroColourRows, retroThemeRows, styleRow, wearRow } from './style-settings.js';
import { themeEditorRows } from './theme-editor.js';
import { themeSettingsRows } from './themes.js';
import { toast } from './util.js';
import { setVizIntensity, setVizOn, vizUpdate } from './visualizer.js';
import { wakeSettingsRows, wakeSet } from './wake.js';
import { pickPlace, wxPlace } from './weather.js';
import { applyDull, autostart, fullscreen, nightCheck, pinned, setAutostart, setDull, setFullscreen, setLocked, setNightDim, setPinned, setTheme } from './window.js';
import './star-pause.js';

const ui = { sw, choice, action, value };
const save = (key, on) => localStorage.setItem(key, on ? '1' : '0');
const cleared = (label, title) => notice({ id: 'cleared', kind: 'sun', label, title, ms: 4000 });
const note = (text) => Object.assign(document.createElement('p'), { className: 'set-note', textContent: text });
const named = (list, id) => list.find(([k]) => k === id)?.[1] ?? '';
const onOff = (on) => (on ? 'On' : 'Off');

// ---------- Optional touches (extras.js) ----------
// Where each one goes. Any not named here lands in General › More, so a new one is never lost.
const EXTRAS = {
  'look/colours': ['smoothChange'],
  'background/weather': ['livingBg', 'livingWx', 'skyDay', 'skyWind', 'skyStorm', 'skyFrost'],
  'background/stars': ['railStars', 'starsPause', 'realStars', 'realMoon', 'meteorNights', 'auroraSky', 'eclipseMarks'],
  'background/glow': ['beatAura'],
  'music/effects': ['coverMotion', 'songMood'],
  'music/details': ['songDetails', 'songKeep'],
  'music/history': ['listenOn', 'heatWeeks'],
  'pages/dashboard': ['miniHideMain'],
  'weather/morning': ['dailyOn', 'dailyHour'],
  'weather/sky': ['skyOn', 'skyStation', 'skyMeteors', 'skyAurora', 'alertsGaming'],
  'weather/planes': ['ovOn', 'ovRadius'],
  'gaming/playing': ['gameEffects'],
  'gaming/ticker': ['ticker', 'tickerWhen', 'tickerEdge', 'tickerSide', 'tickerSize', 'tickerBg', 'tickerSong', 'tickerTemps', 'tickerClock'],
  'gaming/moods': ['autoMoods', 'moodGlow'],
  'gaming/time': ['playOn'],
  'pc/averages': ['avgOn'],
  pc: ['hotWarn'],
  general: ['sounds', 'soundVol', 'welcomeSound'],
};
function extraRow(d) {
  const row = d.choices
    ? choice(d.label, d.choices.map(([k, t]) => [String(k), t]), () => extra(d.key), (k) => setExtra(d.key, d.choices.find(([v]) => String(v) === k)[0]))
    : sw(d.label, () => Boolean(extra(d.key)), (on) => setExtra(d.key, on));
  if (d.hint) describe(row, d.hint);
  row.dataset.extra = d.key;
  // Shows only while the switch it belongs to is on.
  if (d.parent) { row.classList.add('x-sub'); showWhen(row, () => Boolean(extra(d.parent))); }
  return row;
}
const extraRows = (keys) => keys.map(extraDef).filter(Boolean).map(extraRow);
const extras = (path) => extraRows(EXTRAS[path]);
const plain = (path) => (() => [group('', extras(path))]);
/** "3 of 6 on", counting the switches that show. */
function count(path) {
  const all = EXTRAS[path].map(extraDef).filter((d) => d && !d.choices && (!d.parent || extra(d.parent)));
  const n = all.filter((d) => extra(d.key)).length;
  return all.length === 1 ? onOff(n) : n ? `${n} of ${all.length} on` : 'All off';
}

// ---------- Look ----------
function look() {
  const themeRow = describe(choice('Theme', [['dark', 'Dark'], ['light', 'Light']], () => theme, setTheme),
    () => (isCore() ? 'The sidebar and the cards match either way.' : 'Dark plastic with glowing screens, or pale plastic with lit ones.'));
  const dullRow = describe(sw('Dull mode', () => dull, setDull),
    () => (isCore() ? 'No page colours, no album wash and no glow. Press D.' : 'The lights go off: dim screens, plain keys and stripes, and no glow. Press D.'));
  return [group('', [styleRow(ui), themeRow, showWhen(wearRow(ui), () => !isCore()), dullRow])];
}
function colours() {
  if (!isCore()) return [group('Retromorphism colours', retroThemeRows()), group('Colour by colour', retroColourRows(ui)), group('Text', themeEditorRows(ui))];
  return [
    group('Background colour', [...themeSettingsRows({ choice }), ...extras('look/colours')]),
    group('Highlights, cards and text', themeEditorRows(ui)),
  ];
}
function hourSelect(get, set, label) {
  const sel = document.createElement('select');
  sel.className = 'hour-sel';
  sel.setAttribute('aria-label', label);
  for (let h = 0; h < 24; h++) sel.append(Object.assign(document.createElement('option'), { value: String(h), textContent: hourText(h) }));
  sel.value = String(get());
  sel.onchange = () => { set(Number(sel.value)); nightCheck(); };
  return sel;
}
const hourText = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
function night() {
  const hours = document.createElement('div');
  hours.className = 'choice-row hours-row';
  const word = (t) => Object.assign(document.createElement('span'), { textContent: t });
  hours.append(
    word('From'), hourSelect(() => nightFrom, (v) => { setNightFromState(v); localStorage.setItem('nightFrom', String(v)); }, 'Dim from'),
    word('to'), hourSelect(() => nightTo, (v) => { setNightToState(v); localStorage.setItem('nightTo', String(v)); }, 'Dim until'),
  );
  return [group('', [sw('Dim at night', () => nightDim, setNightDim), showWhen(hours, () => nightDim)])];
}

// ---------- Background (Aster Core) ----------
function glow() {
  const breath = describe(sw('Breathing light', () => breathOn, (on) => { setBreathOnState(on); save('breath', on); vizUpdate(); }), 'The glow behind the player slowly breathes while music plays.');
  return [group('', [showWhen(breath, () => !dull), ...extras('background/glow')])]; // nothing to show in Dull mode
}
const withPreview = (build) => (ctx) => [...(ctx.searching ? [] : [group('', livePreviewRows({ sw }))]), ...build(ctx)];

// ---------- Music ----------
const vizSwitch = () => sw('Visualizer', () => vizOn, setVizOn);
function visualizer() {
  const on = vizSwitch();
  if (!isCore()) {
    return [group('', [on, describe(choice('Display', DISPLAYS, display, setDisplay), 'A strip of the main screen that moves with the music: columns of lights, two needles, or a bright line. Clicking it on the Music page shows the next one.')])];
  }
  const kind = choice('Visualizer style', VIZ, () => vizStyle, (v) => { setVizStyleState(v); localStorage.setItem('vizStyle', v); });
  kind.classList.add('lay-pick', 'viz-pick'); // the label on its own line, the six styles in rows under it
  describe(kind, 'Rings pulse out from the cover with the beat; Dust is drifting grains that glint now and then; Aurora is a slow curtain of light under faint stars; Constellation is a field of floating stars that joins up with the bass.');
  return [group('', [
    on, kind,
    choice('Intensity', [['subtle', 'Subtle'], ['normal', 'Normal'], ['bold', 'Bold']], () => vizIntensity, setVizIntensity),
    sw('Gradient colours', () => vizGradient, (yes) => { setVizGradientState(yes); save('vizGrad', yes); }),
  ])];
}
const VIZ = [['bars', 'Bars'], ['wave', 'Wave'], ['rings', 'Rings'], ['dust', 'Dust'], ['aurora', 'Aurora'], ['constellation', 'Constellation']];
const playback = () => [group('', [
  describe(sw('Media keys control Aster', () => mediaKeys, setMediaKeys), 'Only needed if your media keys don’t already work. They then go to the player Aster shows, even from other apps.'),
  sw('Scroll on the player for volume', () => wheelVol, (on) => { setWheelVolState(on); save('wheelVol', on); }),
])];
function ignoreRows(ctx) {
  window.addEventListener('aster:player-apps', ctx.redraw, { signal: ctx.signal, once: true }); // drawing again listens again
  return [
    describe(sw('Ignore web browsers', browsersIgnored, ignoreBrowsers), 'So a video or a web page never takes over from your music.'),
    ...playerApps().map((n) => action(n, () => (isIgnored(n) ? 'Show again' : 'Ignore'), () => setIgnored(n, !isIgnored(n)), () => (isIgnored(n) ? 'Ignored' : 'Shows in the player'))),
  ];
}
const ignoring = (ctx) => [group('', ignoreRows(ctx), 'Every app that has played something while Aster was open is listed here. An ignored one never takes over the player, and its sound and listening time are left alone. Windows doesn’t say which web page is playing, so ignoring a browser ignores everything in it, YouTube too.')];
const ignoredNow = () => { const n = ignoredApps().length; return browsersIgnored() ? 'Web browsers' : n ? ignoredApps().join(', ') : 'None'; };
const account = () => [group('', [action('Spotify account', () => (spotify.connected ? 'Disconnect' : 'Connect'), () => (spotify.connected ? disconnectSpotify() : openSetup()),
  () => (spotify.connected ? 'Up next, likes and sharper album covers come from your account.' : 'Connect for up next, likes and sharper album covers.'))])];
const history = () => [group('', [...extras('music/history'),
  action('Listening history', 'Clear', () => { listenClear(); moodForget(); cleared('Listening', 'Listening history cleared'); })])];

// ---------- Weather and alerts ----------
// The place: search a city, or go back to "near me".
function place() {
  const box = document.createElement('div');
  box.className = 'wx-pick';
  const label = document.createElement('div');
  label.className = 'choice-row';
  const now = Object.assign(document.createElement('span'), { className: 'hint' });
  label.append(Object.assign(document.createElement('span'), { textContent: 'Weather for' }), now);
  const input = document.createElement('input');
  input.className = 'pl-filter wx-search';
  input.type = 'search';
  input.placeholder = 'Search a city';
  input.setAttribute('aria-label', 'Search a city for the weather');
  input.spellcheck = false;
  const results = document.createElement('div');
  results.className = 'wx-results';
  const button = (text, run) => Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick: run });
  const go = async (p) => { await pickPlace(p); input.value = ''; results.replaceChildren(); changed(box); };
  input.onkeydown = async (e) => {
    e.stopPropagation();
    if (e.key !== 'Enter' || !input.value.trim()) return;
    try {
      const list = await invoke('weather_place', { query: input.value.trim() });
      if (!list.length) { results.innerHTML = '<div class="hint wx-none">No places found</div>'; return; }
      results.replaceChildren(...list.map((p) => button(p.name, () => go(p))));
    } catch (err) { toast(String(err)); }
  };
  const near = button('Use my location', async () => {
    try { await go({ ...(await invoke('weather_locate')), auto: true }); } catch (err) { toast(String(err)); }
  });
  box.sync = () => { now.textContent = placeText(); near.hidden = !wxPlace || Boolean(wxPlace.auto); };
  box.sync();
  box.append(label, input, results, near);
  return [group('', [box], 'The Weather page, the morning card, sky alerts and World all use this place.')];
}
const placeText = () => (wxPlace ? `${wxPlace.name}${wxPlace.auto ? ' (near you)' : ''}` : 'Near you');
const morning = () => [group('', [...extras('weather/morning'), action('Show the morning card', 'Show it now', () => showDaily())])];

// ---------- Gaming ----------
const dullGame = () => showWhen(describe(sw('Dull while gaming', () => dullGaming, (on) => { setDullGamingState(on); save('dullGaming', on); applyDull(); }), 'Switches to Dull mode while a game runs.'), () => !dull);
const playing = () => [group('', [dullGame(), ...extras('gaming/playing')])];
const moods = () => [group('', extras('gaming/moods')), moodsCard((...rows) => group('Per game', rows))];
function notGames(ctx) {
  const names = notGamesList();
  if (!names.length) return [note('None yet. Right-click the last-played card on the Launcher page when it shows an app that isn’t a game.')];
  return names.map((n) => {
    const row = value(n, '');
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'gm-x', title: 'Count it as a game again', innerHTML: svg('<path d="M6 6l12 12M18 6L6 18"/>', 14) });
    b.setAttribute('aria-label', `Count ${n} as a game again`);
    b.onclick = () => { forgetNotGame(n); ctx.redraw(); };
    row.querySelector('.set-val').replaceWith(b);
    return row;
  });
}
const playTime = (ctx) => [
  group('Play time', [...extras('gaming/time'), action('Play time', 'Clear', () => { playClear(); cleared('Gaming', 'Play time cleared'); })], 'Kept only on this PC. The Launcher page can sort by it, and My page and the dashboard have a Play time card.'),
  group('Apps that aren’t games', notGames(ctx)),
];

// ---------- General ----------
const onTop = () => describe(sw('Keep on top', () => pinned, setPinned), 'Aster stays above other windows. Same as the pin in the top bar, or press T.');
const atLogin = () => sw('Open at login', () => autostart, setAutostart);
function general() {
  const placed = new Set(Object.values(EXTRAS).flat());
  const more = extraKeys().filter((k) => !placed.has(k));
  return [
    group('Window', [
      onTop(),
      action('Full screen', () => (fullscreen ? 'Leave full screen' : 'Enter full screen'), () => setFullscreen(!fullscreen), 'Fills the screen Aster is on. Press F11, or Esc to leave.'),
      describe(sw('Lock position and size', () => locked, setLocked), 'The window can’t be dragged or resized.'),
      atLogin(),
      action('Set-up page', 'Show it', () => showSetup(), 'The settings most people pick first, on one sheet.'),
    ]),
    group('Sounds', extras('general')),
    ...(more.length ? [group('More', extraRows(more))] : []),
  ];
}

// ---------- Shortcuts and devices ----------
const KEYS = [['Search', 'Ctrl+K'], ['Play or pause', 'Space'], ['Song info', 'I'], ['Switch pages', '1 to 9'], ['Dull mode', 'D'], ['Keep on top', 'T'], ['Full screen', 'F11'], ['Dashboard', 'M'], ['All shortcuts', '?']];

export const TOPIC_ROWS = {
  'look/style': look,
  'look/colours': colours,
  'look/night': night,
  'background/weather': withPreview(plain('background/weather')),
  'background/stars': withPreview(plain('background/stars')),
  'background/glow': withPreview(glow),
  'music/layout': () => [group('', layoutSettingsRows(ui))],
  'music/visualizer': visualizer,
  'music/effects': plain('music/effects'),
  'music/playback': playback,
  'music/ignored': ignoring,
  'music/spotify': account,
  'music/details': () => [group('', [...extras('music/details'),
    action('Songs looked up', 'Clear now', () => { detailsClear().then(() => cleared('Song details', 'Song details cleared'), console.error); })])],
  'music/history': history,
  'clock/face': () => [group('', clockSettingsRows(ui))],
  'clock/focus': () => [group('', focusSettingsRows(ui))],
  'clock/sleep': () => [group('', [sleepSettingsRow()], 'Also on the moon button by the volume. It stops if Aster closes.')],
  'clock/wake': () => [group('', wakeSettingsRows({ sw }), 'Aster needs to be running, and the PC awake, at that time. If nothing is playing, it presses play on the music app Windows last used.')],
  'pages/sidebar': sidebarGroups,
  'pages/dashboard': (ctx) => [group('', [...dashSettingsRows({ ...ui, signal: ctx.signal }), ...extras('pages/dashboard')])],
  'weather/place': place,
  'weather/morning': morning,
  'weather/sky': plain('weather/sky'),
  'weather/planes': plain('weather/planes'),
  'gaming/playing': playing,
  'gaming/ticker': plain('gaming/ticker'),
  'gaming/moods': moods,
  'gaming/time': playTime,
  pc: (ctx) => [...pcSettingsGroups(group, { ...ui, signal: ctx.signal }, () => extras('pc')),
    group('Averages', [...extras('pc/averages'), action('Averages so far', 'Clear', () => { averagesClear().then(() => cleared('PC stats', 'PC averages cleared'), console.error); })])],
  general,
  'devices/keys': () => [group('', KEYS.map(([what, key]) => value(what, key)), 'Number keys follow the sidebar’s order. Settings is always 9.')],
  'devices/global': (ctx) => [globalKeysGroup(group, ctx.redraw)],
  'devices/controllers': (ctx) => [controlGroup(group, ctx.redraw)],
  'devices/phone': (ctx) => linkSettingsGroups(group, ui, ctx.redraw),
  'devices/plugins': (ctx) => pluginsGroups(group, ctx.redraw),
  'about/version': versionGroups,
  'about/backup': backupGroups,
  'about/privacy': privacyGroups,
  'about/sources': sourceGroups,
  'about/test': (ctx) => debugGroups(group, ui, ctx.redraw, ctx.signal),
};

/** The set-up page's rows (setup-page.js): the same ones, a few from here and there. */
export function setupGroups(ctx) {
  const [style0] = look();
  style0.prepend(Object.assign(document.createElement('h4'), { className: 'set-gt', textContent: 'Look' }));
  return [
    style0,
    group('Music', [
      describe(vizSwitch(), 'Light around the cover that moves with the music.'),
      spotify.connected ? null : action('Spotify', 'Connect', () => { ctx.close(); openSetup(); }, 'Optional, for up next, likes and sharper covers.'),
    ]),
    group('Apps the player ignores', ignoreRows(ctx)),
    group('Window and sounds', [atLogin(), onTop(), ...extraRows(['sounds']), dullGame()]),
  ];
}

export const NOW = {
  'look/style': () => `${named(STYLES, style)}, ${theme}${dull ? ', Dull mode' : ''}`,
  'look/colours': () => (isCore() ? 'Background, highlights, cards and text' : 'The machine’s plastic, screens and lights'),
  'look/night': () => (nightDim ? `${hourText(nightFrom)} to ${hourText(nightTo)}` : 'Off'),
  'background/weather': () => count('background/weather'),
  'background/stars': () => count('background/stars'),
  'background/glow': () => (dull ? 'Off in Dull mode' : breathOn ? 'Breathing' : 'Still'),
  'music/layout': () => named(LAYOUT_NAMES, layout),
  'music/visualizer': () => (vizOn ? (isCore() ? named(VIZ, vizStyle) : named(DISPLAYS, display())) : 'Off'),
  'music/effects': () => count('music/effects'),
  'music/playback': () => (mediaKeys ? 'Media keys go to Aster' : 'Media keys and scrolling'),
  'music/ignored': ignoredNow,
  'music/spotify': () => (spotify.connected ? 'Connected' : 'Not connected'),
  'music/details': () => (extra('songDetails') ? `As songs play, kept ${extra('songKeep')} day${extra('songKeep') === 1 ? '' : 's'}` : 'When you turn the cover over'),
  'music/history': () => onOff(extra('listenOn')),
  'clock/face': () => `${named(FACES, clockPrefs().face)}, ${clockPrefs().hours}-hour`,
  'clock/focus': () => `${localStorage.getItem('focusLen') || 25} minutes`,
  'clock/sleep': () => (sleepKey() === 'off' ? 'Off' : sleepKey() === 'end' ? 'At the end of the song' : 'Running'),
  'clock/wake': () => wakeSet(),
  'pages/sidebar': () => 'Order, and which ones show',
  'pages/dashboard': () => LAYOUTS[dashLayout()].label,
  'weather/place': placeText,
  'weather/morning': () => onOff(extra('dailyOn')),
  'weather/sky': () => (extra('skyOn') ? count('weather/sky') : 'Off'),
  'weather/planes': () => onOff(extra('ovOn')),
  'gaming/playing': () => (dullGaming ? 'Dull mode while a game runs' : 'Aster looks as usual'),
  'gaming/ticker': () => onOff(extra('ticker')),
  'gaming/moods': () => onOff(extra('autoMoods')),
  'gaming/time': () => (extra('playOn') ? 'Kept on this PC' : 'Off'),
  'devices/global': () => 'Keys that work in every app',
  'devices/controllers': () => (controlOn() ? 'On' : 'Off'),
  'devices/phone': () => (!link.installed ? 'Not installed' : onOff(link.on)),
  'devices/plugins': () => 'Cards made by other people',
  'about/version': () => `Version ${APP_VERSION || '–'}`,
  'about/test': () => (testingWeather() || debugNow().moon ? 'Test sky showing' : 'Window size, weather and moons'),
};
