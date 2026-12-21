// Weather that moves (1.8, under Living background in Settings › Appearance › Effects, all off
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
import { weatherNow, wxOf } from './weather.js';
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
app.style.setProperty('--rain-sky-up', rain(300, 300, 2250, 0.15, 0.4, 0));

// Frost from the top-left corner (the other three are mirrored copies): fine feathery strands
// that branch as they grow, drawn once.
function frostTile() {
  const S = 320;
  const r = (a, b) => a + Math.random() * (b - a);
  let d = '';
  const grow = (x, y, ang, len, depth) => {
    const x2 = x + Math.cos(ang) * len, y2 = y + Math.sin(ang) * len;
    d += `M${x.toFixed(1)} ${y.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    if (depth <= 0) return;
    const n = 2 + Math.floor(Math.random() * 2);
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1), bx = x + (x2 - x) * t, by = y + (y2 - y) * t;
      grow(bx, by, ang + (k % 2 ? 1 : -1) * r(0.8, 1.1), len * r(0.25, 0.4), depth - 1);
    }
    grow(x2, y2, ang + r(-0.35, 0.35), len * r(0.5, 0.7), depth - 1);
  };
  for (let i = 0; i < 26; i++) {
    const a = r(0.05, Math.PI / 2 - 0.05);
    grow(r(0, 30) * Math.sin(a), r(0, 30) * Math.cos(a), a, r(30, 95), 3);
  }
  let dots = '';
  for (let i = 0; i < 90; i++) {
    const q = Math.pow(Math.random(), 1.8) * S * 0.75, a = r(0, Math.PI / 2);
    dots += `<circle cx="${(Math.cos(a) * q).toFixed(1)}" cy="${(Math.sin(a) * q).toFixed(1)}" r="${r(0.5, 1.4).toFixed(2)}" fill="#fff" fill-opacity="${r(0.2, 0.6).toFixed(2)}"/>`;
  }
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${S}' height='${S}'><path d="${d}" stroke="#eef6ff" stroke-opacity=".3" stroke-width=".6" stroke-linecap="round" fill="none"/>${dots}</svg>`;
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

/** The wind as the backdrop sees it: across (-1 left .. 1 right, times its speed in m/s). */
function windAcross(lat) {
  const c = weatherNow().wx?.current;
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
  const c = weatherNow().wx?.current;
  // With the wind
  const across = on && extra('skyWind') && lat != null ? windAcross(lat) : null;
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
  sky.dataset.storm = on && extra('skyStorm') && k === 'storm' ? '1' : '';
  // Frost: from 0 °C (32 °F) down, fuller the colder, to about -11 °C.
  const f = c?.temperature_2m;
  const cold = on && extra('skyFrost') && typeof f === 'number' && f <= 32;
  if (cold || frost) {
    const el = frostEl();
    el.classList.toggle('on', cold);
    if (cold) el.style.setProperty('--frost-k', clamp(0.5 + (32 - f) / 40, 0.5, 1).toFixed(2));
  }
}
