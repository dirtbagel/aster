// The World page: five views picked at the top. Only the view on screen
// fetches or draws anything, and each kind of data is kept for a while
// (see TTL) so the free services' limits are never reached.
//
// - Sky: the sun, moon and space station from where you are. Sun and moon
//   come from SunCalc; the station's passes are worked out with satellite.js
//   from its published orbit.
// - Live Earth: recent earthquakes (USGS) and active storms (NHC).
// - Window: NASA's Image of the Day.
// - Launches: upcoming rocket launches (Launch Library 2).
// - Overhead: aircraft near you (adsb.lol, Open Database License).

import { invoke } from '@tauri-apps/api/core';
import SunCalc from 'suncalc';
import * as sat from 'satellite.js';
import { emptyState, esc, setText } from './util.js';
import { ensurePlace } from './weather.js';

const VIEWS = ['sky', 'earth', 'window', 'launches', 'overhead'];
const TTL = { quakes: 10, storms: 30, iotd: 360, launches: 60, iss: 720, planes: 1.5 }; // minutes
let view = VIEWS.includes(localStorage.getItem('worldView')) ? localStorage.getItem('worldView') : 'sky';
const cache = {}; // kind -> { at, data, err }
// The station's orbit and the launch list are also kept between runs, so
// restarting Aster never asks again early: CelesTrak asks for one download per
// update (every few hours), and Launch Library 2 allows 15 requests an hour.
const KEEP = ['iss', 'launches'];
for (const k of KEEP) {
  try { const v = JSON.parse(localStorage.getItem(`worldKeep:${k}`)); if (v?.at && v.data) cache[k] = v; } catch { /* none kept */ }
}
let place = null;

const box = document.querySelector('.pg-world');
const body = box.querySelector('.wd-body');

