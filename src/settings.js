// The Settings page, its About card and the media-keys switch.
import appIcon from '../src-tauri/icons/128x128.png';
import { invoke } from '@tauri-apps/api/core';
import { autoUpdate, checkForUpdate, found, installUpdate, installing, onUpdateChange, setAutoUpdate, updateProgress } from './updates.js';
import { extrasRows } from './extras.js';
import { moodsCard } from './gaming.js';
import { esc, toast } from './util.js';
import { pickPlace, wxPlace } from './weather.js';
import { register as registerKey, unregister as unregisterKey } from '@tauri-apps/plugin-global-shortcut';
import { focusSettingsRows } from './focus.js';
import { themeSettingsRows } from './themes.js';
import { play } from './sounds.js';
import { skySettingsCards } from './sky-settings.js';
import './spotify.js'; // runs before this module (load order: see main.js)
import { APP_VERSION, appName, breathOn, dull, dullGaming, theme, locked, nightDim, nightFrom, nightTo, setBreathOnState, setDullGamingState, setNightFromState, setNightToState, setVizGradientState, setVizStyleState, snap, spotify, vizGradient, vizIntensity, vizOn, vizStyle } from './state.js';
import { calm, el } from './dom.js';
import { send, setWheelVolState, wheelVol } from './player.js';
import { disconnectSpotify, openSetup } from './spotify.js';
import { setVizIntensity, setVizOn, vizUpdate } from './visualizer.js';
import { applyDull, autostart, nightCheck, setAutostart, setDull, setLocked, setNightDim, setTheme } from './window.js';

// ---------- Settings page ----------
// Every switch that used to sit under the source menu.
export function renderSettings() {
  const acct = document.createElement('button');
  acct.type = 'button';
  acct.textContent = spotify.connected ? 'Disconnect Spotify account' : 'Connect Spotify';
  if (spotify.connected) acct.className = "menu-quiet"; // an account action, set apart from the settings
  acct.onclick = () => { spotify.connected ? disconnectSpotify() : openSetup(); };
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
  const vizBtn = sw('Visualizer', () => vizOn, (on) => setVizOn(on));
  const breathBtn = sw('Breathing light', () => breathOn, (on) => { setBreathOnState(on); localStorage.setItem('breath', on ? '1' : '0'); vizUpdate(); });
  breathBtn.title = 'The glow behind the player slowly breathes while music plays';
  const gradBtn = sw('Gradient colours', () => vizGradient, (on) => { setVizGradientState(on); localStorage.setItem('vizGrad', on ? '1' : '0'); });
  // Bars or wave: a two-way choice
  const styleBtn = document.createElement('button');
  styleBtn.type = 'button';
  styleBtn.className = 'choice-item';
  const styleLabel = () => `<span>Visualizer style</span><span class="seg" aria-hidden="true"><span class="${vizStyle === 'bars' ? 'on' : ''}">Bars</span><span class="${vizStyle === 'wave' ? 'on' : ''}">Wave</span></span>`;
  styleBtn.innerHTML = styleLabel();
  styleBtn.setAttribute('aria-label', `Visualizer style: ${vizStyle}. Click to switch`);
  styleBtn.onclick = () => {
    setVizStyleState(vizStyle === 'bars' ? 'wave' : 'bars');
    localStorage.setItem('vizStyle', vizStyle);
    styleBtn.innerHTML = styleLabel();
    styleBtn.setAttribute('aria-label', `Visualizer style: ${vizStyle}. Click to switch`);
  };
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

  const lockBtn = sw('Lock position and size', () => locked, (on) => setLocked(on));
  const loginBtn = sw('Open at login', () => autostart, (on) => setAutostart(on));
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
  const keys = document.createElement('div');
  keys.className = 'set-keys';
  for (const [k, t] of [['Ctrl+K', 'Search'], ['Space', 'Play or pause'], ['I', 'Song info'], ['D', 'Dull mode'], ['1–9', 'Switch pages'], ['?', 'All shortcuts']]) {
    keys.append(Object.assign(document.createElement('kbd'), { textContent: k }), Object.assign(document.createElement('span'), { textContent: t }));
  }
  const themeRow = choice('Theme', [['dark', 'Dark'], ['light', 'Light']], () => theme, (t) => setTheme(t));
  themeRow.title = 'Dark: the cards take the side menu\'s dark glass. Light: the side menu takes the cards\' light glass';
  const dullBtn = sw('Dull mode', () => dull, (on) => setDull(on));
  dullBtn.title = 'No background colours and no glow: a quiet, plain look';
  const dullGameBtn = sw('Dull while gaming', () => dullGaming, (on) => { setDullGamingState(on); localStorage.setItem('dullGaming', on ? '1' : '0'); applyDull(); });
  dullGameBtn.title = 'Switch to Dull mode by itself while a game is running';
  dullGameBtn.hidden = dull;
  dullBtn.addEventListener('click', () => { dullGameBtn.hidden = dull; });
  breathBtn.hidden = dull;
  dullBtn.addEventListener('click', () => { breathBtn.hidden = dull; });
  const card = (title, icon, ...kids) => {
    const c = document.createElement('section');
    c.className = 'set-card';
    c.innerHTML = `<h3 class="set-h"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>${title}</h3>`;
    c.append(...kids);
    return c;
  };
  // Playback: media keys and scrolling for volume
  const mediaBtn = sw('Media keys control Aster', () => mediaKeys, (on) => setMediaKeys(on));
  mediaBtn.title = 'Only needed if your media keys don’t already work. Play, pause, next and previous go to the player Aster shows, even when another app has focus (browser videos too)';
  const wheelBtn = sw('Scroll on the player for volume', () => wheelVol, (on) => { setWheelVolState(on); localStorage.setItem('wheelVol', on ? '1' : '0'); });
  el.settings.replaceChildren(
    card('Look', '<circle cx="12" cy="12" r="4"/><path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21M5.6 5.6l1 1M17.4 17.4l1 1M5.6 18.4l1-1M17.4 6.6l1-1"/>', themeRow, dullBtn, dullGameBtn, breathBtn, dimBtn, hoursRow),
    card('Playback', '<path d="M5 4l10 8-10 8zM19 5v14"/>', mediaBtn, wheelBtn),
    card('Visualizer', '<path d="M4 14v4M8 10v8M12 6v12M16 10v8M20 13v5"/>', vizBtn, styleBtn, intRow, gradBtn),
    card('Weather', '<path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11 3.5 3.5 0 0 0 7 18z"/>', wxRow),
    card('Window', '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/>', lockBtn, loginBtn),
    card('Spotify', '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5c3-1 6.5-.7 9 .8M8 12.6c2.5-.7 5.3-.4 7.4.8M8.6 15.4c2-.5 4-.3 5.6.6"/>', acct),
    card('Focus', '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>', ...focusSettingsRows({ sw, choice })),
    card('Extras', '<path d="M12 3l2.2 5.3L20 9l-4.4 3.8L17 19l-5-3-5 3 1.4-6.2L4 9l5.8-.7z"/>', ...extrasRows(sw), ...themeSettingsRows({ choice })),
    ...skySettingsCards(card),
    moodsCard(card),
    card('Keyboard', '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>', keys),
    aboutCard(card, sw),
  );
}

