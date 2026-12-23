// Living background and the sidebar's weather (rain and snow). Plain CSS layers moved
// only with transform/opacity, re-checked once a minute, and switched off while
// gaming (unless 'Keep effects during games' is on), in Dull mode, or when the window is hidden.
import { registerExtra, extra } from './extras.js';
import { skyWeather, weatherCheck, weatherNow, wxOf } from './weather.js';
import { showAllWeather } from './debug.js';
import { isGaming } from './launcher.js';
import { setFalling } from './falling.js';
import { TILES, rain, skyTiles } from './sky-tiles.js';
import { addStars, starsUpdate } from './star-field.js';
import { applySkyLook, skyLook } from './sky-day.js';
import { skyNightUpdate, skyPlace } from './sky-night.js';
import { skyWxUpdate } from './sky-wx.js';
import { isCore } from './style.js';

registerExtra({ key: 'livingBg', label: 'Living background', def: true,
  hint: 'The backdrop follows the sky outside: warm at sunrise and sunset, deep blue at night, rain or snow when it is falling' });
registerExtra({ key: 'livingWx', label: 'Show rain and snow', def: true, parent: 'livingBg',
  hint: 'Soft falling rain or snow behind the pages and down the sidebar when it is raining or snowing where you are' });
registerExtra({ key: 'skyDay', label: 'Real-time sky', def: false, parent: 'livingBg',
  hint: 'The background moves smoothly through the whole day from the real sun where you are: dawn, morning, midday, golden hour, dusk, blue hour and night, with a soft glow on the side the sun is on' });
registerExtra({ key: 'railStars', label: 'Stars on the sidebar', def: true,
  hint: 'A few faint stars that twinkle and drift slowly down the sidebar' });
registerExtra({ key: 'gameEffects', label: 'Keep effects during games', def: false,
  hint: 'Aster normally goes quiet while a game or full-screen app runs, to leave your PC its full speed. Turn this on to keep the stars, snow, rain and moving background' });

const app = document.getElementById('app');
const ambient = app.querySelector('.ambient');
const sky = document.createElement('div');
sky.className = 'sky-tint';
sky.setAttribute('aria-hidden', 'true');
sky.innerHTML = '<i class="sky-fall"></i><i class="sky-storm"></i>';
ambient.insertBefore(sky, ambient.querySelector('.album-light'));
const railFall = document.createElement('div');
railFall.className = 'rail-fall';
railFall.setAttribute('aria-hidden', 'true');
railFall.innerHTML = '<i></i>';
app.append(railFall);

// Faint stars behind the Music page and, on a switch, down the sidebar (star-field.js draws them)
const starHost = (cls, place, put) => {
  const d = document.createElement('div');
  d.className = cls;
  d.setAttribute('aria-hidden', 'true');
  put(d);
  addStars(d, place);
  return d;
};
starHost('music-stars', 'music', (d) => ambient.querySelector('.album-light').before(d));
const railStars = starHost('rail-stars', 'rail', (d) => app.append(d));
// Rain behind the pages: fast enough that a small tile never shows its repeat
app.style.setProperty('--rain-sky', rain(420, 420, 1700, 0.16, 0.65));
const MIN = 60_000;
// Time of day from today's sunrise and sunset (fixed 6:30 and 18:00 until the forecast arrives)
function phase(now) {
  const d = weatherNow().wx?.daily;
  const t = (s, h, m) => { const x = s ? new Date(s) : null; if (x && !isNaN(x)) return x; const y = new Date(now); y.setHours(h, m, 0, 0); return y; };
  const rise = t(d?.sunrise?.[0], 6, 30), set = t(d?.sunset?.[0], 18, 0);
  const n = now.getTime();
  if (Math.abs(n - rise) < 50 * MIN) return 'dawn';
  if (Math.abs(n - set) < 50 * MIN) return 'dusk';
  return n > rise && n < set ? 'day' : 'night';
}
function falling() {
  const c = skyWeather()?.weather_code;
  if (c == null) return '';
  const k = wxOf(c)[2];
  return k === 'rain' || k === 'storm' ? 'rain' : k === 'snow' ? 'snow' : k === 'cloud' || k === 'fog' ? 'grey' : '';
}