const pending = {}; // kind -> download in progress, so two views never ask twice
function get(kind) {
  // Planes depend on where you are, so a new place starts a new entry.
  const key = kind === 'planes' ? `planes@${place.lat},${place.lon}` : kind;
  const c = cache[key];
  if (c && Date.now() - c.at < TTL[kind] * 60_000) return Promise.resolve(c);
  return (pending[key] ??= fetchKind(kind, key, c).finally(() => { delete pending[key]; }));
}
async function fetchKind(kind, key, c) {
  try {
    const data = kind === 'iotd'
      ? iotdItem(await invoke('news_fetch', { url: 'https://www.nasa.gov/feeds/iotd-feed/' }))
      : await invoke('world_get', { what: kind, lat: place?.lat ?? 0, lon: place?.lon ?? 0 }); // space pictures need no place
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
const valid = (d) => d != null && !isNaN(new Date(d));
const clock = (d) => (valid(d) ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '–');
const day = (d) => new Date(d).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
function ago(ms) {
  const m = Math.max(1, Math.round((Date.now() - ms) / 60_000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
function until(ms) {
  const m = Math.round((ms - Date.now()) / 60_000);
  if (m < 0) return 'now';
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  return h < 48 ? `in ${h} h ${m % 60} min` : `in ${Math.round(h / 24)} days`;
}
const tile = (label, value, sub) => `<div class="wd-tile"><span class="wd-l">${esc(label)}</span><span class="wd-v">${esc(value)}</span><span class="wd-s">${esc(sub)}</span></div>`;
const note = (t) => `<p class="lp-empty">${esc(t)}</p>`;

// ---------- Sky ----------
function moonName(phase) {
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(phase * 8) % 8];
}
function nextFullMoon(from) {
  // Step forward a day at a time to the phase nearest 0.5.
  let best = null;
  for (let d = 0; d < 31; d++) {
    const t = new Date(from.getTime() + d * 86_400_000);
    const p = SunCalc.getMoonIllumination(t).phase;
    if (!best || Math.abs(p - 0.5) < best.diff) best = { t, diff: Math.abs(p - 0.5) };
  }
  return best.t;
}
// The station's next pass above 10° in the coming day: rise, peak, set, and its path.
function issPass(tle, lat, lon) {
  const lines = String(tle).trim().split(/\r?\n/).map((l) => l.trim());
  const i = lines.findIndex((l) => l.startsWith('1 '));
  if (i < 0 || !lines[i + 1]) return null;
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
// Facing south: east on the left, west on the right, the zenith at the top.
const W = 520, H = 240, HOR = 210;

// The moon as it looks: a dark disc with the lit part drawn over it.
// phase 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter. Lit on the
// right while waxing, on the left while waning (as seen from the north).
function moonSvg(x, y, r, phase, fraction) {
  const waxing = phase < 0.5;
  const rx = (r * Math.abs(1 - 2 * fraction)).toFixed(2);
  const limb = waxing ? 1 : 0; // the bright edge, top to bottom
  const term = (fraction < 0.5) === waxing ? 0 : 1; // the shadow line, back to the top
  const lit = fraction > 0.99 ? `<circle r="${r}" fill="#f4f1e6"/>`
    : fraction < 0.01 ? ''
    : `<path d="M0 ${-r} A${r} ${r} 0 0 ${limb} 0 ${r} A${rx} ${r} 0 0 ${term} 0 ${-r} Z" fill="#f4f1e6"/>`;
  return `<g transform="translate(${x} ${y})"><circle r="${r}" fill="#2b3050" stroke="rgba(244,241,230,0.35)" stroke-width="1"/>${lit}</g>`;
}

// Fixed scattering of stars (same every time), brighter the darker it is.
const STARS = (() => {
  let n = 7;
  const rnd = () => ((n = (n * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 70 }, () => [rnd() * W, rnd() * (HOR - 8), 0.4 + rnd() * 1.1, 0.35 + rnd() * 0.65]);
})();
const starsSvg = (o) => o <= 0 ? '' : `<g opacity="${o}">${STARS.map(([x, y, r, a]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#fff" opacity="${a.toFixed(2)}"/>`).join('')}</g>`;
function skyXY(azFromSouth, alt) {
  const x = W / 2 + (azFromSouth / Math.PI) * (W / 2 - 20);
  const y = HOR - (alt / (Math.PI / 2)) * (HOR - 24);
  return [x.toFixed(1), y.toFixed(1)];
}
async function renderSky() {
  const now = new Date();
  const { lat, lon } = place;
  const sun = SunCalc.getPosition(now, lat, lon);
  const moon = SunCalc.getMoonPosition(now, lat, lon);
  const ill = SunCalc.getMoonIllumination(now);
  const times = SunCalc.getTimes(now, lat, lon);
  const tomorrow = SunCalc.getTimes(new Date(now.getTime() + 86_400_000), lat, lon);
  const mt = SunCalc.getMoonTimes(now, lat, lon);
  const iss = await get('iss');
  const pass = iss.data ? issPass(iss.data, lat, lon) : null;
  if (view !== 'sky') return;
  const dark = sun.altitude < -6 * Math.PI / 180;
  const parts = [];
  let issLbl = null; // where the space station's label went, so the moon's can keep clear of it
  if (pass) {
    // satellite.js azimuth is from north; SunCalc's (and this drawing's) is from south.
    const pts = pass.path.map((p) => skyXY(p.az - Math.PI, p.el).join(',')).join(' ');
    parts.push(`<polyline points="${pts}" fill="none" stroke="#8ab4ff" stroke-width="2" stroke-dasharray="2 5"/>`);
    const [x, y] = skyXY(pass.path[0].az - Math.PI, pass.path[0].el);
    // Above the dot, else below it, else to its left: whichever keeps clear of the moon
    const m = moon.altitude > 0 ? skyXY(moon.azimuth, moon.altitude).map(Number) : null;
    const LW = 150; // the label's rough width
    const box = ([lx, ly, a]) => [a === 'end' ? lx - LW : lx, ly - 12, a === 'end' ? lx : lx + LW, ly + 2];
    const hitsMoon = (sp) => { if (!m) return false; const [x0, y0, x1, y1] = box(sp); return x1 > m[0] - 20 && x0 < m[0] + 20 && y1 > m[1] - 20 && y0 < m[1] + 20; };
    const X0 = Number(x), Y0 = Number(y);
    const [lx, ly, la] = [[X0, Y0 - 10, 'start'], [X0, Y0 + 20, 'start'], [X0 - 10, Y0 + 4, 'end'], [X0 - 10, Y0 - 10, 'end'], [X0 - 10, Y0 + 20, 'end']].find((sp) => !hitsMoon(sp) && box(sp)[0] >= 4 && box(sp)[2] <= W - 4) ?? [X0, Y0 - 10, X0 + LW > W - 4 ? 'end' : 'start'];
    issLbl = { x: la === 'end' ? lx - LW : lx, y: ly };
    parts.push(`<circle cx="${x}" cy="${y}" r="4" fill="#8ab4ff"/><text x="${lx}" y="${ly}" text-anchor="${la}" class="wd-svg-t" fill="#b8cfff">Space station ${clock(pass.start)}</text>`);
  }
  if (moon.altitude > 0) {
    const [x, y] = skyXY(moon.azimuth, moon.altitude);
    // Right of the moon, else left of it, else under it: whichever misses the station's label
    const spots = [[Number(x) + 22, Number(y) + 4, 'start'], [Number(x) - 22, Number(y) + 4, 'end'], [Number(x), Number(y) - 22, 'middle'], [Number(x), Number(y) + 32, 'middle']];
    const clear = ([lx, ly, a]) => {
      if (!issLbl) return true;
      const l0 = a === 'start' ? lx : a === 'end' ? lx - 40 : lx - 20;
      return Math.abs(ly - issLbl.y) > 18 || l0 + 40 < issLbl.x || l0 > issLbl.x + 150;
    };
    const [lx, ly, a] = spots.find(clear) ?? spots[2];
    parts.push(`${moonSvg(x, y, 14, ill.phase, ill.fraction)}<text x="${lx}" y="${ly}" text-anchor="${a}" class="wd-svg-t">Moon</text>`);
  }
  if (sun.altitude > 0) {
    const [x, y] = skyXY(sun.azimuth, sun.altitude);
    parts.push(`<circle cx="${x}" cy="${y}" r="15" fill="#ffd36b"/><text x="${Number(x) + 22}" y="${Number(y) + 4}" class="wd-svg-t">Sun</text>`);
  }
  const sky = dark ? 'linear-gradient(180deg, #0b1236 0%, #1b2a6e 70%, #3a3a7a 100%)' : 'linear-gradient(180deg, #2a5fae 0%, #4f8fe0 70%, #9cc4f0 100%)';
  // With no sunrise or sunset today or tomorrow (polar night or midnight sun), say so rather than
  // showing "Invalid Date".
  const noSun = !valid(times.sunset) || !valid(tomorrow.sunrise);
  const nextSun = noSun ? ['Sun', sun.altitude > 0 ? 'Up all day' : 'Below the horizon all day', 'No sunrise or sunset here today'] : times.sunset > now ? ['Sunset', clock(times.sunset), `Sunrise tomorrow ${clock(tomorrow.sunrise)}`] : ['Sunrise', clock(tomorrow.sunrise), `Sunset tomorrow ${clock(tomorrow.sunset)}`];
  const moonSub = [mt.rise && mt.rise > now ? `rises ${clock(mt.rise)}` : '', mt.set && mt.set > now ? `sets ${clock(mt.set)}` : ''].filter(Boolean).join(', ');
  body.innerHTML = `
    <div class="wd-sky" style="background: ${sky}">
      <svg role="img" aria-label="The sky from where you are, facing south" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
        ${starsSvg(sun.altitude < -12 * Math.PI / 180 ? 1 : dark ? 0.6 : sun.altitude < 0 ? 0.25 : 0)}
        <path d="M20 ${HOR} Q${W / 2} ${-HOR + 48} ${W - 20} ${HOR}" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.5" stroke-dasharray="4 6"/>
        <path d="M0 ${HOR} H${W}" stroke="rgba(255,255,255,0.4)"/>
        ${parts.join('')}
        <text x="14" y="${H - 8}" class="wd-svg-t">E</text><text x="${W / 2 - 4}" y="${H - 8}" class="wd-svg-t">S</text><text x="${W - 24}" y="${H - 8}" class="wd-svg-t">W</text>
      </svg>
    </div>
    <div class="wd-tiles">
      ${tile('Moon', moonName(ill.phase), `${Math.round(ill.fraction * 100)}% lit${moonSub ? `, ${moonSub}` : ''}`).replace('<div class="wd-tile">', `<div class="wd-tile wd-moon-tile"><svg class="wd-moon" aria-hidden="true" viewBox="-20 -20 40 40">${moonSvg(0, 0, 18, ill.phase, ill.fraction)}</svg>`)}
      ${pass ? tile('Space station', clock(pass.start), `${Math.max(1, Math.round((pass.end - pass.start) / 60_000))} min, up to ${Math.round(pass.peak)}° high${pass.dark ? ', in the dark' : ', in daylight'}`) : tile('Space station', iss.err ? 'Unavailable' : 'No pass soon', iss.err ? iss.err : 'None above 10° in the next day')}
      ${tile(...nextSun)}
      ${tile('Next full moon', day(nextFullMoon(now)), '')}
    </div>
    ${daylight(now, times)}
    <span class="wd-s wd-credit">Space station orbit: CelesTrak</span>`;
}

/** Today from midnight to midnight: night, twilight and daylight as one bar, with now marked. */
export function daylight(now, t) {
  const mid = new Date(now); mid.setHours(0, 0, 0, 0);
  const at = (d) => (d instanceof Date && !isNaN(d) ? Math.min(100, Math.max(0, ((d - mid) / 864e5) * 100)) : null);
  const p = { dawn: at(t.nauticalDawn), rise: at(t.sunrise), gold: at(t.goldenHour), set: at(t.sunset), dusk: at(t.nauticalDusk), now: at(now) };
  if (p.rise == null || p.set == null) return ''; // polar day or night: nothing to draw
  const dawn = p.dawn ?? p.rise, dusk = p.dusk ?? p.set, gold = p.gold ?? p.set;
  const night = '#0b1236', twi = '#3b3f8f', day = '#4f8fe0', goldC = '#f2b24a';
  const bar = `linear-gradient(90deg, ${night} ${dawn}%, ${twi} ${(dawn + p.rise) / 2}%, ${day} ${p.rise + 3}%, ${day} ${gold}%, ${goldC} ${(gold + p.set) / 2}%, ${twi} ${(p.set + dusk) / 2}%, ${night} ${dusk}%)`;
  const len = (t.sunset - t.sunrise) / 60_000;
  const tick = (h) => `<span style="left:${(h / 24) * 100}%">${esc(new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }))}</span>`;
  return `<div class="wd-card wd-day">
    <div class="wd-ch"><span>Daylight today</span><span class="wd-s">${Math.floor(len / 60)} h ${Math.round(len % 60)} min of sun</span></div>
    <div class="wd-dbar" style="background:${bar}"><i style="left:${p.now}%"></i></div>
    <div class="wd-dticks">${[0, 6, 12, 18].map(tick).join('')}</div>
    <div class="wd-dfacts">
      <span><b>${clock(t.sunrise)}</b>Sunrise</span>
      <span><b>${t.goldenHour instanceof Date && !isNaN(t.goldenHour) ? clock(t.goldenHour) : '–'}</b>Golden hour</span>
      <span><b>${clock(t.sunset)}</b>Sunset</span>
      <span><b>${t.night instanceof Date && !isNaN(t.night) ? clock(t.night) : '–'}</b>Fully dark</span>
    </div>
  </div>`;
}

// ---------- Live Earth ----------
async function renderEarth() {
  const [q, s] = await Promise.all([get('quakes'), get('storms')]);
  if (view !== 'earth') return;
  const quakes = (q.data?.features ?? []).slice(0, 8).map((f) => `<div class="wd-row"><span class="wd-mag" style="--m:${Math.min(1, ((f.properties.mag ?? 0) - 4) / 4)}">${(f.properties.mag ?? 0).toFixed(1)}</span><span class="wd-rt"><span class="wd-rh">${esc(f.properties.place ?? 'Unknown place')}</span><span class="wd-s">${ago(f.properties.time)}</span></span></div>`);
  const storms = (s.data?.activeStorms ?? []).map((st) => {
    const mph = st.intensity ? `${Math.round(Number(st.intensity) * 1.15078)} mph winds` : '';
    return `<div class="wd-row"><span class="wd-mag wd-storm" aria-hidden="true">≈</span><span class="wd-rt"><span class="wd-rh">${esc(`${st.classification ?? ''} ${st.name ?? ''}`.trim())}</span><span class="wd-s">${esc(mph)}</span></span></div>`;
  });
  body.innerHTML = `
    <section class="wd-card"><div class="wd-ch"><span>Earthquakes this week</span><span class="wd-s">4.5 and stronger</span></div>
      ${quakes.join('') || note(q.err ?? 'None reported.')}</section>
    <section class="wd-card"><div class="wd-ch"><span>Storms</span><span class="wd-s">Atlantic and Pacific</span></div>
      ${storms.join('') || note(s.err ?? 'No active storms right now.')}</section>
    <span class="wd-s wd-credit">Data: U.S. Geological Survey, NOAA National Hurricane Center</span>`;
}

// ---------- Window ----------
// NASA's Image of the Day feed (www.nasa.gov). NASA's own pictures are free
// to use with credit. (The Astronomy Picture of the Day was dropped: many of
// its pictures belong to their photographers.)
function iotdItem(feed) {
  const it = feed?.stories?.[0];
  return it ? { title: it.title, explanation: it.summary, url: it.image, media_type: it.image ? 'image' : 'other', date: it.publishedMs ? day(it.publishedMs) : '' } : null;
}
const WINDOW_SOURCES = [['iotd', 'NASA image of the day']];

// Pictures, kept once downloaded; a failed one is tried again next time.
const pics = new Map();
function picOf(src) {
  if (!pics.has(src)) {
    const p = invoke('world_image', { url: src }).then((url) => ({ url }), (e) => ({ err: String(e) }));
    pics.set(src, p);
    // A new picture each day: keep the last few, not one for every day Aster stays open.
    while (pics.size > 4) pics.delete(pics.keys().next().value);
    p.then((r) => { if (r.err) pics.delete(src); });
  }
  return pics.get(src);
}
const picSrc = (d) => (d?.media_type === 'image' ? d.url : d?.thumbnail_url) || null;

async function renderWindow() {
  body.innerHTML = note('Loading the picture…');
  let err = 'No picture today.';
  for (const [kind, label] of WINDOW_SOURCES) {
    const a = await get(kind);
    if (view !== 'window') return;
    const d = a.data;
    const src = picSrc(d);
    if (!d?.title || !src) { err = a.err ?? err; continue; }
    const r = await picOf(src);
    if (view !== 'window') return;
    if (!r.url) { err = r.err; continue; }
    body.innerHTML = `
      <section class="wd-card wd-apod">
        <div class="wd-pic" aria-hidden="true"><img alt="" src="${esc(r.url)}"></div>
        <span class="wd-s">${esc(label)}${d.date ? ` · ${esc(d.date)}` : ''}</span>
        <span class="wd-title">${esc(d.title)}</span>
        <p class="wd-expl">${esc(d.explanation ?? '')}</p>
        <span class="wd-s wd-credit">Image: NASA</span>
      </section>`;
    return;
  }
  body.innerHTML = note(err);
}

// ---------- Launches ----------
async function renderLaunches() {
  const l = await get('launches');
  if (view !== 'launches') return;
  const rows = (l.data?.results ?? []).map((r) => `<div class="wd-row wd-launch">
      <span class="wd-rt"><span class="wd-rh">${esc(r.name ?? '')}</span>
      <span class="wd-s">${esc([r.launch_service_provider?.name, r.pad?.location?.name].filter(Boolean).join(' · '))}</span></span>
      <span class="wd-when"><span class="wd-v2">${esc(until(Date.parse(r.net)))}</span><span class="wd-s">${esc(day(r.net))} ${esc(clock(r.net))}${r.status?.abbrev && r.status.abbrev !== 'Go' ? ` · ${esc(r.status.abbrev)}` : ''}</span></span>
    </div>`);
  body.innerHTML = `<section class="wd-card"><div class="wd-ch"><span>Upcoming launches</span><span class="wd-s">Times are yours</span></div>${rows.join('') || note(l.err ?? 'No launches listed.')}</section>
    <span class="wd-s wd-credit">Data: Launch Library 2 by The Space Devs</span>`;
}

// ---------- Overhead ----------
function km(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
// Map under the radar: OpenStreetMap's own tiles (no key), zoom 8, darkened
// with CSS. Per OSM's tile policy, tiles are kept for 7 days (here in
// localStorage) and the attribution stays visible.
const TILE_DAYS = 7;
const tileStore = (() => { try { return JSON.parse(localStorage.getItem('mapTiles')) ?? {}; } catch { return {}; } })();
function saveTile(key, src) {
  const now = Date.now();
  tileStore[key] = { at: now, src };
  for (const [k, v] of Object.entries(tileStore)) if (now - v.at > TILE_DAYS * 86_400_000) delete tileStore[k];
  const keys = Object.keys(tileStore).sort((a, b) => tileStore[b].at - tileStore[a].at);
  for (const k of keys.slice(36)) delete tileStore[k];
  try { localStorage.setItem('mapTiles', JSON.stringify(tileStore)); } catch { /* storage full: keep in memory */ }
}
const tiles = new Map();
const MAP_Z = 8;
function mapLayer(lat, lon) {
  const n = 2 ** MAP_Z;
  const kmPerTile = 40075 * Math.cos(lat * Math.PI / 180) / n;
  const size = 1.1 * kmPerTile; // drawing units per tile (110 units = 100 km)
  const fx = (lon + 180) / 360 * n;
  const lr = lat * Math.PI / 180;
  const fy = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * n;
  const reach = 120 / size;
  const out = [];
  for (let ty = Math.floor(fy - reach); ty <= Math.floor(fy + reach); ty++) {
    for (let tx = Math.floor(fx - reach); tx <= Math.floor(fx + reach); tx++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      out.push({ key: `${MAP_Z}/${wx}/${ty}`, x: 120 + (tx - fx) * size, y: 120 + (ty - fy) * size, size });
    }
  }
  return out;
}
const tileImg = (t, src) => `<image href="${esc(src)}" x="${t.x.toFixed(2)}" y="${t.y.toFixed(2)}" width="${(t.size + 0.5).toFixed(2)}" height="${(t.size + 0.5).toFixed(2)}" preserveAspectRatio="none"/>`;
async function fillMap(svg, list) {
  const g = svg.querySelector('.wd-map');
  await Promise.all(list.map(async (t) => {
    const kept = tileStore[t.key];
    if (!tiles.has(t.key) && kept && Date.now() - kept.at < TILE_DAYS * 86_400_000) tiles.set(t.key, Promise.resolve(kept.src));
    if (!tiles.has(t.key)) {
      tiles.set(t.key, invoke('news_image', { url: `https://tile.openstreetmap.org/${t.key}.png` })
        .then((src) => { if (src) saveTile(t.key, src); return src; }, () => null));
    }
    const src = await tiles.get(t.key);
    if (src && g?.isConnected) g.insertAdjacentHTML('beforeend', tileImg(t, src));
    else if (!src) tiles.delete(t.key);
  }));
}

