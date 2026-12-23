// What each category in Settings holds. settings.js calls PANES[id](ctx) only when a category
// is opened (or something is typed in the search box), so opening Settings builds one page of
// rows, not all of them.
//
// ctx: redraw() draws Settings again, redrawIfShown() the same unless it's closed,
// redrawIfOn(id) the same while that category is chosen, signal ends when it is drawn again, onDull(fn) runs fn when the Dull mode switch here changes.
import { invoke } from '@tauri-apps/api/core';
import { clockSettingsRows } from './desk-clock.js';
import { controlGroup } from './control.js';
import { showDaily } from './daily.js';
import { debugGroups } from './debug-settings.js';
import { extraKeys, extrasRows } from './extras.js';
import { focusSettingsRows } from './focus.js';
import { moodsCard } from './gaming.js';
import { forgetNotGame, notGamesList } from './launcher.js';
import { layoutSettingsRows } from './layouts.js';
import { linkSettingsGroups } from './link-settings.js';
import { listenClear } from './listening.js';
import { mediaKeys, setMediaKeys } from './media-keys.js';
import { notice } from './notice.js';
import { dashSettingsRows, pcSettingsGroups } from './pcsettings.js';
import { playClear } from './playtime.js';
import { setWheelVolState, wheelVol } from './player.js';
import { pluginsGroups } from './plugins-settings.js';
import { aboutGroups } from './set-about.js';
import { sidebarGroups } from './set-sidebar.js';
import { action, choice, desc, group, svg, sw, value } from './set-ui.js';
import { globalKeysGroup } from './shortcuts.js';
import { livePreviewRows } from './sky-preview.js';
import { sleepSettingsRow } from './sleep.js';
import { moodForget } from './song-mood.js';
import { disconnectSpotify, openSetup } from './spotify.js';
import { breathOn, dull, dullGaming, locked, nightDim, nightFrom, nightTo, setBreathOnState, setDullGamingState, setNightFromState, setNightToState, setVizGradientState, setVizStyleState, spotify, theme, vizGradient, vizIntensity, vizOn, vizStyle } from './state.js';
import { DISPLAYS, display, setDisplay } from './retro-viz.js';
import { isCore } from './style.js';
import { retroColourRows, retroThemeRows, styleRow, wearRow } from './style-settings.js';
import { themeEditorRows } from './theme-editor.js';
import { themeSettingsRows } from './themes.js';
import { esc, toast } from './util.js';
import { setVizIntensity, setVizOn, vizUpdate } from './visualizer.js';
import { wakeSettingsRows } from './wake.js';
import { pickPlace, wxPlace } from './weather.js';
import { applyDull, autostart, fullscreen, nightCheck, pinned, setAutostart, setDull, setFullscreen, setLocked, setNightDim, setPinned, setTheme } from './window.js';
import './star-pause.js';

const ui = { sw, choice, action };

// Where each optional touch from the shared Extras store goes. Any not named here lands in
// General › More, so a new one is never lost.
const EXTRAS = {
  dashboard: ['miniHideMain'],
  sounds: ['sounds', 'soundVol', 'welcomeSound'],
  colour: ['smoothChange'],
  glow: ['beatAura'],
  weatherSky: ['livingBg', 'livingWx', 'skyDay', 'skyWind', 'skyStorm', 'skyFrost'],
  stars: ['railStars', 'starsPause', 'realStars', 'realMoon', 'meteorNights', 'auroraSky', 'eclipseMarks'],
  music: ['coverMotion', 'songMood'],
  morning: ['dailyOn', 'dailyHour'],
  sky: ['ovOn', 'ovRadius', 'skyOn', 'skyStation', 'skyMeteors', 'skyAurora', 'alertsGaming'],
  listening: ['listenOn', 'heatWeeks'],
  playing: ['gameEffects', 'autoMoods', 'moodGlow'],
  ticker: ['ticker', 'tickerWhen', 'tickerEdge', 'tickerSide', 'tickerSize', 'tickerBg', 'tickerSong', 'tickerTemps', 'tickerClock'],
  playTime: ['playOn'],
  sensors: ['hotWarn'],
};
const extras = (ctx, place) => extrasRows(sw, EXTRAS[place], ctx.signal);
const save = (key, on) => localStorage.setItem(key, on ? '1' : '0');
const cleared = (label, title) => notice({ id: 'cleared', kind: 'sun', label, title, ms: 4000 });
const note = (text) => Object.assign(document.createElement('p'), { className: 'set-note', textContent: text });

