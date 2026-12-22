// Seasons (Settings › Appearance › Seasons): a faint aura in the month's colour at the
// top of the sidebar, a few slow particles down it, the same tint in the main window's
// top corner and on the album glow, and on a handful of days a small figure by the logo.
// Everything is plain CSS layers moved only by transform and opacity. 'Seasonal touches'
// turns all of it off, the day's figures included.
import { registerExtra, extra } from './extras.js';
import { skyWeather, weatherNow, wxOf } from './weather.js';
import { appName } from './state.js';

registerExtra({ key: 'seasonal', label: 'Seasonal touches', def: true,
  hint: 'A soft colour for the time of year, a few slow particles down the sidebar, and a small figure by the logo on special days. Turn it off to hide all of it, the figures too' });
registerExtra({ key: 'seasonRail', label: 'Sidebar aura and figures', def: true, parent: 'seasonal',
  hint: 'The month\'s colour at the top of the sidebar, and the day\'s figure by the logo' });
registerExtra({ key: 'seasonParticles', label: 'Particles', def: true, parent: 'seasonal',
  hint: 'Snow, petals, leaves and fireflies drifting down the sidebar' });
registerExtra({ key: 'seasonMain', label: 'In the main window', def: true, parent: 'seasonal',
  hint: 'A faint aura in the top corner, and the same tint in the glow behind the album cover' });

const app = document.getElementById('app');

// ---------- Dates that move ----------
const DAY = 86_400_000;
const at = (y, m, d) => new Date(y, m, d);
const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const jdDate = (jd) => new Date((jd - 2440587.5) * DAY);

/** Easter Sunday (Gregorian, the anonymous algorithm). */
export function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return at(y, month - 1, day);
}
// June solstice and September equinox (Meeus, good to a few minutes this century)
const solstice = (y) => { const Y = (y - 2000) / 1000; return jdDate(2451716.56767 + 365241.62603 * Y + 0.00325 * Y * Y + 0.00888 * Y ** 3 - 0.0003 * Y ** 4); };
const equinox = (y) => { const Y = (y - 2000) / 1000; return jdDate(2451810.21715 + 365242.01767 * Y - 0.11575 * Y * Y + 0.00337 * Y ** 3 + 0.00078 * Y ** 4); };
// The harvest moon: the full moon nearest the September equinox (some years early October).
// Full moons from Meeus (Astronomical Algorithms, ch. 49) with the larger correction terms,
// close to the minute, so the figure lands on the right night.
const rad = (d) => (d * Math.PI) / 180;
function fullMoon(k) { // k ends in .5 for a full moon
  const T = k / 1236.85;
  const M = rad(2.5534 + 29.1053567 * k), Mp = rad(201.5643 + 385.81693528 * k + 0.0107582 * T * T), F = rad(160.7108 + 390.67050284 * k - 0.0016118 * T * T);
  const E = 1 - 0.002516 * T;
  const jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T
    - 0.40614 * Math.sin(Mp) + 0.17302 * E * Math.sin(M) + 0.01614 * Math.sin(2 * Mp) + 0.01043 * Math.sin(2 * F)
    + 0.00734 * E * Math.sin(Mp - M) - 0.00515 * E * Math.sin(Mp + M) + 0.00209 * E * E * Math.sin(2 * M)
    - 0.00111 * Math.sin(Mp - 2 * F) - 0.00057 * Math.sin(Mp + 2 * F) + 0.00056 * E * Math.sin(2 * Mp + M)
    - 0.00042 * Math.sin(3 * Mp) + 0.00042 * E * Math.sin(M + 2 * F) + 0.00038 * E * Math.sin(M - 2 * F);
  return jdDate(jde - 69 / 86400); // TT to UT, near enough
}
function harvestMoon(y) {
  const eq = equinox(y).getTime();
  const k = Math.round((eq - Date.UTC(2000, 0, 6, 18, 14)) / (29.530588853 * DAY) - 0.5) + 0.5;
  return [k - 1, k, k + 1].map(fullMoon).reduce((a, b) => (Math.abs(b - eq) < Math.abs(a - eq) ? b : a));
}
function thanksgiving(y) {
  const first = at(y, 10, 1).getDay(); // 0 Sunday … 4 Thursday
  return at(y, 10, 1 + ((4 - first + 7) % 7) + 21);
}

