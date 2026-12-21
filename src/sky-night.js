// The night sky on the backdrop (1.8, each its own switch under Settings › Appearance › Effects,
// all off at first):
// - Real constellations: at night the stars behind the Music page are the bright stars really
//   above your weather place, with faint lines joining the main constellations (sky-real.js).
//   Worked out every four minutes and cross-faded in, so they turn with the sky; the brighter
//   ones twinkle slowly. World › Sky view shows the same stars and names a figure on hover.
// - Moon: the moon at its real phase, on the side of the sky it stands and higher as it climbs,
//   when it is up. It keeps clear of the cover and the song's name.
// - Meteor nights: a falling star now and then on clear nights, and far more often on the nights
//   of the big yearly showers; the Weather page names the shower.
// - Aurora: soft green and violet curtains along the top at night when the K index is high
//   enough for your latitude (sky-events.js).
// - Eclipses: on the day, Sky view and the desk clock say so, with the time it peaks.
// None of it shows in Dull mode, while a game calms Aster, or (for anything that moves) with
// reduced motion; the CSS (night.css) pauses what moves while the window is hidden or covered.
import SunCalc from 'suncalc';
import { registerExtra, extra } from './extras.js';
import { ensurePlace, weatherNote, weatherNow, wxOf, wxPlace } from './weather.js';
import { calm, el } from './dom.js';
import { backdropSky, facing } from './sky-real.js';
import { moonSvg } from './moon-svg.js';
import { auroraStrength, eclipseToday, eclipseWords, kpNow, showerNight, showerNote } from './sky-events.js';

registerExtra({ key: 'realStars', label: 'Real constellations', def: false,
  hint: 'At night the stars behind the Music page are the ones really above your place, with faint lines joining the main constellations. Hover one on World › Sky view to see its name' });
registerExtra({ key: 'realMoon', label: 'Moon in the night sky', def: false,
  hint: 'The moon at its real phase, on the side of the sky it is in and higher as it climbs, while it is up at night' });
registerExtra({ key: 'meteorNights', label: 'Meteor nights', def: false,
  hint: 'A falling star now and then on clear nights, and many more on the nights the big meteor showers peak. The Weather page says which shower' });
registerExtra({ key: 'auroraSky', label: 'Aurora', def: false,
  hint: 'Soft green and violet curtains along the top at night when the northern or southern lights could reach your place. Checks NOAA once an hour at most, only at night' });
registerExtra({ key: 'eclipseMarks', label: 'Eclipses', def: false,
  hint: 'On the day of a solar or lunar eclipse you can see from your place, World › Sky view and the desk clock say so, with the time it peaks' });

const app = document.getElementById('app');
const RAD = Math.PI / 180;
const MIN = 60_000;

/** Your weather place, if Aster knows it. */
export const skyPlace = () => {
  const p = wxPlace ?? weatherNow().place;
  return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? p : null;
};
const sunAlt = (now, p) => SunCalc.getPosition(now, p.lat, p.lon).altitude / RAD;
function clearSky() {
  const c = weatherNow().wx?.current?.weather_code;
  return c == null || !['rain', 'storm', 'snow', 'cloud', 'fog'].includes(wxOf(c)[2]);
}

// ---------- Layers, made on first use (over the living background, under the album glow) ----------
let L = null;
function layers() {
  if (L) return L;
  const ambient = app.querySelector('.ambient');
  const mk = (cls, html = '') => {
    const d = document.createElement('div');
    d.className = cls;
    d.hidden = true;
    d.setAttribute('aria-hidden', 'true');
    d.innerHTML = html;
    ambient.insertBefore(d, ambient.querySelector('.album-light'));
    return d;
  };
  const sheet = '<div class="rs-sheet"><i class="rs-st"></i><i class="rs-tw"></i></div>';
  L = {
    stars: mk('real-stars', sheet + sheet),
    aurora: mk('sky-aurora', '<i></i><i></i>'),
    moon: mk('sky-moon'),
    meteor: mk('sky-meteor', '<i></i>'),
  };
  L.sheets = [...L.stars.querySelectorAll('.rs-sheet')];
  L.aurora.style.setProperty('--au-img', curtains());
  return L;
}