// ---------- General ----------
function general(ctx) {
  const placed = new Set(Object.values(EXTRAS).flat());
  const more = extraKeys().filter((k) => !placed.has(k));
  return [
    group('Window', [
      desc(sw('Keep on top', () => pinned, (on) => setPinned(on)), 'Aster stays above other windows. Same as the pin in the top bar, or press T.'),
      action('Full screen', fullscreen ? 'Leave full screen' : 'Enter full screen', () => setFullscreen(!fullscreen), 'Fills the screen Aster is on. Press F11, or Esc to leave.'),
      desc(sw('Lock position and size', () => locked, (on) => setLocked(on)), 'The window can’t be dragged or resized.'),
      sw('Open at login', () => autostart, (on) => setAutostart(on)),
    ]),
    group('Dashboard', [...dashSettingsRows({ ...ui, signal: ctx.signal }), ...extras(ctx, 'dashboard')]),
    group('Playback', [
      desc(sw('Media keys control Aster', () => mediaKeys, (on) => setMediaKeys(on)), 'Only needed if your media keys don’t already work. They then go to the player Aster shows, even from other apps.'),
      sw('Scroll on the player for volume', () => wheelVol, (on) => { setWheelVolState(on); save('wheelVol', on); }),
    ]),
    group('Sounds', extras(ctx, 'sounds')),
    ...(more.length ? [group('More', extrasRows(sw, more, ctx.signal))] : []),
  ];
}

// ---------- Appearance ----------
function hourSelect(get, set, label) {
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
}
function nightRows() {
  const hours = document.createElement('div');
  hours.className = 'choice-row hours-row';
  hours.hidden = !nightDim;
  const word = (t) => Object.assign(document.createElement('span'), { textContent: t });
  hours.append(
    word('From'), hourSelect(() => nightFrom, (v) => { setNightFromState(v); localStorage.setItem('nightFrom', String(v)); }, 'Dim from'),
    word('to'), hourSelect(() => nightTo, (v) => { setNightToState(v); localStorage.setItem('nightTo', String(v)); }, 'Dim until'),
  );
  return [sw('Dim at night', () => nightDim, (on) => { setNightDim(on); hours.hidden = !on; }), hours];
}

function appearance(ctx) {
  const core = isCore();
  const themeRow = desc(choice('Theme', [['dark', 'Dark'], ['light', 'Light']], () => theme, (t) => { setTheme(t); if (!core) ctx.redraw(); }), core ? 'Either way the sidebar and the cards match.' : 'Dark plastic with glowing screens, or pale plastic with lit ones.');
  const dullBtn = desc(sw('Dull mode', () => dull, (on) => { setDull(on); ctx.dullChanged(); }), core ? 'No page colours, no album wash and no glow. Press D.' : 'The lights go off: dim screens, plain keys and stripes, and no glow. Press D.');
  const look = group('Look', [styleRow(ui, ctx.redraw), themeRow, ...(core ? [] : [wearRow(ui)]), dullBtn]);
  // The sky, the album's light and the colours from the cover are Aster Core's own.
  if (!core) {
    return [
      look,
      group('Retromorphism colours', retroThemeRows(ctx.redraw)),
      group('Colour by colour', retroColourRows(ui, ctx.redraw)),
      group('Layout', layoutSettingsRows(ui)),
      group('Clock', clockSettingsRows(ui)),
      group('Text', themeEditorRows(ui)),
      group('Night', nightRows()),
    ];
  }
  const breath = desc(sw('Breathing light', () => breathOn, (on) => { setBreathOnState(on); save('breath', on); vizUpdate(); }), 'The glow behind the player slowly breathes while music plays.');
  const [source, preset, when, hint] = themeSettingsRows({ choice });
  ctx.onDull(() => { breath.hidden = dull; }); // nothing to show in Dull mode
  return [
    look,
    group('', livePreviewRows({ sw })),
    group('Layout', layoutSettingsRows(ui)),
    group('Clock', clockSettingsRows(ui)),
    group('Background colour', [source, preset, when, hint, ...extras(ctx, 'colour')]),
    group('Theme editor', themeEditorRows(ui)),
    group('Glow', [breath, ...extras(ctx, 'glow')]),
    group('Night', nightRows()),
    group('Background and weather', extras(ctx, 'weatherSky')),
    group('Stars and sky', extras(ctx, 'stars')),
    group('Music', extras(ctx, 'music')),
  ];
}

// ---------- Visualizer ----------
function visualizer() {
  if (!isCore()) {
    return [group('Visualizer', [
      sw('Visualizer', () => vizOn, (on) => setVizOn(on)),
      desc(choice('Display', DISPLAYS, display, setDisplay), 'A strip of the main screen that moves with the music: columns of lights, two needles, or a bright line. Clicking it on the Music page shows the next one.'),
    ])];
  }
  const style = choice('Visualizer style', [['bars', 'Bars'], ['wave', 'Wave'], ['rings', 'Rings'], ['dust', 'Dust'], ['aurora', 'Aurora'], ['constellation', 'Constellation']], () => vizStyle,
    (v) => { setVizStyleState(v); localStorage.setItem('vizStyle', v); });
  style.classList.add('lay-pick', 'viz-pick'); // the label on its own line, the six styles in rows under it
  desc(style, 'Rings pulse out from the cover with the beat; Dust is drifting grains that glint now and then; Aurora is a slow curtain of light under faint stars; Constellation is a field of floating stars that joins up with the bass.');
  return [group('Visualizer', [
    sw('Visualizer', () => vizOn, (on) => setVizOn(on)),
    style,
    choice('Intensity', [['subtle', 'Subtle'], ['normal', 'Normal'], ['bold', 'Bold']], () => vizIntensity, (v) => setVizIntensity(v)),
    sw('Gradient colours', () => vizGradient, (on) => { setVizGradientState(on); save('vizGrad', on); }),
  ])];
}

