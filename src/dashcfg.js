// Dashboard mode (1.2): what both windows agree on. The layouts, the panels you
// can pick, and where the choices are kept (localStorage, which the main window
// and the dashboard share). A change in either window is announced to the other
// with a 'dash-config' event.

import { emit } from '@tauri-apps/api/event';

/** Window sizes in logical pixels, and how many panels fit beside the player. */
export const LAYOUTS = {
  compact: { label: 'Compact', w: 720, h: 210, cap: 2 },
  wide: { label: 'Wide', w: 960, h: 230, cap: 3 },
  two: { label: 'Two rows', w: 960, h: 440, cap: 6 },
  // 1.6: the whole window is a clock (dash-desk.js), for a second screen or the bedside.
  desk: { label: 'Desk clock', w: 800, h: 480, cap: 0 },
};
export const PANELS = [
  { id: 'time', label: 'Time', group: 'day' },
  { id: 'weather', label: 'Weather', group: 'day' },
  { id: 'hours', label: 'Next hours', group: 'day' },
  { id: 'focus', label: 'Focus timer', group: 'day' },
  { id: 'note', label: 'A note', group: 'day' },
  { id: 'recap', label: 'Week in music', group: 'day' },
  { id: 'play', label: 'Play time', group: 'day' },
  { id: 'pc', label: 'CPU and GPU', group: 'pc' },
  { id: 'mem', label: 'Memory and drive', group: 'pc' },
  { id: 'cool', label: 'Fans and network', group: 'pc' },
];
const IDS = new Set(PANELS.map((p) => p.id));

// Plugin cards (1.3) are panels too, saved as "plugin:<id>/<card>" in the same list. Each window
// says which ones exist right now (enabled plugins only). A saved one whose plugin is off is
// hidden, not forgotten, so turning the plugin back on brings its panel back where it was.
let plugged = []; // [{ id, label }]
export const isPluginPanel = (id) => typeof id === 'string' && id.startsWith('plugin:');
export const pluginPanels = () => plugged.map((c) => ({ ...c, group: 'plugins' }));
export function setPluginPanels(list) { plugged = list; }
const known = (id) => IDS.has(id) || plugged.some((c) => c.id === id);
export const DEF_PANELS = ['weather', 'pc', 'mem', 'hours', 'time', 'cool'];

export function dashLayout() {
  const v = localStorage.getItem('dashLayout');
  return LAYOUTS[v] ? v : 'two';
}
function savedPanels() {
  try {
    const v = JSON.parse(localStorage.getItem('dashPanels'));
    if (Array.isArray(v)) return v.filter((id) => IDS.has(id) || isPluginPanel(id));
  } catch { /* the defaults */ }
  return [...DEF_PANELS];
}
export const dashPanels = () => savedPanels().filter(known);
export const dashOnTop = () => localStorage.getItem('dashOnTop') !== '0';

function changed() {
  emit('dash-config', {}).catch(() => {});
  window.dispatchEvent(new CustomEvent('aster:dash'));
}
export function setDashLayout(v) {
  if (!LAYOUTS[v]) return;
  localStorage.setItem('dashLayout', v);
  changed();
}
export function setDashPanels(list) {
  const shown = list.filter(known);
  const hidden = savedPanels().filter((id) => isPluginPanel(id) && !known(id));
  localStorage.setItem('dashPanels', JSON.stringify([...shown, ...hidden]));
  changed();
}
/** Add a panel at the end, or take it out. */
export function toggleDashPanel(id) {
  const list = dashPanels();
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.push(id);
  setDashPanels(list);
}
export function setDashOnTop(on) {
  localStorage.setItem('dashOnTop', on ? '1' : '0');
  changed();
}

// ---------- Temperatures, as you like them (Settings › PC stats) ----------
export const tempUnit = () => (localStorage.getItem('tempUnit') === 'c' ? 'c' : 'f');
/** 54.2 (°C) → "130°F" or "54°C"; null → "–". */
export function fmtTemp(c, unit = tempUnit()) {
  if (c == null || !Number.isFinite(c)) return '–';
  return unit === 'c' ? `${Math.round(c)}°C` : `${Math.round(c * 9 / 5 + 32)}°F`;
}
/** The colour a temperature reads in: teal, amber from 80 °C (176 °F), red from 90 °C (194 °F). */
export const heatOf = (c) => (c == null ? '' : c >= 90 ? 'hot' : c >= 80 ? 'warm' : 'ok');

// ---------- Weather pictographs (the dashboard and My page) ----------
const CLOUD = (y, fill) => `<path d="M13 ${y}h21a8 8 0 0 0 0-16 11 11 0 0 0-21 3 6.5 6.5 0 0 0 0 13z" fill="${fill}"/>`;
const PICT = {
  sun: '<circle cx="24" cy="24" r="9" fill="#ffd36a"/><path d="M24 5v6M24 37v6M5 24h6M37 24h6M10.6 10.6l4.2 4.2M33.2 33.2l4.2 4.2M10.6 37.4l4.2-4.2M33.2 14.8l4.2-4.2" stroke="#ffd36a" stroke-width="3" stroke-linecap="round"/>',
  moon: '<path d="M33 31.5A13 13 0 0 1 19.5 12 13 13 0 1 0 33 31.5z" fill="#e8e2c4"/>',
  partly: `<circle cx="30" cy="17" r="7" fill="#ffd36a"/>${CLOUD(36, '#dfe6f2').replace('M13 36', 'M14 36')}`,
  cloud: CLOUD(33, '#cdd5e4'),
  fog: `${CLOUD(27, '#cdd5e4')}<path d="M10 34h28M14 40h20" stroke="#aeb8cc" stroke-width="3" stroke-linecap="round"/>`,
  rain: `${CLOUD(29, '#b9c4d8')}<path d="M17 34l-2 6M25 34l-2 6M33 34l-2 6" stroke="#6fb3ff" stroke-width="3" stroke-linecap="round"/>`,
  snow: `${CLOUD(28, '#dfe6f2')}<circle cx="16" cy="35" r="2.4" fill="#fff"/><circle cx="24" cy="39" r="2.4" fill="#fff"/><circle cx="32" cy="35" r="2.4" fill="#fff"/><circle cx="20" cy="43" r="2" fill="#fff"/><circle cx="28" cy="44" r="2" fill="#fff"/>`,
  storm: `${CLOUD(28, '#9aa5bb')}<path d="M25 30l-5 8h6l-3 7" fill="none" stroke="#ffd36a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`,
};
const NAMES = { sun: 'Clear', moon: 'Clear', partly: 'Partly cloudy', cloud: 'Cloudy', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Storms' };
export const pictograph = (kind, size) => `<svg class="wx-pict" role="img" aria-label="${NAMES[kind] ?? 'Weather'}" width="${size}" height="${size}" viewBox="0 0 48 48">${PICT[kind] ?? PICT.cloud}</svg>`;
