// Weather that moves (1.8, under Living background in Settings › Appearance › Background and weather, all off
// at first). Nothing new is fetched: MET Norway's forecast already carries the wind.
// - With the wind: rain and snow, behind the pages and down the sidebar, fall at the slant the
//   real wind gives them (direction and speed), and the clouds and fog drift the way it blows, faster in a strong wind.
// - Storm glow: during thunder the clouds glow softly from inside now and then. A slow swell
//   and fade over seconds, never a flash.
// - Frost: below freezing, faint frost grows in from the window's corners, more the colder it
//   is, and melts away when it warms up.
// The backdrop faces the equator (as the night sky does), so a wind from the east blows the
// rain to the right in the northern half of the world and to the left in the southern.
import { registerExtra, extra } from './extras.js';
import { skyWeather, wxOf } from './weather.js';
import { showAllWeather } from './debug.js';
import { rain } from './sky-tiles.js';

registerExtra({ key: 'skyWind', label: 'Weather moves with the wind', def: false, parent: 'livingBg',
  hint: 'Rain and snow slant with the real wind where you are, and the clouds drift the way it blows' });
registerExtra({ key: 'skyStorm', label: 'Storm glow', def: false, parent: 'livingBg',
  hint: 'During thunder the clouds glow softly from within now and then. A slow, gentle glow, never a flash' });
registerExtra({ key: 'skyFrost', label: 'Frost', def: false, parent: 'livingBg',
  hint: 'Below freezing, faint frost creeps in from the corners of the window, and melts when it warms up' });

const app = document.getElementById('app');
const RAD = Math.PI / 180;
// Upright rain for the windy look: the wind's slant then comes from turning the whole layer.
app.style.setProperty('--rain-sky-up', rain(420, 420, 1700, 0.16, 0.65, 0));

// Frost from the top-left corner (the other three are mirrored copies), drawn once: fern-like
// fronds that curve out from the corner, each with rows of finer and finer needles that shorten
// towards its tip, over a scatter of tiny crystals.
function frostTile() {
  const S = 320;
  const r = (a, b) => a + Math.random() * (b - a);
  const paths = ['', '', '']; // stems, needles, the needles' own needles: each finer and fainter
  const frond = (x, y, ang, len, level, bend) => {
    const steps = level === 0 ? 14 : level === 1 ? 6 : 1;
    let d = `M${x.toFixed(1)} ${y.toFixed(1)}`;
    for (let k = 1; k <= steps; k++) {
      ang += bend / steps;
      x += Math.cos(ang) * (len / steps); y += Math.sin(ang) * (len / steps);
      d += `L${x.toFixed(1)} ${y.toFixed(1)}`;
      if (level === 2 || k === steps) continue;
      const left = 1 - k / steps; // needles shorten towards the tip
      for (const side of [-1, 1]) frond(x, y, ang + side * r(0.85, 1.05), len * (level ? 0.34 : 0.3) * (0.25 + left) * r(0.75, 1.1), level + 1, side * -0.25);
    }
    paths[level] += d;
  };
  for (let i = 0; i < 9; i++) {
    const a = 0.08 + (i / 8) * (Math.PI / 2 - 0.16) + r(-0.05, 0.05);
    frond(r(-6, 4), r(-6, 4), a, r(110, 215), 0, r(-0.35, 0.35));
  }
  let dots = '';
  for (let i = 0; i < 70; i++) {
    const q = Math.pow(Math.random(), 1.6) * S * 0.75, a = r(0, Math.PI / 2);
    dots += `<circle cx="${(Math.cos(a) * q).toFixed(1)}" cy="${(Math.sin(a) * q).toFixed(1)}" r="${r(0.4, 0.95).toFixed(2)}" fill="#fff" fill-opacity="${r(0.15, 0.5).toFixed(2)}"/>`;
  }
  const line = (d, w, o) => `<path d="${d}" stroke="#eaf4ff" stroke-opacity="${o}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${S}' height='${S}'>${line(paths[2], 0.45, 0.3)}${line(paths[1], 0.6, 0.4)}${line(paths[0], 0.9, 0.5)}${dots}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

let frost = null;
function frostEl() {
  if (frost) return frost;
  frost = document.createElement('div');
  frost.className = 'sky-frost';
  frost.setAttribute('aria-hidden', 'true');
  frost.innerHTML = '<i class="f-tl"></i><i class="f-tr"></i><i class="f-bl"></i><i class="f-br"></i>';
  frost.style.setProperty('--frost-img', frostTile());
  app.querySelector('.ambient').append(frost);
  return frost;
}

// Its own switch, or a test sky showing everything (Settings › Debug).
const wants = (key) => extra(key) || showAllWeather();

/** The wind as the backdrop sees it: across (-1 left .. 1 right, times its speed in m/s). */
function windAcross(lat) {
  const c = skyWeather();
  if (c?.wind_from == null || c?.wind_ms == null) return null;
  return Math.sin(c.wind_from * RAD) * c.wind_ms * (lat < 0 ? -1 : 1);
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Turns a falling layer that covers `w` by `h` by `deg`, and says how far past each edge it must
// reach so that no corner is left bare (in steps of 64 px, so small changes don't move the drops).
function slant(el, w, h, deg) {
  const a = Math.abs(deg) * RAD;
  const past = (along, across) => `${Math.ceil(Math.max(0, (across * Math.sin(a) - along * (1 - Math.cos(a))) / 2) / 64) * 64}px`;
  el.style.setProperty('--fall-rot', `${deg.toFixed(1)}deg`);
  el.style.setProperty('--fall-x', past(w, h));
  el.style.setProperty('--fall-y', past(h, w));
}

/**
 * Called by ambience.js with the living background's state: `on` (it shows), `sky` (its layer),
 * `rail` and `railW` (the sidebar's falling layer and its width), `fall` (rain, snow or neither),
 * `lat` (your place's latitude, or null).
 */
export function skyWxUpdate({ on, sky, rail, railW, fall, lat }) {
  const c = skyWeather();
  // With the wind
  const across = on && wants('skyWind') && lat != null ? windAcross(lat) : null;
  sky.dataset.wind = rail.dataset.wind = across == null ? '' : '1';
  if (across != null) {
    // A raindrop falls about 7 m/s, a snowflake about 1.5: the wind tips them that much.
    const tilt = fall === 'snow' ? clamp(Math.atan(across / 1.5) / RAD, -45, 45) : clamp(Math.atan(across / 7) / RAD, -35, 35);
    slant(sky, window.innerWidth, window.innerHeight, -tilt);
    slant(rail, railW, window.innerHeight, -tilt);
    const speed = Math.abs(across);
    sky.style.setProperty('--cloud-dir', across > 0 ? 'reverse' : 'normal');
    // In steps of half a minute, so a small change in the wind doesn't restart the drift every check.
    sky.style.setProperty('--cloud-t', `${Math.round(clamp(1000 / Math.max(1, speed), 90, 420) / 30) * 30}s`);
  }
  // Storm glow
  const k = c?.weather_code == null ? '' : wxOf(c.weather_code)[2];
  sky.dataset.storm = on && wants('skyStorm') && k === 'storm' ? '1' : '';
  // Frost: from 0 °C (32 °F) down, fuller the colder, to about -11 °C.
  const f = c?.temperature_2m;
  const cold = on && wants('skyFrost') && typeof f === 'number' && f <= 32;
  if (cold || frost) {
    const el = frostEl();
    el.classList.toggle('on', cold);
    if (cold) el.style.setProperty('--frost-k', clamp(0.5 + (32 - f) / 40, 0.5, 1).toFixed(2));
  }
}