// ---------- Night and sky ----------
// Night from today's sunset and sunrise in the forecast, or 7 PM to 6 AM without one.
function isNight(now, previewing) {
  const d = !previewing && weatherNow().wx?.daily;
  const rise = d?.sunrise?.[0] ? new Date(d.sunrise[0]) : null, set = d?.sunset?.[0] ? new Date(d.sunset[0]) : null;
  if (rise && set && !isNaN(rise) && !isNaN(set)) return now < rise || now > set;
  const h = now.getHours();
  return h >= 19 || h < 6;
}
// Clear enough to see stars or fireflies (no forecast counts as clear)
function isClear() {
  const c = skyWeather()?.weather_code;
  if (c == null) return true;
  return !['rain', 'storm', 'snow', 'cloud', 'fog'].includes(wxOf(c)[2]);
}

// ---------- The year ----------
// fall: drifts down the sidebar; twinkle: holds still and glows; hover: floats low and slowly.
const MONTHS = [
  { aura: '#a8c8ff', n: 16, kind: 'fall', shape: 'dot', colors: ['#ffffff'], s: [2, 3.5], d: [22, 32], o: 0.5 },
  { aura: '#ffb8c8', n: 10, kind: 'fall', shape: 'dot', colors: ['#ffffff'], s: [2, 3], d: [26, 34], o: 0.4 },
  { aura: '#ffd9a0', n: 8, kind: 'twinkle', shape: 'dot', colors: ['#fff0d0'], s: [1.5, 2.5], d: [6, 10], o: 0.7, y: [8, 70] },
  { aura: '#ffd0e0', n: 9, kind: 'fall', shape: 'petal', colors: ['#ffd0e0', '#ffffff'], s: [3, 4.5], d: [22, 30], o: 0.5 },
  { aura: '#fff0a8', n: 8, kind: 'hover', shape: 'glow', colors: ['rgba(255,240,180,0.9)'], s: [1.5, 2.5], d: [8, 12], o: 0.6, y: [45, 92] },
  { aura: '#ffe0a0', n: 7, kind: 'fall', shape: 'dot', colors: ['#ffffff'], s: [2.5, 3.5], d: [30, 40], o: 0.5 },
  { aura: '#9fe0ff', n: 9, kind: 'hover', shape: 'glow', colors: ['rgba(220,255,120,0.9)'], s: [1.5, 2.5], d: [6, 10], o: 0.6, y: [55, 92], night: true },
  { aura: '#a8d8b0', n: 12, kind: 'twinkle', shape: 'dot', colors: ['#ffffff'], s: [1.2, 2], d: [4, 8], o: 0.7, y: [6, 85], night: true },
  { aura: '#e8c070', n: 6, kind: 'fall', shape: 'leaf', colors: ['#d8b04a', '#a8b04a'], s: [3, 4.5], d: [24, 32], o: 0.55 },
  { aura: '#f0a060', n: 10, kind: 'fall', shape: 'leaf', colors: ['#e0702a', '#c8402a', '#e0a83a'], s: [3, 5], d: [18, 26], o: 0.6 },
  { aura: '#e0a070', n: 6, kind: 'fall', shape: 'leaf', colors: ['#9a5a2a', '#c8642a'], s: [3, 4.5], d: [24, 32], o: 0.5 },
  { aura: '#ffd0a0', n: 22, kind: 'fall', shape: 'dot', colors: ['#ffffff'], s: [2, 4], d: [18, 28], o: 0.6 },
];
const DAWN = '#ffd9a0'; // Lent's dawn light, which warms towards Easter