/** Whether a running game should calm Aster down (Settings › Gaming › While you play › Keep effects during games). */
export const gameCalm = () => isGaming() && !extra('gameEffects');

// Behind the pages and down the sidebar, each at its own tile's height and pace.
function fallTogether(railW, wx, railWx) {
  if (wx || railWx) skyTiles(railW); // the tiles' sizes
  const of = (name, sway) => ({ ...TILES[name], sway });
  setFalling(sky.querySelector('.sky-fall'), wx === 'rain' || wx === 'snow' ? wx : '', wx === 'rain' ? { tall: 420, speed: 350 } : of('snow-sky'));
  setFalling(railFall.firstChild, railWx, of(railWx === 'rain' ? 'rain-rail' : 'snow-rail', railWx === 'snow' ? 5 : 0));
}

export function ambienceUpdate() {
  const now = new Date();
  app.classList.toggle('gaming', gameCalm());
  const quiet = gameCalm() || app.classList.contains('dull') || !isCore(); // the sky belongs to Aster Core
  // A test sky (Settings › About › Test tools) shows its effects even where their own switches are off.
  const wants = (key) => extra(key) || showAllWeather();
  const on = wants('livingBg') && !quiet;
  sky.hidden = !on;
  const place = skyPlace();
  // The sidebar's layers match its width (it widens to a labelled menu in big windows).
  const railW = document.getElementById('rail')?.offsetWidth ?? 0;
  const real = on && extra('skyDay') && Boolean(place);
  sky.classList.toggle('real', real);
  if (on) {
    // Real-time sky (sky-day.js) sets the colours itself and still names the phase.
    sky.dataset.sky = real ? applySkyLook(sky, skyLook(now, place.lat, place.lon)) : phase(now);
    sky.dataset.wx = wants('livingWx') ? falling() : '';
  }
  skyWxUpdate({ on, sky, rail: railFall, railW, fall: on && wants('livingWx') ? falling() : '', lat: place?.lat ?? null });
  skyNightUpdate({ quiet });
  // Rain or snow falling outside also comes down the sidebar, which sits over the backdrop.
  const wx = on && wants('livingWx') ? falling() : '';
  const railWx = wx === 'rain' || wx === 'snow' ? wx : '';
  railFall.dataset.wx = railWx;
  railFall.hidden = !railWx;
  fallTogether(railW, on ? sky.dataset.wx : '', railWx);
  railStars.hidden = !extra('railStars') || quiet;
  // The stars, snow and rain are cut to fit the sidebar and the window.
  app.style.setProperty('--rail-w', `${railW}px`);
  if (!isCore()) { starsUpdate(); return; }
  skyTiles(railW);
  starsUpdate();
}

/** Whether the sky's effects need the forecast even when no weather is on screen. */
export const ambienceWantsWeather = () => Boolean(extra('livingBg') && (extra('livingWx') || extra('skyStorm') || extra('skyFrost')))
  && !gameCalm() && !app.classList.contains('dull') && isCore();

ambienceUpdate();
setInterval(() => { if (!document.hidden) ambienceUpdate(); }, MIN);
window.addEventListener('aster:extras', () => { ambienceUpdate(); weatherCheck(); });
window.addEventListener('aster:weather', ambienceUpdate); // the forecast arrived or changed
window.addEventListener('aster:game', ambienceUpdate);
window.addEventListener('aster:style', () => { ambienceUpdate(); weatherCheck(); });
window.addEventListener('aster:debug', (e) => { if (!e.detail?.wx) ambienceUpdate(); }); // the test moon; a test sky arrives as weather
// Resizing fires many times a frame: re-check once per frame at most.
let resizeQueued = false;
window.addEventListener('resize', () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => { resizeQueued = false; ambienceUpdate(); });
});
document.addEventListener('visibilitychange', () => { app.classList.toggle('is-hidden', document.hidden); if (!document.hidden) ambienceUpdate(); });
