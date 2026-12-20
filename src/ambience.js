// Living background and the sidebar's weather (seasons.js has the seasonal touches). Plain CSS layers moved
// only with transform/opacity, re-checked once a minute, and switched off while
// gaming (unless 'Keep effects during games' is on), in Dull mode, or when the window is hidden.
import { registerExtra, extra } from './extras.js';
import { weatherCheck, weatherNow, wxOf } from './weather.js';
import { isGaming } from './launcher.js';
import { seasonsUpdate } from './seasons.js';

registerExtra({ key: 'livingBg', label: 'Living background', def: true,
  hint: 'The backdrop follows the sky outside: warm at sunrise and sunset, deep blue at night, rain or snow when it is falling' });
registerExtra({ key: 'livingWx', label: 'Show rain and snow', def: true, parent: 'livingBg',
  hint: 'Soft falling rain or snow behind the pages and down the sidebar when it is raining or snowing where you are' });
registerExtra({ key: 'livingCloud', label: 'Show cloud and fog', def: false, parent: 'livingBg',
  hint: 'Soft clouds drift slowly across the top when it is cloudy where you are, and a low haze settles when it is foggy' });
registerExtra({ key: 'railStars', label: 'Stars on the sidebar', def: true,
  hint: 'A few faint stars that twinkle and drift slowly down the sidebar' });
registerExtra({ key: 'gameEffects', label: 'Keep effects during games', def: false,
  hint: 'Aster normally goes quiet while a game or full-screen app runs, to leave your PC its full speed. Turn this on to keep the stars, snow, rain and moving background' });

const app = document.getElementById('app');
const ambient = app.querySelector('.ambient');
const sky = document.createElement('div');
sky.className = 'sky-tint';
sky.setAttribute('aria-hidden', 'true');
sky.innerHTML = '<i class="sky-cloud"></i><i class="sky-fog"></i><i class="sky-fall"></i>';
ambient.insertBefore(sky, ambient.querySelector('.album-light'));
const season = document.createElement('div');
season.className = 'season-fx';
season.setAttribute('aria-hidden', 'true');
app.append(season);

// A tile of randomly placed flakes, made once, so falling snow doesn't look like a grid.
// `min` is the smallest radius and `soft` gives each flake a feathered edge (real
// snow, rather than dots that read as dust).
function flakes(w, h, n, max, { min = 0.6, lo = 0.35, soft = false } = {}) {
  let c = '';
  for (let i = 0; i < n; i++) {
    const r = (min + Math.random() * (max - min)).toFixed(2);
    c += `<circle cx="${(Math.random() * w).toFixed(1)}" cy="${(Math.random() * h).toFixed(1)}" r="${r}" fill="${soft ? 'url(#f)' : '#fff'}" fill-opacity="${(lo + Math.random() * (1 - lo)).toFixed(2)}"/>`;
  }
  const defs = soft ? "<defs><radialGradient id='f'><stop offset='0' stop-color='#fff'/><stop offset='.55' stop-color='#fff' stop-opacity='.9'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>" : '';
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${defs}${c}</svg>`)}")`;
}
app.style.setProperty('--snow-rail', flakes(72, 420, 16, 3.4, { min: 1.6, lo: 0.7, soft: true }));
app.style.setProperty('--snow-sky', flakes(360, 360, 34, 2.6, { min: 0.9, lo: 0.45, soft: true }));
// Faint stars behind the Music page: a steady field (a), and two sparser tiles (b, c)
// that twinkle out of step with each other. All three drift very slowly (style.css).
app.style.setProperty('--stars-a', flakes(420, 420, 42, 1.4, { min: 0.7, lo: 0.5 }));
app.style.setProperty('--stars-b', flakes(340, 340, 20, 1.7, { min: 0.9, lo: 0.6 }));
app.style.setProperty('--stars-c', flakes(380, 380, 14, 1.9, { min: 1, lo: 0.7, soft: true }));
{
  const stars = document.createElement('div');
  stars.className = 'music-stars';
  stars.setAttribute('aria-hidden', 'true');
  stars.innerHTML = '<i></i>';
  ambient.querySelector('.album-light')?.before(stars);
}
// Stars on the sidebar (Extras): the same idea in a narrow strip, behind the icons
app.style.setProperty('--stars-rail-a', flakes(72, 300, 9, 1.4, { min: 0.8, lo: 0.65 }));
app.style.setProperty('--stars-rail-b', flakes(72, 260, 5, 2.2, { min: 1.3, lo: 0.85, soft: true }));
const railStars = document.createElement('div');
railStars.className = 'rail-stars';
railStars.setAttribute('aria-hidden', 'true');
railStars.innerHTML = '<i></i>';
app.append(railStars);
// Rain: short slanted streaks, also random within one tile
function rain(w, h, n, lo, hi) {
  let c = '';
  for (let i = 0; i < n; i++) {
    const x = Math.random() * w, y = Math.random() * h, l = 10 + Math.random() * 16;
    c += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l${(-l * 0.22).toFixed(1)} ${l.toFixed(1)}" stroke="#c8d8ff" stroke-linecap="round" stroke-opacity="${(lo + Math.random() * (hi - lo)).toFixed(2)}" stroke-width="1.2"/>`;
  }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${c}</svg>`)}")`;
}
app.style.setProperty('--rain-sky', rain(300, 300, 40, 0.15, 0.4));
// Cloud and fog: a wide tile of soft, overlapping puffs (feathered ellipses, no blur filter),
// drawn once. Clouds are rounder and sit high; fog is long, flat and low.
function puffs(w, h, n, { rx = [60, 140], ry = [30, 60], y = [0.2, 0.8], lo = 0.35 } = {}) {
  const r = (a, b) => a + Math.random() * (b - a);
  let c = '';
  for (let i = 0; i < n; i++) {
    // Each puff sits wholly inside the tile, so the edges of neighbouring tiles meet cleanly.
    const x = (i + 0.5) * (w / n) + r(-0.2, 0.2) * (w / n);
    const rxx = Math.min(r(...rx), x, w - x);
    c += `<ellipse cx="${x.toFixed(1)}" cy="${(r(...y) * h).toFixed(1)}" rx="${rxx.toFixed(1)}" ry="${r(...ry).toFixed(1)}" fill="url(#p)" fill-opacity="${r(lo, 1).toFixed(2)}"/>`;
  }
  const defs = "<defs><radialGradient id='p'><stop offset='0' stop-color='#fff' stop-opacity='.55'/><stop offset='.5' stop-color='#fff' stop-opacity='.25'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>";
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${defs}${c}</svg>`)}")`;
}
app.style.setProperty('--cloud-sky', puffs(900, 260, 7, { rx: [90, 170], ry: [40, 75], y: [0.3, 0.6] }));
app.style.setProperty('--fog-sky', puffs(1000, 220, 5, { rx: [180, 260], ry: [40, 70], y: [0.45, 0.7], lo: 0.6 }));
app.style.setProperty('--rain-rail', rain(72, 300, 8, 0.3, 0.6));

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
  const c = weatherNow().wx?.current?.weather_code;
  if (c == null) return '';
  const k = wxOf(c)[2];
  return k === 'rain' || k === 'storm' ? 'rain' : k === 'snow' ? 'snow' : k === 'cloud' || k === 'fog' ? 'grey' : '';
}

