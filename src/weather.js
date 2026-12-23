// Weather from MET Norway (api.met.no, free for any use with credit) for the
// place you picked (or near you). fromMet() turns its forecast into the shape
// the page draws: current, hourly and daily, in your own time zone.

import { invoke } from '@tauri-apps/api/core';
import SunCalc from 'suncalc';
import { emptyState, esc, loadingState, readJson } from './util.js';
import { isGaming } from './launcher.js';
import { iconFor, wxOf, wxSvg } from './wx-icons.js';
import { testingWeather, withTestWeather } from './debug.js';
// "Try again" on the error card
document.addEventListener('click', (e) => { if (e.target.closest('[data-act="wx-retry"]')) weatherCheck(true); });

// ---------- Weather ----------
// MET Norway's symbol names (less _day, _night, _polartwilight) as the codes above.
function metCode(symbol) {
  const s = String(symbol ?? '').replace(/_(day|night|polartwilight)$/, '');
  if (s.includes('thunder')) return 95;
  const showers = s.includes('showers');
  if (s.includes('sleet')) return showers ? 83 : 68;
  if (s.includes('snow')) return showers ? 85 : s.startsWith('heavy') ? 75 : s.startsWith('light') ? 71 : 73;
  if (s.includes('rain')) return showers ? (s.startsWith('heavy') ? 82 : s.startsWith('light') ? 80 : 81) : s.startsWith('heavy') ? 65 : s.startsWith('light') ? 61 : 63;
  return { clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45 }[s] ?? 3;
}
const pad = (n) => String(n).padStart(2, '0');
const localDay = (t) => `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
const localIso = (t) => `${localDay(t)}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
const toF = (c) => c * 9 / 5 + 32;
// Feels like: the US Weather Service's heat index when hot, wind chill when cold.
function feelsLike(f, rh, mph) {
  if (f >= 80 && rh != null) {
    return -42.379 + 2.04901523 * f + 10.14333127 * rh - 0.22475541 * f * rh - 6.83783e-3 * f * f
      - 5.481717e-2 * rh * rh + 1.22874e-3 * f * f * rh + 8.5282e-4 * f * rh * rh - 1.99e-6 * f * f * rh * rh;
  }
  if (f <= 50 && mph > 3) return 35.74 + 0.6215 * f - 35.75 * mph ** 0.16 + 0.4275 * f * mph ** 0.16;
  return f;
}
const isDay = (t, lat, lon) => (SunCalc.getPosition(t, lat, lon).altitude > 0 ? 1 : 0);

