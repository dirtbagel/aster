// What the World page, My page's World cards, sky alerts and the phone link show: earthquakes,
// storms, launches, the space station, planes and NASA's picture. Each kind is kept for a while
// (see TTL), so the free services' limits are never reached however many of them ask.
// The World page itself is world.js, loaded when it first opens.
import { invoke } from '@tauri-apps/api/core';
import SunCalc from 'suncalc';
import { ensurePlace } from './weather.js';

const TTL = { quakes: 10, storms: 30, iotd: 360, launches: 60, iss: 720, planes: 1.5 }; // minutes
// What a good answer looks like. A sign-in page or a half-sent file is a failed download, never
// "no storms", and it must not replace a good answer kept from before.
const SHAPE = {
  quakes: (d) => Array.isArray(d?.features),
  storms: (d) => Array.isArray(d?.activeStorms),
  launches: (d) => Array.isArray(d?.results),
  iss: (d) => /^1 .+\r?\n\s*2 /m.test(String(d)),
  planes: (d) => Array.isArray(d?.ac ?? d?.aircraft),
};
const readable = (kind, d) => SHAPE[kind]?.(d) ?? d != null;
const cache = {}; // kind -> { at, data, err }
// The station's orbit and the launch list are also kept between runs, so
// restarting Aster never asks again early: CelesTrak asks for one download per
// update (every few hours), and Launch Library 2 allows 15 requests an hour.
const KEEP = ['iss', 'launches'];
for (const k of KEEP) {
  try { const v = JSON.parse(localStorage.getItem(`worldKeep:${k}`)); if (v?.at && readable(k, v.data)) cache[k] = v; } catch { /* none kept */ }
}
let place = null;

const pending = {}; // kind -> download in progress, so two askers never ask twice
export function get(kind) {
  // Planes depend on where you are, so a new place starts a new entry.
  const key = kind === 'planes' ? `planes@${place.lat},${place.lon}` : kind;
  const c = cache[key];
  const age = c ? Date.now() - c.at : Infinity;
  if (age > -60_000 && age < TTL[kind] * 60_000) return Promise.resolve(c); // one from the future (the PC's clock was put back) is asked for again
  return (pending[key] ??= fetchKind(kind, key, c).finally(() => { delete pending[key]; }));
}
async function fetchKind(kind, key, c) {
  try {
    const data = kind === 'iotd'
      ? iotdItems(await invoke('news_fetch', { url: 'https://www.nasa.gov/feeds/iotd-feed/' }))
      : await invoke('world_get', { what: kind, lat: place?.lat ?? 0, lon: place?.lon ?? 0 }); // space pictures need no place
    if (!readable(kind, data)) throw 'The service sent something Aster couldn’t read.';
    cache[key] = { at: Date.now(), data };
    if (KEEP.includes(key)) {
      try { localStorage.setItem(`worldKeep:${key}`, JSON.stringify(cache[key])); } catch { /* full: kept for this run only */ }
    }
  } catch (e) {
    // Keep showing older data if there is some; try again in a minute.
    cache[key] = { at: Date.now() - TTL[kind] * 60_000 + 60_000, data: c?.data, err: String(e) };
  }
  return cache[key];
}