// The aurora's curtains, painted once into a small picture: soft rays rising from a glowing lower
// edge, green into violet, blurred while painting (never live). Each ray is painted a picture's
// width to either side too, so the picture repeats across the window without a seam.
function curtains() {
  const W = 700, Hh = 300;
  const c = document.createElement('canvas');
  c.width = W; c.height = Hh;
  const x = c.getContext('2d');
  const r = (a, b) => a + Math.random() * (b - a);
  x.filter = 'blur(9px)';
  for (let i = 0; i < 46; i++) {
    const cx = r(0, W), w = r(12, 46), h = r(110, 250), base = Hh - 60 + Math.sin(cx / 60) * 12;
    const g = x.createLinearGradient(0, base, 0, base - h);
    const a = r(0.12, 0.42);
    g.addColorStop(0, `rgba(125,255,176,${a})`);
    g.addColorStop(0.45, `rgba(79,224,160,${a * 0.55})`);
    g.addColorStop(0.8, `rgba(160,108,255,${a * 0.4})`);
    g.addColorStop(1, 'rgba(160,108,255,0)');
    x.fillStyle = g;
    for (const dx of [-W, 0, W]) x.fillRect(cx + dx - w / 2, base - h, w, h);
  }
  // The lower edge: a gently waving glow joining the rays together.
  x.filter = 'blur(14px)';
  x.fillStyle = 'rgba(141,255,192,0.28)';
  x.beginPath();
  x.moveTo(-40, Hh);
  for (let px = -40; px <= W + 40; px += 20) x.lineTo(px, Hh - 64 + Math.sin(px / 60) * 12);
  x.lineTo(W + 40, Hh - 40);
  x.lineTo(W + 40, Hh);
  x.closePath();
  x.fill();
  return `url("${c.toDataURL('image/webp', 0.85)}")`;
}

// ---------- Real constellations ----------
let starsKey = '', front = 0;
function drawStars(now, p) {
  const w = Math.max(256, Math.ceil(window.innerWidth / 64) * 64), h = Math.max(256, Math.ceil(window.innerHeight / 64) * 64);
  const key = `${w}x${h}|${p.lat.toFixed(2)},${p.lon.toFixed(2)}|${Math.floor(now / (4 * MIN))}`;
  if (key === starsKey) return;
  const first = !starsKey;
  starsKey = key;
  const sky = backdropSky(now, p.lat, p.lon, w, h);
  // The new picture goes on the hidden sheet, which then fades in over the old one.
  const next = first ? 0 : 1 - front;
  const s = L.sheets[next];
  s.style.setProperty('--rs-st', sky.steady);
  s.style.setProperty('--rs-tw', sky.twinkle);
  s.style.setProperty('--rs-w', `${w}px`);
  s.style.setProperty('--rs-h', `${h}px`);
  L.sheets.forEach((x, i) => x.classList.toggle('on', i === next));
  front = next;
}

// ---------- Moon ----------
// The nearest place to (x, y) where a moon of radius `r` is clear of the cover (and the visualizer
// round it), the song's name and the top bar's labels, wherever this window's shape and layout put them.
function clearSpot(x, y, r, rail) {
  const W = window.innerWidth, Hh = window.innerHeight;
  const boxes = [[el.art, r + 34], [el.meta, r + 10], [el.source, r + 8], [el.clock, r + 8]].map(([node, pad]) => {
    const b = node.getBoundingClientRect();
    return b.width && b.height ? [b.left - pad, b.top - pad, b.right + pad, b.bottom + pad] : null;
  }).filter(Boolean);
  const hit = (px, py) => boxes.some(([l, t, rt, b]) => px > l && px < rt && py > t && py < b);
  let best = [x, y], dist = Infinity;
  if (hit(x, y)) {
    const x1 = W - r - 10, y1 = Hh * 0.6;
    for (let py = r + 10; py <= y1; py += 6) {
      for (let px = rail + r + 10; px <= x1; px += 6) {
        const q = Math.hypot(px - x, py - y);
        if (q < dist && !hit(px, py)) { dist = q; best = [px, py]; }
      }
    }
  }
  return best.map(Math.round);
}
let moonKey = '';
function drawMoon(now, p) {
  const m = SunCalc.getMoonPosition(now, p.lat, p.lon);
  if (m.altitude <= 0) return false;
  const ill = SunCalc.getMoonIllumination(now);
  const d = Math.atan2(Math.sin(m.azimuth - facing(p.lat)), Math.cos(m.azimuth - facing(p.lat)));
  const W = window.innerWidth, Hh = window.innerHeight;
  const r = Math.round(Math.max(13, Math.min(24, Math.min(W, Hh) * 0.035)));
  // Across the part of the window beside the sidebar by its direction; higher as it climbs.
  const rail = document.getElementById('rail')?.offsetWidth ?? 0;
  const [x, y] = clearSpot(
    rail + (W - rail) * (0.5 + Math.max(-1, Math.min(1, d / (Math.PI / 2))) * 0.41),
    Hh * (0.36 - Math.min(1, m.altitude / (60 * RAD)) * 0.22), r, rail);
  const key = `${x}|${y}|${r}|${ill.fraction.toFixed(2)}|${ill.phase < 0.5}|${p.lat < 0}`;
  if (key !== moonKey) {
    moonKey = key;
    L.moon.style.left = `${x}px`;
    L.moon.style.top = `${y}px`;
    L.moon.style.setProperty('--m-r', `${r}px`);
    // Seen from the southern half of the world the moon is lit from the other side.
    L.moon.innerHTML = `<svg viewBox="${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}" width="${2 * r + 2}" height="${2 * r + 2}"${p.lat < 0 ? ' style="transform:scaleX(-1)"' : ''}>${moonSvg(0, 0, r, ill.phase, ill.fraction)}</svg>`;
  }
  return true;
}