/** What the season looks like at `now`: { month, aura, strength, fig, label, night }. */
export function seasonAt(now, previewing = false) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const t = at(y, m, d);
  let aura = MONTHS[m].aura, strength = 1, fig = '', label = '';
  const night = isNight(now, previewing);
  // Lent (Ash Wednesday to Holy Saturday): dawn light, a little stronger each week
  const ez = easter(y), ash = new Date(ez.getTime() - 46 * DAY);
  if (t >= ash && t < ez) { aura = DAWN; strength = 0.8 + 0.5 * ((t - ash) / (ez - ash)); }
  if (same(t, ez) || same(t, new Date(ez.getTime() + DAY))) { aura = '#ffe3a8'; strength = 1.4; fig = 'tomb'; label = 'Easter'; }
  const days = [
    [0, 1, 'fireworks', 'New Year’s Day'],
    [1, 2, 'groundhog', 'Groundhog Day'],
    [1, 14, 'heart', 'Valentine’s Day'],
    [3, 22, 'globe', 'Earth Day'],
    [4, 5, 'picado', 'Cinco de Mayo'],
    [9, 31, 'pumpkin', 'Halloween'],
    [11, 24, 'sleigh', 'Christmas Eve'],
    [11, 25, 'reindeer', 'Christmas Day'],
  ];
  for (const [mm, dd, f, l] of days) if (m === mm && d === dd) { fig = f; label = l; }
  if (same(t, solstice(y))) { fig = 'sun'; label = 'Summer solstice'; }
  if (same(t, thanksgiving(y))) { fig = 'turkey'; label = 'Thanksgiving'; }
  // The harvest moon shows on its night only: that evening, and before dawn the next morning
  const hm = harvestMoon(y);
  if (night && (same(t, hm) && now.getHours() >= 12 || same(t, new Date(hm.getTime() + DAY)) && now.getHours() < 12)) { fig = 'moon'; label = 'Harvest moon'; }
  return { month: m, aura, strength, fig, label, night };
}