function fromMet(met, lat, lon) {
  const ts = (met?.properties?.timeseries ?? []).map((e) => ({ t: new Date(e.time), d: e.data }));
  if (!ts.length) throw new Error('The weather service sent no forecast');
  const now = Date.now();
  const cur = [...ts].reverse().find((e) => e.t.getTime() <= now) ?? ts[0];
  const det = cur.d.instant.details;
  const tempF = toF(det.air_temperature), mph = (det.wind_speed ?? 0) * 2.23694;
  const current = {
    time: localIso(cur.t),
    temperature_2m: tempF,
    apparent_temperature: feelsLike(tempF, det.relative_humidity, mph),
    relative_humidity_2m: det.relative_humidity,
    wind_speed_10m: mph,
    // For the backdrop's rain, snow and clouds (1.8): where the wind comes from (degrees, 0 north) and its speed in m/s.
    wind_from: det.wind_from_direction ?? null,
    wind_ms: det.wind_speed ?? null,
    weather_code: metCode((cur.d.next_1_hours ?? cur.d.next_6_hours)?.summary?.symbol_code),
    is_day: isDay(cur.t, lat, lon),
  };
  // Hour by hour while the forecast has hourly steps (about two and a half days)
  const hourly = { time: [], temperature_2m: [], weather_code: [], precipitation_probability: [], is_day: [] };
  for (const e of ts) {
    if (!e.d.next_1_hours) break;
    hourly.time.push(localIso(e.t));
    hourly.temperature_2m.push(toF(e.d.instant.details.air_temperature));
    hourly.weather_code.push(metCode(e.d.next_1_hours.summary?.symbol_code));
    hourly.precipitation_probability.push(e.d.next_1_hours.details?.probability_of_precipitation ?? null);
    hourly.is_day.push(isDay(e.t, lat, lon));
  }
  // Day by day in your time zone: highs, lows, the midday sky, the most rain chance
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [], precipitation_sum: [], sunrise: [], sunset: [] };
  const byDay = new Map();
  // The forecast can start an hour back, so just after midnight that hour would pass for today.
  // (No later than the last hour there is, so a PC clock set wrong still gets a day.)
  const today = localDay(new Date(Math.min(now, ts.at(-1).t.getTime())));
  for (const e of ts) {
    const k = localDay(e.t);
    if (k < today) continue;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  for (const [k, list] of [...byDay].slice(0, 6)) {
    // Highs and lows from the readings inside this day. A 6-hour max or min only counts
    // when its whole window falls inside the day too: one that runs past midnight would
    // lend tomorrow's numbers to today, and the day would disagree with its own hours.
    const inside = (e) => localDay(new Date(e.t.getTime() + 6 * 3600_000 - 1)) === k;
    const temps = list.flatMap((e) => [e.d.instant.details.air_temperature,
      ...(inside(e) ? [e.d.next_6_hours?.details?.air_temperature_max, e.d.next_6_hours?.details?.air_temperature_min] : [])])
      .filter((v) => typeof v === 'number');
    const noon = list.reduce((a, b) => (Math.abs(b.t.getHours() - 12) < Math.abs(a.t.getHours() - 12) ? b : a));
    const rain = list.map((e) => (e.d.next_1_hours ?? e.d.next_6_hours)?.details?.probability_of_precipitation).filter((v) => typeof v === 'number');
    // MET Norway only forecasts the chance of rain for the Nordic countries. Everywhere
    // else, add up the rain it expects instead: hourly steps where it has them, else 6-hourly.
    const hourly1 = list.filter((e) => e.d.next_1_hours);
    const amounts = (hourly1.length ? hourly1.map((e) => e.d.next_1_hours) : list.map((e) => e.d.next_6_hours))
      .map((n) => n?.details?.precipitation_amount).filter((v) => typeof v === 'number');
    const sun = SunCalc.getTimes(new Date(`${k}T12:00`), lat, lon);
    daily.time.push(k);
    daily.temperature_2m_max.push(toF(Math.max(...temps)));
    daily.temperature_2m_min.push(toF(Math.min(...temps)));
    daily.weather_code.push(metCode((noon.d.next_6_hours ?? noon.d.next_1_hours)?.summary?.symbol_code));
    daily.precipitation_probability_max.push(rain.length ? Math.max(...rain) : null);
    daily.precipitation_sum.push(amounts.length ? amounts.reduce((a, b) => a + b, 0) : null);
    daily.sunrise.push(Number.isNaN(sun.sunrise.getTime()) ? null : localIso(sun.sunrise));
    daily.sunset.push(Number.isNaN(sun.sunset.getTime()) ? null : localIso(sun.sunset));
  }
  return { current, hourly, daily };
}

/** Today's rain in words. MET Norway gives a chance of rain only for the Nordic countries, so
 *  elsewhere it's the amount expected: { chance: '40%' } or { amount: '1.9 in' }, 'None' or '–'. */
export function rainToday(d) {
  const chance = d.precipitation_probability_max?.[0];
  if (chance != null) return { chance: `${Math.round(chance)}%` };
  const mm = d.precipitation_sum?.[0];
  const inches = mm == null ? null : mm / 25.4;
  return { amount: inches == null ? '–' : inches < 0.01 ? 'None' : `${inches < 0.1 ? inches.toFixed(2) : inches.toFixed(1)} in` };
}

