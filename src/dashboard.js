// Dashboard mode (1.2), the main window's side. Opens and closes the dashboard
// window (dash.html, src/dash.js), and while it's open keeps it fed with what
// only the main window knows: the forecast and any weather alert. The player,
// PC readings, the focus timer and notes the dashboard reads for itself.
// Replaces the mini player: the same M key, and a button by the pin.

import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { LAYOUTS, dashLayout, dashOnTop } from './dashcfg.js';
import { extra } from './extras.js';
import { iconFor, weatherCheck, weatherNow, wxOf } from './weather.js';
import { toast } from './util.js';

let open = false;
export const dashOpen = () => open;

export async function toggleDash(on = !open) {
  if (on) {
    const L = LAYOUTS[dashLayout()];
    const x = Number(localStorage.getItem('dashX')), y = Number(localStorage.getItem('dashY'));
    const placed = localStorage.getItem('dashX') != null && Number.isFinite(x) && Number.isFinite(y);
    try {
      await invoke('dash_open', { w: L.w, h: L.h, x: placed ? x : null, y: placed ? y : null, onTop: dashOnTop(), hideMain: Boolean(extra('miniHideMain')) });
      open = true;
      feed();
    } catch (e) { toast(`Dashboard: ${e}`); }
  } else {
    await invoke('dash_close', { showMain: true }).catch(console.error);
  }
  sync();
}

// ---------- The day: weather and alerts ----------
let alerts = [];
let alertsAt = 0;
let alertsFor = '';
const hourLabel = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric' });

export function day() {
  const { wx, place, err } = weatherNow();
  const out = { place: place?.name ?? '', now: null, hours: [], sunrise: null, sunset: null, alert: alerts[0] ?? null, failed: !wx && Boolean(err) };
  if (!wx) return out;
  const c = wx.current, d = wx.daily, h = wx.hourly;
  out.now = {
    temp: c.temperature_2m, kind: iconFor(c.weather_code, c.is_day), text: wxOf(c.weather_code)[1],
    hi: d.temperature_2m_max[0] ?? null, lo: d.temperature_2m_min[0] ?? null,
  };
  out.sunrise = d.sunrise[0] ?? null;
  out.sunset = d.sunset[0] ?? null;
  // Every three hours from now: four steps
  const nowKey = c.time.slice(0, 13);
  const i0 = Math.max(0, h.time.findIndex((t) => t.slice(0, 13) === nowKey));
  for (let k = 1; k <= 4; k++) {
    const i = i0 + k * 3;
    if (i >= h.time.length) break;
    out.hours.push({ t: hourLabel(h.time[i]), kind: iconFor(h.weather_code[i], h.is_day[i]), temp: h.temperature_2m[i] });
  }
  return out;
}

async function checkAlerts() {
  const p = weatherNow().place;
  if (!p) return;
  const key = `${p.lat},${p.lon}`;
  if (key === alertsFor && Date.now() - alertsAt < 5 * 60_000) return;
  alertsFor = key;
  alertsAt = Date.now();
  try {
    const list = await invoke('weather_alerts', { lat: p.lat, lon: p.lon });
    alerts = list.filter((a) => !a.ends || new Date(a.ends) > new Date());
  } catch { /* keep the last answer */ }
}

async function feed() {
  if (!open) return;
  await checkAlerts();
  emitTo('dash', 'dash-day', day()).catch(() => {});
}

// While it's open: the forecast stays fresh even with the main window hidden.
setInterval(() => {
  if (!open) return;
  weatherCheck();
  feed();
}, 60_000);
window.addEventListener('aster:weather', () => feed());

// The button by the pin shows whether it's open.
function sync() {
  const b = document.getElementById('dash-btn');
  if (b) b.setAttribute('aria-pressed', String(open));
}

export async function initDashboard({ settings }) {
  await listen('overlay-ready', (e) => {
    if (e.payload?.label !== 'dash') return;
    open = true;
    sync();
    feed();
  });
  await listen('dash-closed', () => {
    open = false;
    sync();
    settings();
  });
  document.getElementById('dash-btn')?.addEventListener('click', () => toggleDash());
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyM' || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.target.closest('input, textarea, select, [contenteditable], .menu, .setup, .mp-sheet, .keys-ov')) return;
    toggleDash();
  });
}