// A time of day, or a dash when there is none (the sun doesn't rise or set that day, far north or south).
export const valid = (d) => d != null && !isNaN(new Date(d));
export const clock = (d) => (valid(d) ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '–');
export const day = (d) => new Date(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
export function ago(ms) {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60_000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
export function until(ms) {
  const m = Math.round((ms - Date.now()) / 60_000);
  if (m < 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `in ${h} h ${m % 60} min` : `in ${Math.round(h / 24)} days`;
}
// ---------- The moon and the space station ----------
export function moonName(phase) {
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(phase * 8) % 8];
}
export function nextFullMoon(from) {
  // The moment the phase passes 0.5, looking from the start of today, so a full moon later (or
  // earlier) today still counts: the quarter of a day it happens in, then narrowed to a minute.
  const phase = (t) => SunCalc.getMoonIllumination(new Date(t)).phase;
  const STEP = 6 * 3_600_000;
  let a = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  for (let k = 0; k < 125 && !(phase(a) < 0.5 && phase(a + STEP) >= 0.5); k++) a += STEP;
  let b = a + STEP;
  while (b - a > 60_000) { const m = (a + b) / 2; if (phase(m) < 0.5) a = m; else b = m; }
  return new Date(b);
}
// The station's next pass above 10° in the coming day: rise, peak, set, and its path.
export async function issPass(tle, lat, lon) {
  const lines = String(tle).trim().split(/\r?\n/).map((l) => l.trim());
  const i = lines.findIndex((l) => l.startsWith('1 '));
  if (i < 0 || !lines[i + 1]) return null;
  const sat = await import('satellite.js'); // a big library: loaded when a pass is first worked out
  const rec = sat.twoline2satrec(lines[i], lines[i + 1]);
  const obs = { latitude: sat.degreesToRadians(lat), longitude: sat.degreesToRadians(lon), height: 0.2 };
  const look = (t) => {
    const pv = sat.propagate(rec, t);
    if (!pv.position) return null;
    const ecf = sat.eciToEcf(pv.position, sat.gstime(t));
    return sat.ecfToLookAngles(obs, ecf);
  };
  const now = Date.now();
  let pass = null;
  for (let s = 0; s < 86_400; s += 20) {
    const t = new Date(now + s * 1000);
    const a = look(t);
    if (!a) continue;
    const el = a.elevation * 180 / Math.PI;
    if (el >= 10) {
      if (!pass) pass = { start: t, path: [], peak: 0 };
      pass.path.push({ az: a.azimuth, el: a.elevation });
      if (el > pass.peak) { pass.peak = el; pass.peakAt = t; }
      pass.end = t;
    } else if (pass) break;
  }
  if (pass) {
    // Seen best when it's dark where you are.
    pass.dark = SunCalc.getPosition(pass.peakAt, lat, lon).altitude < -6 * Math.PI / 180;
  }
  return pass;
}

// ---------- Window ----------
// NASA's Image of the Day feed (www.nasa.gov). NASA's own pictures are free
// to use with credit. (The Astronomy Picture of the Day was dropped: many of
// its pictures belong to their photographers.)
function iotdItems(feed) {
  return (feed?.stories ?? []).filter((it) => it.title && it.image).slice(0, 3)
    .map((it) => ({ title: it.title, explanation: it.summary, url: it.image, date: it.publishedMs ? day(it.publishedMs) : '' }));
}

// Pictures, kept once downloaded; a failed one is tried again next time.
const pics = new Map();
export function picOf(src) {
  if (!pics.has(src)) {
    const p = invoke('world_image', { url: src }).then((url) => ({ url }), (e) => ({ err: String(e) }));
    pics.set(src, p);
    // A new picture each day: keep the last few, not one for every day Aster stays open.
    while (pics.size > 4) pics.delete(pics.keys().next().value);
    p.then((r) => { if (r.err) pics.delete(src); });
  }
  return pics.get(src);
}
// The newest picture that arrives. Now and then one is too big for NASA's server to shrink, or
// for Aster to keep; the one from the day before is shown then, under its own title and date.
export async function latestPicture() {
  const { data, err } = await get('iotd');
  let why = err ?? 'No picture today.';
  for (const d of data ?? []) {
    const r = await picOf(d.url);
    if (r.url) return { ...d, src: r.url };
    why = r.err;
  }
  return { err: why };
}
export function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
// Map under the radar: OpenStreetMap's own tiles (no key), zoom 8, darkened

// ---------- For everyone who asks ----------
/** Your weather place, which the station's passes and the planes are worked out from. */
export async function locate() {
  place = await ensurePlace();
  return place;
}
/** One kind of World data, once your place is known. */
export async function worldGet(kind) {
  await locate();
  return get(kind);
}
export const worldPlace = () => place;
/** The newest space picture as { title, url (a data URL), key }, or null: NASA's image of the day. */
export async function spacePicture() {
  const d = await latestPicture();
  return d.src ? { title: d.title, url: d.src, key: d.url } : null;
}