export let wxPlace = readJson('wxPlace'); // { name, lat, lon, auto }
let wx = null;                      // last forecast
export { iconFor, wxOf, wxSvg };
// What the app shows: the real forecast, or the same one under a test sky (Settings › About › Test tools).
const shownWx = () => (wx && testingWeather() ? { ...wx, current: withTestWeather(wx.current) } : wx);
export const weatherNow = () => ({ wx: shownWx(), place: wxPlace, err: wxError, at: wxAt, tried: wxTried, kind: wxKind() });
/** The weather right now for the backdrop: a test sky works even before a forecast has arrived. */
export const skyWeather = () => (testingWeather() ? withTestWeather(wx?.current ?? {}) : wx?.current ?? null);
let wxAt = 0;      // when the forecast on screen arrived
let wxTried = 0;   // when Aster last asked for one
let wxError = null;
// Every 10 minutes while Aster is on screen; every 30 while a game runs, to leave it the PC.
const wxEvery = () => (isGaming() ? 30 : 10) * 60_000;
/** The status mark for the weather (design spec › Status): offline, down, setup or ok. */
function wxKind() {
  if (!wxError) return 'ok';
  if (wxError.includes('where you are')) return 'setup';
  return /reach|internet|network|connect/i.test(wxError) ? 'offline' : 'down';
}
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};
/** One line saying how fresh the weather is, for the Weather page and My page. */
export function wxStatus() {
  if (testingWeather()) return { kind: 'ok', text: 'Test weather · Settings › About › Test tools' };
  if (!wxError) return { kind: 'ok', text: `Updated ${ago(wxAt)}${isGaming() ? ' · every 30 min while you play' : ''}` };
  const why = wxKind() === 'offline' ? 'Offline' : wxKind() === 'setup' ? 'No place set' : "Can't reach MET Norway";
  return { kind: wxKind(), text: wx ? `${why} · from ${new Date(wxAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : why };
}
let wxBusy = false;

// main.js says when the weather is on screen.
let shown = () => false;
export function weatherShownWhen(fn) { shown = fn; }
// A small line under the forecast from another feature (Meteor nights names a shower peaking tonight).
let noteFn = () => '';
export function weatherNote(fn) { noteFn = fn; }

export async function weatherCheck(force = false) {
  if (!shown() || wxBusy) return;
  // Still fresh: only the "Updated … ago" line can have changed (the page and everything that
  // follows the forecast are redrawn only when a new one arrives or a fetch fails).
  const newDay = wx && localDay(new Date(wxAt)) !== localDay(new Date());
  if (!force && wx && !newDay && Date.now() - wxAt < wxEvery()) return renderStatus();
  // After a failure, wait a couple of minutes before asking again (Try again asks at once).
  if (!force && wxError && Date.now() - wxTried < 2 * 60_000) return;
  wxBusy = true;
  wxTried = Date.now();
  if (!wx && (force || !wxError)) { wxError = null; renderWeather(); } // show the loading shapes, not a blank page
  try {
    const asked = await ensurePlace();
    const got = fromMet(await invoke('weather', { lat: asked.lat, lon: asked.lon }), asked.lat, asked.lon);
    // The place changed while this was loading: don't file it under the new one.
    if (asked !== wxPlace) { wxBusy = false; return weatherCheck(true); }
    wx = got;
    wxAt = Date.now();
    wxError = null;
  } catch (e) {
    wxError = String(e);
    console.error('weather', e);
  } finally {
    wxBusy = false;
  }
  renderWeather();
  window.dispatchEvent(new Event('aster:weather'));
}
setInterval(() => { if (!document.hidden) weatherCheck(); }, 60_000);

// The Weather page (design spec, section 5): place and condition, a big
// temperature, high/low and feels-like, 6 hours, 5 days with a range bar, then
// chance of rain, humidity, sunrise and sunset. Small windows show 4 hours
// and 3 days (styles/pages.css). Everything from outside is escaped or a number.
const r = (v) => Math.round(Number(v));
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function renderWeather() {
  for (const box of document.querySelectorAll('.wx-page')) {
    if (!wx) {
      box.classList.remove('st-stale');
      box.innerHTML = wxError?.includes('where you are')
        ? emptyState('cloud', 'Where should the weather be for?', 'Search a city under Settings › Weather and alerts › Place, or turn on location in Windows.', '<button type="button" class="empty-b" data-go="settings:weather/place">Open Settings</button>')
        : wxError
        ? emptyState('cloud', "Weather isn't available right now", wxKind() === 'offline'
          ? 'Aster can\'t reach the internet. It tries again by itself every 2 minutes and fills in as soon as it can.'
          : 'The weather service isn\'t answering. Aster tries again by itself every 2 minutes.',
          `<span class="empty-row"><button type="button" class="empty-b" data-act="wx-retry">Try again</button><span class="empty-when">Last tried ${esc(new Date(wxTried).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span></span>`)
        : loadingState('weather', 'Getting the weather…');
      continue;
    }
    const { current: c, daily: d, hourly: h } = shownWx();
    const [, text] = wxOf(c.weather_code);
    const place = esc(wxPlace?.name ?? '');
    // Now, then the next five hours
    const nowKey = c.time.slice(0, 13);
    const start = Math.max(0, h.time.findIndex((t) => t.slice(0, 13) === nowKey));
    const hours = [];
    for (let i = start; i < start + 6 && i < h.time.length; i++) {
      const label = i === start ? 'Now' : new Date(h.time[i]).toLocaleTimeString([], { hour: 'numeric' });
      const temp = i === start ? c.temperature_2m : h.temperature_2m[i];
      hours.push(`<div class="wx-tile"><span class="wx-lbl">${esc(label)}</span>${wxSvg(iconFor(i === start && testingWeather() ? c.weather_code : h.weather_code[i], h.is_day?.[i] ?? 1), 20)}<span class="wx-t">${r(temp)}°</span></div>`);
    }
    // Tomorrow and the four days after, on one shared scale
    const days = [];
    const idx = [1, 2, 3, 4, 5].filter((i) => i < d.time.length);
    const lo = Math.min(...idx.map((i) => d.temperature_2m_min[i]));
    const hi = Math.max(...idx.map((i) => d.temperature_2m_max[i]));
    const span = Math.max(1, hi - lo);
    for (const i of idx) {
      const name = i === 1 ? 'Tomorrow' : new Date(`${d.time[i]}T12:00`).toLocaleDateString([], { weekday: 'long' });
      const a = ((d.temperature_2m_min[i] - lo) / span) * 100, w = ((d.temperature_2m_max[i] - d.temperature_2m_min[i]) / span) * 100;
      days.push(`<div class="wx-day"><span class="wx-dname">${esc(name)}</span>${wxSvg(iconFor(d.weather_code?.[i], 1), 18)}<span class="wx-lo">${r(d.temperature_2m_min[i])}°</span><span class="wx-range"><span style="margin-left:${a.toFixed(1)}%;width:${Math.max(4, w).toFixed(1)}%"></span></span><span class="wx-hi">${r(d.temperature_2m_max[i])}°</span></div>`);
    }
    // The next 24 hours as one curve, with the chance of rain as bars under it
    const n24 = Math.min(25, h.time.length - start);
    let chart = '';
    if (n24 >= 12) {
      const T = Array.from({ length: n24 }, (_, k) => k === 0 ? c.temperature_2m : h.temperature_2m[start + k]);
      const P = Array.from({ length: n24 }, (_, k) => h.precipitation_probability?.[start + k] ?? 0);
      const tLo = Math.min(...T), tHi = Math.max(...T), tSpan = Math.max(4, tHi - tLo);
      const X = (k) => (k / (n24 - 1)) * 480, Y = (t) => 78 - ((t - tLo) / tSpan) * 58;
      const pts = T.map((t, k) => [X(k), Y(t)]);
      // A smooth line through the points (Catmull-Rom as cubic Béziers)
      let line = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
      for (let k = 0; k < pts.length - 1; k++) {
        const p0 = pts[k - 1] ?? pts[k], p1 = pts[k], p2 = pts[k + 1], p3 = pts[k + 2] ?? p2;
        line += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
      }
      const bars = P.map((v, k) => v >= 5 ? `<rect x="${(X(k) - 6).toFixed(1)}" y="${(120 - v * 0.3).toFixed(1)}" width="12" height="${(v * 0.3).toFixed(1)}" rx="2"/>` : '').join('');
      const hiK = T.indexOf(tHi), loK = T.indexOf(tLo);
      const mark = (k, below) => `<span class="${below ? 'lo' : 'hi'}" style="left:${Math.min(96, Math.max(4, (X(k) + 6) / 4.92)).toFixed(1)}%;top:${((Y(T[k]) + 14) / 1.36).toFixed(1)}%">${r(T[k])}°</span>`;
      const ticks = [0, 6, 12, 18, 24].filter((k) => k < n24).map((k) => `<span>${k === 0 ? 'Now' : esc(new Date(h.time[start + k]).toLocaleTimeString([], { hour: 'numeric' }))}</span>`).join('');
      chart = `<div class="wx-24"><div class="wx-24h"><span class="wx-lbl">Next 24 hours</span>${P.some((v) => v >= 5) ? '<span class="wx-lbl wx-24k"><i></i>Chance of rain</span>' : ''}</div>
        <div class="wx-24c"><svg viewBox="-6 -14 492 136" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="wx24g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd27a" stop-opacity=".35"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></linearGradient></defs>
        <g class="wx-24r">${bars}</g><path d="${line} L480 100 L0 100 Z" fill="url(#wx24g)"/><path d="${line}" class="wx-24l"/></svg>
        ${mark(hiK, false)}${hiK !== loK ? mark(loK, true) : ''}</div>
        <div class="wx-24t">${ticks}</div></div>`;
    }
    const rain = rainToday(d);
    const tiles = [
      rain.chance ? ['Chance of rain', rain.chance] : ['Rain today', rain.amount],
      ['Humidity', `${r(c.relative_humidity_2m)}%`],
      ['Sunrise', d.sunrise?.[0] ? clock(d.sunrise[0]) : '–'],
      ['Sunset', d.sunset?.[0] ? clock(d.sunset[0]) : '–'],
    ].map(([k, v]) => `<div class="wx-stat"><span class="wx-lbl">${k}</span><span class="wx-sv">${esc(v)}</span></div>`);
    const st = wxStatus();
    const pill = `<button type="button" class="wx-pill st-${st.kind}" data-act="wx-retry" title="Update now"><i aria-hidden="true"></i><span>${esc(st.text)}</span><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg></button>`;
    box.classList.toggle('st-stale', Boolean(wxError));
    box.innerHTML = `
      <div class="wx-head">
        <div class="wx-top"><div class="wx-where">${place ? `${place} · ` : ''}${text}</div>${pill}</div>
        <div class="wx-hero">
          <span class="wx-big">${r(c.temperature_2m)}°</span>
          <span class="wx-hl"><span>High ${r(d.temperature_2m_max[0])}° · Low ${r(d.temperature_2m_min[0])}°</span><span>Feels like ${r(c.apparent_temperature)}°</span></span>
        </div>
      </div>
      <div class="wx-hours">${hours.join('')}</div>
      ${chart}
      <div class="wx-days">${days.join('')}</div>
      <div class="wx-stats">${tiles.join('')}</div>
      ${noteFn() ? `<p class="wx-note">${esc(noteFn())}</p>` : ''}
      <span class="wx-credit">Weather data from MET Norway (CC BY 4.0)</span>`;
  }
}
/** Just the status pill's words ("Updated 5 min ago"), for the checks that find nothing new. */
function renderStatus() {
  if (!wx) return renderWeather();
  const st = wxStatus();
  for (const pill of document.querySelectorAll('.wx-page .wx-pill')) {
    const t = pill.querySelector('span');
    if (t && t.textContent !== st.text) t.textContent = st.text;
  }
}

// A test sky picked or cleared in Settings › About › Test tools: everything that follows the weather looks again.
window.addEventListener('aster:debug', (e) => {
  if (!e.detail?.wx) return;
  if (wx) renderWeather();
  window.dispatchEvent(new Event('aster:weather'));
});

/** Where you are, as the Weather page knows it (from Windows' location service until you pick a place). */
let locating = null; // one question at a time, so everything that asks gets the same place
export async function ensurePlace() {
  if (wxPlace) return wxPlace;
  locating ??= invoke('weather_locate').then((p) => {
    if (wxPlace) return; // you picked one meanwhile
    wxPlace = { ...p, auto: true };
    localStorage.setItem('wxPlace', JSON.stringify(wxPlace));
  }).finally(() => { locating = null; });
  await locating;
  return wxPlace;
}

export async function pickPlace(p) {
  wxPlace = { name: p.name, lat: p.lat, lon: p.lon, auto: Boolean(p.auto) };
  localStorage.setItem('wxPlace', JSON.stringify(wxPlace));
  wx = null;
  renderWeather();
  await weatherCheck(true);
}