// ---------- Settings › About ----------
// The version, updates, where Aster's data comes from and what it keeps.
// Each licence's credit (SOURCES.md lists the terms). Every source here allows
// Aster to be sold or shared; add new ones only if theirs do too.
const CREDITS = [
  ['Weather', 'MET Norway, CC BY 4.0', 'met'],
  ['Weather licence', 'creativecommons.org/licenses/by/4.0', 'ccby'],
  ['Place search', '© OpenStreetMap contributors, ODbL', 'osm'],
  ['Song facts', 'MusicBrainz and ReccoBeats', 'musicbrainz'],
  ['Album covers', 'Cover Art Archive', 'caa'],
  ['Account, queue and likes', 'Spotify Web API', 'spotify'],
  ['Space photo', 'NASA', 'nasa'],
  ['Earthquakes', 'USGS', 'usgs'],
  ['Storms', 'National Hurricane Center', 'nhc'],
  ['Aurora forecast', 'NOAA Space Weather Prediction Center', 'swpc'],
  ['Launches', 'The Space Devs', 'll2'],
  ['Space station', 'CelesTrak', 'celestrak'],
  ['Planes and routes', '© adsb.lol, ODbL', 'adsblol'],
  ['Route data', 'Virtual Radar Server standing data, CC0', 'vrs'],
  ['Maps', '© OpenStreetMap contributors', 'osm'],
];
let updateMsg = '';
function aboutCard(card, sw) {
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
    if (!status.isConnected && status.dataset.drawn) { stop(); return; }
    status.dataset.drawn = '1';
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
  const stop = onUpdateChange(show);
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
    + 'It asks the services above only for what a page shows (your weather place, the song playing for song info), and only while that page is open. '
    + 'A connected Spotify account talks to Spotify directly, and its sign-in is stored on this PC. '
    + 'To look for updates, Aster downloads a small file from its GitHub releases when it starts and twice a day; it sends nothing about you.';
  const repo = document.createElement('button');
  repo.type = 'button';
  repo.className = 'about-link';
  repo.textContent = 'Aster on GitHub';
  repo.onclick = () => invoke('about_open', { what: 'repo' }).catch((e) => toast(String(e)));
  const auto = sw('Update automatically', () => autoUpdate, (on) => setAutoUpdate(on));
  auto.title = 'When Aster starts and a new version is out, install it right away. Updates found later wait for you to click them.';
  const c = card('About', '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', top, status, auto,
    Object.assign(document.createElement('h4'), { className: 'about-h', textContent: 'Data from' }), credits,
    Object.assign(document.createElement('h4'), { className: 'about-h', textContent: 'Privacy' }), privacy, repo);
  c.classList.add('set-card-about');
  return c;
}

// ---------- Media keys ----------
// While the switch is on, Aster takes the keyboard's play/pause, next and previous keys
// (even when another app has focus) and sends them to the player it shows, so they always
// match what you see. Off, Windows handles them as usual.
const MEDIA_KEYS = { MediaPlayPause: () => el.play.click(), MediaTrackNext: () => send({ type: 'next' }), MediaTrackPrevious: () => send({ type: 'previous' }) };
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

// Search entries for Settings: open the page and bring that card into view.
export function showSetting(title) {
  requestAnimationFrame(() => {
    const h = [...el.settings.querySelectorAll('.set-h')].find((x) => x.textContent.trim() === title);
    const c = h?.closest('.set-card');
    if (!c) return;
    c.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
    c.classList.remove('set-flash');
    void c.offsetWidth;
    c.classList.add('set-flash');
  });
}

