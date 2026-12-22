// Settings › About: the version, updates, back up and share, where Aster's data comes from
// and what it keeps.
import appIcon from '../src-tauri/icons/128x128.png';
import { invoke } from '@tauri-apps/api/core';
import { seasonPreview, seasonPreviewAllowed, setSeasonPreview } from './seasons.js';
import { group, sw } from './set-ui.js';
import { settingsCodeGroup } from './settings-code.js';
import { APP_VERSION, appName } from './state.js';
import { autoUpdate, checkForUpdate, found, installUpdate, installing, onUpdateChange, setAutoUpdate, updateProgress } from './updates.js';
import { esc, toast } from './util.js';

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
export function aboutGroups({ signal }) {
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
  if (seasonPreviewAllowed()) out.splice(2, 0, seasonPreviewGroup());
  return out;
}

// Sunrise builds only: pretend it's another date and time, to check every season's touches.
// Kept until Aster closes (sessionStorage), and never shown in everyday Aster.
function seasonPreviewGroup() {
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