// Cloud and fog (effects.css): 'cloud' when it's overcast, 'partly' for a lighter sky, 'fog' for mist.
function cover() {
  const c = weatherNow().wx?.current?.weather_code;
  if (c == null) return '';
  const k = wxOf(c)[2];
  return k === 'cloud' || k === 'fog' || k === 'partly' ? k : '';
}

/** Whether a running game should calm Aster down (Settings › Gaming › Keep effects during games). */
export const gameCalm = () => isGaming() && !extra('gameEffects');

export function ambienceUpdate() {
  const now = new Date();
  app.classList.toggle('gaming', gameCalm());
  const quiet = gameCalm() || app.classList.contains('dull');
  const on = extra('livingBg') && !quiet;
  sky.hidden = !on;
  if (on) {
    sky.dataset.sky = phase(now);
    sky.dataset.wx = extra('livingWx') ? falling() : '';
    sky.dataset.cloud = extra('livingCloud') ? cover() : '';
  }
  // Rain or snow falling outside also comes down the sidebar, which sits over the backdrop,
  // in place of the season's own particles.
  const wx = on && extra('livingWx') ? falling() : '';
  const railWx = wx === 'rain' || wx === 'snow' ? wx : '';
  season.dataset.wx = railWx;
  season.hidden = !railWx;
  seasonsUpdate({ dull: app.classList.contains('dull'), still: gameCalm(), railWx });
  railStars.hidden = !extra('railStars') || quiet;
  // The sidebar's layers match its width (it widens to a labelled menu in big windows).
  app.style.setProperty('--rail-w', `${document.getElementById('rail')?.offsetWidth ?? 0}px`);
}

/** Whether rain, snow, cloud and fog need the forecast even when no weather is on screen. */
export const ambienceWantsWeather = () => Boolean(extra('livingBg') && (extra('livingWx') || extra('livingCloud')))
  && !gameCalm() && !app.classList.contains('dull');

ambienceUpdate();
setInterval(() => { if (!document.hidden) ambienceUpdate(); }, MIN);
window.addEventListener('aster:extras', () => { ambienceUpdate(); weatherCheck(); });
window.addEventListener('aster:weather', ambienceUpdate); // the forecast arrived or changed
window.addEventListener('aster:game', ambienceUpdate);
// Resizing fires many times a frame: re-check once per frame at most.
let resizeQueued = false;
window.addEventListener('resize', () => {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => { resizeQueued = false; ambienceUpdate(); });
});
document.addEventListener('visibilitychange', () => { app.classList.toggle('is-hidden', document.hidden); if (!document.hidden) ambienceUpdate(); });