// ---------- The day's figures (48 × 32) ----------
const ell = (cx, cy, rx, ry) => `M${cx - rx} ${cy} a${rx} ${ry} 0 1 0 ${2 * rx} 0 a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const P = (d, fill = 'none', stroke = 'none', sw = 0, o = 1) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"/>`;
const FIG = {
  fireworks: P('M24 16 L24 4 M24 16 L34 8 M24 16 L36 18 M24 16 L32 27 M24 16 L16 27 M24 16 L12 18 M24 16 L14 8', 'none', '#ffd36a', 1.6) + P(ell(24, 16, 2, 2), '#fff3c4'),
  groundhog: P('M6 32 Q24 14 42 32Z', '#5a4636') + P('M17 25 Q17 10 24 10 Q31 10 31 25Z', '#9a7650') + P(ell(21.5, 16, 1.2, 1.2), '#1a1410') + P(ell(26.5, 16, 1.2, 1.2), '#1a1410') + P(ell(24, 19.5, 2, 1.4), '#3a2a20') + P(ell(18.5, 11.5, 1.8, 1.6), '#9a7650') + P(ell(29.5, 11.5, 1.8, 1.6), '#9a7650'),
  heart: P('M24 28 C10 18 12 8 19 8 C22 8 24 11 24 12 C24 11 26 8 29 8 C36 8 38 18 24 28Z', '#ff8ab0', 'none', 0, 0.9),
  tomb: P('M4 32 Q8 12 24 12 Q40 12 44 32Z', '#6a6280') + P('M16 32 V24 a6 6 0 0 1 12 0 V32Z', '#ffe3a8') + P(ell(36, 27, 5, 5), '#8a84a0') + P(ell(22, 26, 14, 8), '#ffe3a8', 'none', 0, 0.18),
  globe: P(ell(24, 16, 12, 12), '#3a7ac8') + P('M16 10 Q20 8 22 12 Q20 16 17 15Z M26 18 Q31 16 33 20 Q30 25 27 23Z M28 8 Q32 9 31 12Z', '#6fd3a8'),
  picado: P('M2 4 Q24 12 46 4', 'none', '#ffffff', 0.8, 0.7) + P('M6 5 h8 v8 l-2 2 l-2 -2 l-2 2 l-2 -2z', '#ff5a7a') + P('M20 7 h8 v8 l-2 2 l-2 -2 l-2 2 l-2 -2z', '#ffb43a') + P('M34 5 h8 v8 l-2 2 l-2 -2 l-2 2 l-2 -2z', '#4fd1c5'),
  sun: P(ell(24, 16, 7, 7), '#ffd88a') + P('M24 3 V6 M24 26 V29 M11 16 H14 M34 16 H37 M15 7 L17 9 M31 23 L33 25 M15 25 L17 23 M31 9 L33 7', 'none', '#ffd88a', 1.6),
  moon: P(ell(24, 16, 11, 11), '#f2b46a') + P(ell(20, 13, 2, 2), '#d8964a', 'none', 0, 0.6) + P(ell(28, 19, 1.6, 1.6), '#d8964a', 'none', 0, 0.6),
  pumpkin: P(ell(24, 20, 13, 10), '#f0883a') + P('M18 11 Q24 9 30 11', 'none', '#c8642a', 1.2) + P('M24 10 Q24 6 27 4', 'none', '#5a8a3a', 2) + `<g class="ssn-flicker">${P('M18 18 l3 -3 l3 3z M27 18 l3 -3 l3 3z M18 24 Q24 28 30 24', '#ffd36a', '#ffd36a', 1)}</g>`,
  turkey: P('M24 24 L10 8 M24 24 L16 4 M24 24 L24 2 M24 24 L32 4 M24 24 L38 8', 'none', '#c8642a', 4) + P('M24 24 L13 6 M24 24 L35 6', 'none', '#e0a83a', 3) + P(ell(24, 24, 8, 7), '#7a4a2a') + P(ell(24, 15, 3.5, 3.5), '#8a5a3a') + P('M27 15 l3 1 l-3 1z', '#e0a83a') + P(ell(25.5, 18.5, 1, 1.6), '#d8403a'),
  sleigh: P('M4 26 Q4 30 10 30 H40 Q44 30 45 27', 'none', '#e0c8a0', 1.6) + P('M8 26 V18 Q8 15 12 15 H30 Q34 15 36 20 L38 26Z', '#c8302a') + P(ell(26, 11, 4.5, 4.5), '#d8403a') + P(ell(26, 10, 2.6, 2.6), '#f6d8c0') + P('M22 8 Q26 1 31 7Z', '#d8403a') + P(ell(31.5, 7, 1.4, 1.4), '#ffffff') + P('M23 12 Q26 17 29 12', '#ffffff') + P(ell(14, 13, 5, 4), '#7a5a3a'),
  reindeer: P('M8 22 Q10 15 20 16 L32 16 Q36 15 37 12', 'none', '#c89a6a', 3) + P(ell(20, 19, 9, 4.5), '#a8784a') + P('M14 22 L12 31 M18 23 L17 31 M24 23 L25 31 M27 22 L29 31', 'none', '#8a5a3a', 1.8) + P(ell(37.5, 10.5, 3.4, 2.6), '#a8784a') + P('M36 8 L33 2 M34 4.5 L31 4 M38.5 8 L41 2 M40 4.5 L43 4', 'none', '#e0c8a0', 1.3) + P(ell(41, 11, 1.6, 1.6), '#ff4a4a') + P(ell(41, 11, 3.5, 3.5), '#ff6a6a', 'none', 0, 0.3),
};

// ---------- Layers ----------
const rail = document.createElement('div');
rail.className = 'ssn-rail';
rail.setAttribute('aria-hidden', 'true');
rail.innerHTML = '<i class="ssn-aura"></i><div class="ssn-bits"></div>';
app.append(rail);
const bits = rail.querySelector('.ssn-bits');
const main = document.createElement('div');
main.className = 'ssn-main';
main.setAttribute('aria-hidden', 'true');
const ambient = app.querySelector('.ambient');
ambient.insertBefore(main, ambient.querySelector('.album-light'));
const fig = document.createElement('span');
fig.className = 'ssn-fig';
fig.setAttribute('role', 'img');
document.querySelector('.rail-mark')?.append(fig);