async function renderOverhead() {
  const p = await get('planes');
  if (view !== 'overhead') return;
  const { lat, lon } = place;
  // readsb aircraft: flight (callsign), r (registration), t/desc (type),
  // alt_baro (feet, or "ground"), gs (knots), track (degrees).
  const planes = (p.data?.ac ?? p.data?.aircraft ?? [])
    .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number' && a.alt_baro !== 'ground')
    .map((a) => ({ call: (a.flight ?? '').trim() || a.r || a.hex, from: [a.desc ?? a.t, a.flight && a.r].filter(Boolean).join(' · '), lon: a.lon, lat: a.lat, ft: typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : null, mph: typeof a.gs === 'number' ? Math.round(a.gs * 1.151) : null, track: a.track ?? a.true_heading ?? 0, d: km(lat, lon, a.lat, a.lon) }))
    .filter((s) => s.d <= 100)
    .sort((a, b) => a.d - b.d);
  const R = 110; // drawing radius for 100 km
  const dots = planes.map((s) => {
    const dx = (s.lon - lon) * Math.cos(lat * Math.PI / 180) * 111.32, dy = (s.lat - lat) * 110.57;
    const x = 120 + (dx / 100) * R, y = 120 - (dy / 100) * R;
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${s.track})"><path d="M0 -6 L4 5 L0 3 L-4 5 Z" fill="#b8cfff"/></g>`;
  });
  const rows = planes.slice(0, 8).map((s) => `<div class="wd-row"><span class="wd-rt"><span class="wd-rh">${esc(s.call)}</span><span class="wd-s">${esc(s.from ?? '')}</span></span><span class="wd-when"><span class="wd-v2">${s.ft != null ? `${s.ft.toLocaleString()} ft` : '–'}</span><span class="wd-s">${Math.round(s.d * 0.621)} mi away${s.mph != null ? ` · ${s.mph} mph` : ''}</span></span></div>`);
  body.innerHTML = `
    <section class="wd-card wd-radar-card">
      <svg class="wd-radar" role="img" aria-label="${planes.length} aircraft within 60 miles" viewBox="0 0 240 240">
        <defs><clipPath id="wd-clip"><circle cx="120" cy="120" r="${R}"/></clipPath></defs>
        <circle cx="120" cy="120" r="${R}" fill="rgba(140,156,255,0.08)"/>
        <g class="wd-map" clip-path="url(#wd-clip)"></g>
        <circle cx="120" cy="120" r="${R}" fill="rgba(20,28,78,0.25)" stroke="rgba(255,255,255,0.25)"/>
        <circle cx="120" cy="120" r="${R / 2}" fill="none" stroke="rgba(255,255,255,0.12)"/>
        <circle cx="120" cy="120" r="3" fill="#fff"/>
        <text x="120" y="10" text-anchor="middle" class="wd-svg-t">N</text>
        ${dots.join('')}
      </svg>
      <span class="wd-s wd-credit">Map © OpenStreetMap contributors · Aircraft data © adsb.lol (ODbL)</span>
      <div class="wd-ch"><span>${planes.length} aircraft within 60 miles</span><span class="wd-s">${p.err ? esc(p.err) : `Updated ${clock(p.at)}`}</span></div>
    </section>
    <section class="wd-card">${rows.join('') || note(p.err ?? 'No aircraft nearby right now.')}</section>`;
  const svg = body.querySelector('.wd-radar');
  if (svg) fillMap(svg, mapLayer(lat, lon));
}