// ---------- Meteors ----------
let meteorTimer = 0, meteorWant = false, meteorPeak = false;
function meteorLater() {
  clearTimeout(meteorTimer);
  meteorTimer = 0;
  if (!meteorWant) return;
  const s = meteorPeak ? [15, 45] : [120, 300];
  meteorTimer = setTimeout(fall, (s[0] + Math.random() * (s[1] - s[0])) * 1000);
}
function fall() {
  meteorTimer = 0;
  if (!meteorWant || document.hidden || app.classList.contains('unseen') || app.classList.contains('idle-on')) { meteorLater(); return; }
  const i = L.meteor.firstElementChild;
  const W = window.innerWidth, Hh = window.innerHeight;
  // Down and to one side, 20° to 45° below level, the bright head in front.
  // Starting in the left or right part of the window and falling outward, clear of the cover.
  const side = Math.random() < 0.5 ? 1 : -1, len = 70 + Math.random() * 90, slope = (20 + Math.random() * 25) * RAD;
  const rail = document.getElementById('rail')?.offsetWidth ?? 0;
  const x = rail + (W - rail) * (side > 0 ? 0.68 + Math.random() * 0.2 : 0.1 + Math.random() * 0.2), y = Hh * (0.04 + Math.random() * 0.3);
  const dist = 140 + Math.random() * 160;
  const dx = Math.cos(slope) * dist * side, dy = Math.sin(slope) * dist;
  const rot = Math.atan2(dy, dx) / RAD;
  i.style.width = `${len.toFixed(0)}px`;
  i.animate([
    { transform: `translate(${x}px, ${y}px) rotate(${rot}deg)`, opacity: 0 },
    { opacity: 0.9, offset: 0.25 },
    { transform: `translate(${x + dx}px, ${y + dy}px) rotate(${rot}deg)`, opacity: 0 },
  ], { duration: 700 + Math.random() * 500, easing: 'ease-in' });
  meteorLater();
}

// ---------- Aurora ----------
let auroraAsk = 0, located = false;
function aurora(want, p) {
  if (!want) { L.aurora.hidden = true; return; }
  // The K index arrives (or comes from the hour's copy) and the curtains follow.
  const at = ++auroraAsk;
  kpNow().then((k) => {
    if (at !== auroraAsk) return;
    const s = auroraStrength(k, p.lat, p.lon);
    L.aurora.hidden = !(s > 0);
    if (s > 0) L.aurora.style.setProperty('--au-k', s.toFixed(2));
  });
}

/** Called by ambience.js whenever the backdrop is re-checked (each minute, and on any change). */
export function skyNightUpdate({ quiet }) {
  const p = skyPlace();
  const anyOn = ['realStars', 'realMoon', 'meteorNights', 'auroraSky'].some(extra);
  // These need only your place, not the forecast: ask Windows for it once if Aster has none yet.
  if (!p && !located && (anyOn || extra('skyDay') || extra('eclipseMarks'))) {
    located = true;
    ensurePlace().then(() => window.dispatchEvent(new Event('aster:weather'))).catch(() => {});
  }
  if (!anyOn && !L) return;
  layers();
  const now = new Date();
  const alt = p ? sunAlt(now, p) : 0;
  const ok = Boolean(p) && !quiet;
  const starsOn = ok && extra('realStars') && alt < -7;
  if (starsOn) drawStars(now, p);
  L.stars.hidden = !starsOn;
  app.classList.toggle('rs-night', starsOn);
  L.moon.hidden = !(ok && extra('realMoon') && alt < -3 && drawMoon(now, p));
  aurora(ok && extra('auroraSky') && alt < -10 && !document.hidden, p);
  meteorPeak = Boolean(p && showerNight(p.lat, now));
  const want = ok && extra('meteorNights') && alt < -8 && !calm.matches && clearSky();
  L.meteor.hidden = !want;
  if (want !== meteorWant) { meteorWant = want; meteorLater(); }
}

/** Today's eclipse in words ({ title, when }) when Eclipses is on and one can be seen here, or null. */
export function eclipseNow(now = new Date()) {
  const p = skyPlace();
  const e = p && extra('eclipseMarks') ? eclipseToday(p.lat, p.lon, now) : null;
  return e ? eclipseWords(e, now) : null;
}
/** The same as one line for the desk clock, or ''. */
export function eclipseNote(now = new Date()) {
  const e = eclipseNow(now);
  return e ? `${e.title} · ${e.when}` : '';
}

// The cover changed size (another layout, the queue opening, back on the Music page): the moon finds
// its place again once things have settled.
let settle = 0;
new ResizeObserver(() => {
  if (!L || L.moon.hidden) return;
  clearTimeout(settle);
  settle = setTimeout(() => { const p = skyPlace(); if (p && !L.moon.hidden) drawMoon(new Date(), p); }, 500);
}).observe(el.art);

weatherNote(() => {
  const p = skyPlace();
  return p && extra('meteorNights') ? showerNote(p.lat) : '';
});