// One month's particles, made when the month changes. Positions are in % of the sidebar.
let builtFor = -1;
function build(m) {
  if (builtFor === m) return;
  builtFor = m;
  const c = MONTHS[m];
  const r = (a, b) => a + Math.random() * (b - a);
  let html = '';
  for (let i = 0; i < c.n; i++) {
    const s = r(c.s[0], c.s[1]), d = r(c.d[0], c.d[1]), col = c.colors[i % c.colors.length];
    const top = c.kind === 'fall' ? -3 : r(c.y[0], c.y[1]);
    const w = c.shape === 'petal' ? s * 1.6 : c.shape === 'leaf' ? s * 2 : s;
    const look = c.shape === 'glow' ? `background:${col};box-shadow:0 0 ${s * 3}px ${s}px ${col}`
      : c.shape === 'petal' ? `background:${col};border-radius:60% 40% 60% 40%`
      : c.shape === 'leaf' ? `background:${col};border-radius:0 100% 0 100%`
      : `background:radial-gradient(circle, ${col} 45%, transparent 72%)`;
    html += `<i class="ssn-${c.kind}" style="left:${r(4, 92).toFixed(1)}%;top:${top.toFixed(1)}%;width:${w.toFixed(1)}px;height:${s.toFixed(1)}px;`
      + `--dx:${r(-18, 18).toFixed(0)}px;--rot:${r(-160, 160).toFixed(0)}deg;--o:${c.o};animation-duration:${d.toFixed(1)}s;animation-delay:${(-r(0, d)).toFixed(1)}s;${look}"></i>`;
  }
  bits.innerHTML = html;
}

// ---------- Sunrise only: preview any date ----------
const PREVIEW = 'seasonPreview';
export const seasonPreviewAllowed = () => /sunrise/i.test(appName);
export const seasonPreview = () => (seasonPreviewAllowed() && sessionStorage.getItem(PREVIEW)) || '';
export function setSeasonPreview(v) {
  if (v) sessionStorage.setItem(PREVIEW, v); else sessionStorage.removeItem(PREVIEW);
  window.dispatchEvent(new CustomEvent('aster:extras', { detail: { key: PREVIEW, value: v } }));
}

/**
 * Called by ambience.js whenever anything changes. `quiet` is Dull mode (everything goes),
 * `still` a running game (everything holds still), `railWx` real rain or snow on the sidebar
 * (it replaces the season's particles).
 */
export function seasonsUpdate({ dull, still, railWx }) {
  const p = seasonPreview();
  const now = p ? new Date(p) : new Date();
  const on = extra('seasonal') && !dull && !isNaN(now);
  const s = on ? seasonAt(now, Boolean(p)) : null;
  const showAura = Boolean(s) && extra('seasonRail');
  const showBits = Boolean(s) && extra('seasonParticles');
  const showRail = showAura || showBits;
  const showMain = Boolean(s) && extra('seasonMain');
  app.classList.toggle('ssn-still', Boolean(still));
  app.classList.toggle('ssn-tint', showMain);
  if (s) {
    app.style.setProperty('--ssn-c', s.aura);
    app.style.setProperty('--ssn-k', String(s.strength));
  }
  rail.hidden = !showRail;
  rail.classList.toggle('no-aura', !showAura);
  main.hidden = !showMain;
  // Over the living background (added after this module loads), under the album glow
  const glow = ambient.querySelector('.album-light');
  if (glow && main.nextElementSibling !== glow) ambient.insertBefore(main, glow);
  if (showRail) {
    const c = MONTHS[s.month];
    const parts = showBits && !railWx && (!c.night || (s.night && isClear()));
    bits.hidden = !parts;
    if (parts) build(s.month);
  }
  const f = showAura && s.fig;
  fig.hidden = !f;
  if (f && fig.dataset.fig !== s.fig) {
    fig.dataset.fig = s.fig;
    fig.innerHTML = `<svg viewBox="0 0 48 32" aria-hidden="true">${FIG[s.fig]}</svg>`;
  }
  if (f) { fig.setAttribute('aria-label', s.label); fig.title = s.label; }
}