// ---------- For My page ----------
/** One kind of World data, for My page's cards (same cache as the page). */
export async function worldGet(kind) {
  place = await ensurePlace();
  return get(kind);
}
export const worldPlace = () => place;
/** Today's space picture as { title, url (a data URL), key } or null: NASA's image of the day, else APOD. */
export async function spacePicture() {
  for (const [kind] of WINDOW_SOURCES) {
    const src = picSrc((await get(kind)).data);
    if (!src) continue;
    const r = await picOf(src);
    if (r.url) return { title: (await get(kind)).data.title || 'Space photo of the day', url: r.url, key: src };
  }
  return null;
}
export { moonName, moonSvg, nextFullMoon, issPass, until, clock, day, km, ago };

// ---------- Switching views ----------
const RENDER = { sky: renderSky, earth: renderEarth, window: renderWindow, launches: renderLaunches, overhead: renderOverhead };
const segBtns = [...box.querySelectorAll('.wd-seg button')];
for (const b of segBtns) b.onclick = () => {
  if (view === b.dataset.view) return;
  view = b.dataset.view;
  localStorage.setItem('worldView', view);
  body.innerHTML = note('Loading…'); // don't leave the last view up while this one downloads
  update();
};

let shownNow = () => false;
export function worldShownWhen(fn) { shownNow = fn; }
async function update() {
  try { await draw(); } catch (e) { console.error('world', e); body.innerHTML = note('Something went wrong showing this. It will try again in a moment.'); }
}
async function draw() {
  for (const b of segBtns) {
    const on = b.dataset.view === view;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  try { place = await ensurePlace(); } catch { body.innerHTML = emptyState('pin', 'Where are you?', "Aster couldn't work out your location. Pick a city under Settings › Weather.", '<button type="button" class="empty-b" data-go="settings">Open Settings</button>'); return; }
  setText(box.querySelector('.wd-where'), place.name ? `From ${place.name}` : '');
  if (!body.children.length) body.innerHTML = note('Loading…');
  await RENDER[view]();
}
export function worldShown() {
  update().then(() => {
    // Fetch the other views in the background so switching to them is quick.
    if (!place) return;
    for (const k of ['quakes', 'storms', 'iotd', 'launches', 'iss']) get(k).then((c) => {
      if (k === 'iotd' && picSrc(c.data)) picOf(picSrc(c.data));
    });
  });
}
// While the page is open: the sky moves each minute, planes every 90 seconds.
setInterval(() => {
  if (!shownNow() || document.hidden) return;
  if (view === 'sky' || view === 'overhead') update();
}, 90_000);
