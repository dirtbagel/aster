// Living background and seasonal touches (Extras). Both are plain CSS layers moved
// only with transform/opacity, re-checked once a minute, and switched off while
// gaming, in Dull mode, or when the window is hidden.
import { registerExtra, extra } from './extras.js';
import { weatherNow, wxOf } from './weather.js';
import { isGaming } from './launcher.js';

registerExtra({ key: 'livingBg', label: 'Living background', def: true,
  hint: 'The backdrop follows the sky outside: warm at sunrise and sunset, deep blue at night, rain or snow when it is falling' });
registerExtra({ key: 'livingWx', label: 'Show rain and snow', def: true, parent: 'livingBg',
  hint: 'Soft falling rain or snow behind the pages when the forecast says so' });
registerExtra({ key: 'seasonal', label: 'Seasonal touches', def: true,
  hint: 'Small touches for the time of year, like snow on the sidebar in December' });

const app = document.getElementById('app');
const ambient = app.querySelector('.ambient');
const sky = document.createElement('div');
sky.className = 'sky-tint';
sky.setAttribute('aria-hidden', 'true');
sky.innerHTML = '<i class="sky-fall"></i>';
ambient.insertBefore(sky, ambient.querySelector('.album-light'));
const season = document.createElement('div');
season.className = 'season-fx';
season.setAttribute('aria-hidden', 'true');
app.append(season);

// A tile of randomly placed flakes, made once, so falling snow doesn't look like a grid
function flakes(w, h, n, max) {
  let c = '';
  for (let i = 0; i < n; i++) {
    const r = (0.6 + Math.random() * (max - 0.6)).toFixed(2);
    c += `<circle cx="${(Math.random() * w).toFixed(1)}" cy="${(Math.random() * h).toFixed(1)}" r="${r}" fill="#fff" fill-opacity="${(0.35 + Math.random() * 0.55).toFixed(2)}"/>`;
  }
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${c}</svg>`)}")`;
}
app.style.setProperty('--snow-rail', flakes(140, 420, 26, 1.9));
app.style.setProperty('--snow-sky', flakes(360, 360, 34, 2.1));
// Faint stars behind the Music page: two random tiles, one of them twinkles slowly
app.style.setProperty('--stars-a', flakes(420, 420, 30, 1.2));
app.style.setProperty('--stars-b', flakes(340, 340, 16, 1.5));
{
  const stars = document.createElement('div');
  stars.className = 'music-stars';
  stars.setAttribute('aria-hidden', 'true');
  ambient.querySelector('.album-light')?.before(stars);
}
// Rain: short slanted streaks, also random within one tile
{
  let c = '';
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * 300, y = Math.random() * 300, l = 10 + Math.random() * 16;
    c += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l${(-l * 0.22).toFixed(1)} ${l.toFixed(1)}" stroke="#c8d8ff" stroke-opacity="${(0.15 + Math.random() * 0.25).toFixed(2)}" stroke-width="1"/>`;
  }
  app.style.setProperty('--rain-sky', `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='300' height='300'>${c}</svg>`)}")`);
}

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
// Winter snow from 1 December to 6 January
function seasonNow(now) {
  const m = now.getMonth(), day = now.getDate();
  return m === 11 || (m === 0 && day <= 6) ? 'snow' : '';
}

export function ambienceUpdate() {
  const now = new Date();
  const quiet = isGaming() || app.classList.contains('dull');
  const on = extra('livingBg') && !quiet;
  sky.hidden = !on;
  if (on) {
    sky.dataset.sky = phase(now);
    sky.dataset.wx = extra('livingWx') ? falling() : '';
  }
  const s = extra('seasonal') && !quiet ? seasonNow(now) : '';
  season.dataset.season = s;
  season.hidden = !s;
  if (s) season.style.setProperty('--rail-w', `${document.getElementById('rail')?.offsetWidth ?? 0}px`);
}

ambienceUpdate();
setInterval(() => { if (!document.hidden) ambienceUpdate(); }, MIN);
window.addEventListener('aster:extras', ambienceUpdate);
window.addEventListener('aster:game', ambienceUpdate);
window.addEventListener('resize', ambienceUpdate);
document.addEventListener('visibilitychange', () => { app.classList.toggle('is-hidden', document.hidden); if (!document.hidden) ambienceUpdate(); });