// ---------- Weather ----------
// The place: search a city, or go back to "near me".
function weather(ctx) {
  const box = document.createElement('div');
  box.className = 'wx-pick';
  const label = document.createElement('div');
  label.className = 'choice-row';
  label.innerHTML = `<span>Weather for</span><span class="hint">${wxPlace ? `${esc(wxPlace.name)}${wxPlace.auto ? ' (near you)' : ''}` : 'Near you'}</span>`;
  const input = document.createElement('input');
  input.className = 'pl-filter wx-search';
  input.type = 'search';
  input.placeholder = 'Search a city';
  input.setAttribute('aria-label', 'Search a city for the weather');
  input.spellcheck = false;
  const results = document.createElement('div');
  results.className = 'wx-results';
  const button = (text, run) => Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick: run });
  const go = async (place) => { await pickPlace(place); ctx.redraw(); };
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
  near.hidden = !wxPlace || wxPlace.auto;
  box.append(label, input, results, near);
  return [group('Place', [box])];
}

// ---------- Today and listening ----------
function today(ctx) {
  const clear = action('Listening history', 'Clear', () => { listenClear(); moodForget(); cleared('Listening', 'Listening history cleared'); });
  return [
    group('Today', [...extras(ctx, 'morning'), action('Show the morning card', 'Show it now', () => showDaily()), ...extras(ctx, 'sky')]),
    group('Listening', [...extras(ctx, 'listening'), clear]),
    group('Sleep timer', [sleepSettingsRow()], 'Also on the moon button by the volume. It stops if Aster closes.'),
    group('Wake-up', wakeSettingsRows({ sw }), 'Aster needs to be running, and the PC awake, at that time. If nothing is playing, it presses play on the music app Windows last used.'),
  ];
}

// ---------- Gaming ----------
function notGames(ctx) {
  const names = notGamesList();
  if (!names.length) return [note('None yet. Right-click the last-played card on the Launcher page when it shows an app that isn’t a game.')];
  return names.map((n) => {
    const row = value(n, '');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'gm-x';
    b.title = 'Count it as a game again';
    b.setAttribute('aria-label', `Count ${n} as a game again`);
    b.innerHTML = svg('<path d="M6 6l12 12M18 6L6 18"/>', 14);
    b.onclick = () => { forgetNotGame(n); ctx.redraw(); };
    row.querySelector('.set-val').replaceWith(b);
    return row;
  });
}
function gaming(ctx) {
  const dullGame = desc(sw('Dull while gaming', () => dullGaming, (on) => { setDullGamingState(on); save('dullGaming', on); applyDull(); }), 'Switches to Dull mode while a game runs.');
  ctx.onDull(() => { dullGame.hidden = dull; });
  const clear = action('Play time', 'Clear', () => { playClear(); cleared('Gaming', 'Play time cleared'); });
  return [
    group('While you play', [dullGame, ...extras(ctx, 'playing')]),
    group('Overlay ticker', extras(ctx, 'ticker')),
    moodsCard((_title, _icon, ...rows) => group('Per game', rows)),
    group('Play time', [...extras(ctx, 'playTime'), clear], 'Kept only on this PC. The Games page can sort by it, and My page and the dashboard have a Play time card.'),
    group('Apps that aren’t games', notGames(ctx)),
  ];
}

// ---------- The rest ----------
function spotifyPane() {
  return [group('Account', [spotify.connected
    ? action('Spotify account', 'Disconnect', () => disconnectSpotify(), 'Up next, likes and sharper album covers come from your account.')
    : action('Spotify account', 'Connect', () => openSetup(), 'Connect for up next, likes and sharper album covers.')])];
}
function keyboard(ctx) {
  const keys = [['Search', 'Ctrl+K'], ['Play or pause', 'Space'], ['Song info', 'I'], ['Switch pages', '1 to 9'], ['Dull mode', 'D'], ['Keep on top', 'T'], ['Full screen', 'F11'], ['Dashboard', 'M'], ['All shortcuts', '?']];
  return [
    group('Shortcuts', keys.map(([what, key]) => value(what, key)), 'Number keys follow the sidebar’s order. Settings is always 9.'),
    globalKeysGroup(group, ctx.redrawIfShown),
    controlGroup(group, ctx.redrawIfShown),
  ];
}

export const PANES = {
  general,
  appearance,
  sidebar: sidebarGroups,
  visualizer,
  weather,
  today,
  focus: () => [group('Focus timer', focusSettingsRows(ui))],
  gaming,
  pc: (ctx) => pcSettingsGroups(group, { ...ui, signal: ctx.signal }, () => extras(ctx, 'sensors')),
  spotify: spotifyPane,
  keyboard,
  plugins: (ctx) => pluginsGroups(group, ctx.redrawIfShown),
  network: (ctx) => linkSettingsGroups(group, ui, () => ctx.redrawIfOn('network')),
  about: aboutGroups,
  debug: (ctx) => debugGroups(group, ui, ctx.redraw),
};
