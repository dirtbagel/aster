// Sky alerts: a notice when the space station is about to pass over in the
// dark, on the night a meteor shower peaks, and when an aurora is likely where
// you are. Each kind can be turned off in Settings › Sky alerts.
//
// - Station: its orbit (CelesTrak, the same data the World page uses), worked
//   out here with satellite.js. A notice 10 minutes before a pass in the dark.
// - Meteors: a built-in list of the main yearly showers and their usual peak
//   nights. Nothing to download.
// - Aurora: NOAA SWPC's 3-day Kp forecast (public domain), fetched every 3
//   hours at most. Compared with how far from the magnetic pole you are.
//
// A check runs every 5 minutes; it does a little arithmetic and nothing else
// unless a forecast is due. Notices wait while a game runs (unless allowed).

import SunCalc from 'suncalc';
import { invoke } from '@tauri-apps/api/core';
import { esc, readJson } from './util.js';
import { issPass, worldGet, clock, day } from './world.js';
import { ensurePlace } from './weather.js';
import { isGaming } from './launcher.js';
import { notice, pref } from './notice.js';

let seen = () => true;
let go = () => {};

// ---------- Meteor showers ----------
// Usual peak night (month 1-12, day), best rate an hour from a dark place, and
// the radiant's declination (to skip showers that never rise where you are).
const SHOWERS = [
  { name: 'Quadrantids', m: 1, d: 3, zhr: 110, dec: 49 },
  { name: 'Lyrids', m: 4, d: 22, zhr: 18, dec: 34 },
  { name: 'Eta Aquariids', m: 5, d: 6, zhr: 50, dec: -1 },
  { name: 'Delta Aquariids', m: 7, d: 30, zhr: 25, dec: -16 },
  { name: 'Perseids', m: 8, d: 12, zhr: 100, dec: 58 },
  { name: 'Orionids', m: 10, d: 21, zhr: 20, dec: 16 },
  { name: 'Leonids', m: 11, d: 17, zhr: 15, dec: 22 },
  { name: 'Geminids', m: 12, d: 14, zhr: 150, dec: 33 },
  { name: 'Ursids', m: 12, d: 22, zhr: 10, dec: 75 },
];
const risesFor = (s, lat) => (lat >= 0 ? s.dec > lat - 70 : s.dec < lat + 70);

/** The next shower peak (tonight counts) that can be seen from here. */
export function nextShower(lat, from = new Date()) {
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const list = [];
  for (const y of [from.getFullYear(), from.getFullYear() + 1]) {
    for (const s of SHOWERS) if (risesFor(s, lat)) list.push({ ...s, at: new Date(y, s.m - 1, s.d) });
  }
  return list.filter((s) => s.at >= today).sort((a, b) => a.at - b.at)[0];
}

// ---------- Aurora ----------
// Geomagnetic latitude from a tilted-dipole model (pole near 80.8° N, 72.8° W).
export function magLat(lat, lon) {
  const rad = Math.PI / 180, pl = 80.8 * rad, pn = -72.8 * rad;
  return Math.asin(Math.sin(lat * rad) * Math.sin(pl) + Math.cos(lat * rad) * Math.cos(pl) * Math.cos(lon * rad - pn)) / rad;
}
// Roughly how far from the pole an aurora can be seen low in the sky at a given
// Kp (NOAA's G-scale guidance: Kp 5 reaches about 53°, Kp 7 about 47°, Kp 9 about 42°).
export const reachAt = (kp) => 66.5 - 2.75 * kp;

let kp = readJson('kpCache'); // { at, rows: [{ t, kp }] }
let kpBusy = false;
async function kpRows() {
  if (kp && Date.now() - kp.at < 3 * 3_600_000) return kp.rows;
  if (kpBusy) return kp?.rows ?? [];
  kpBusy = true;
  try {
    const raw = await invoke('sky_kp');
    // Either a header row and arrays, or objects with time_tag and kp.
    let rows = [];
    if (Array.isArray(raw) && Array.isArray(raw[0])) {
      const [hd, ...rest] = raw;
      const ti = hd.indexOf('time_tag'), ki = hd.indexOf('kp');
      rows = rest.map((r) => ({ t: r[ti], kp: r[ki] }));
    } else if (Array.isArray(raw)) rows = raw.map((r) => ({ t: r.time_tag, kp: r.kp ?? r.Kp }));
    rows = rows.map((r) => ({ t: Date.parse(String(r.t).replace(' ', 'T') + (String(r.t).endsWith('Z') ? '' : 'Z')), kp: Number(r.kp) }))
      .filter((r) => !isNaN(r.t) && !isNaN(r.kp));
    kp = { at: Date.now(), rows };
    localStorage.setItem('kpCache', JSON.stringify(kp));
  } catch (e) {
    console.error('kp', e);
    kp = { at: Date.now() - 2.5 * 3_600_000, rows: kp?.rows ?? [] }; // try again in half an hour
  } finally { kpBusy = false; }
  return kp.rows;
}
const dark = (t, p) => SunCalc.getPosition(new Date(t), p.lat, p.lon).altitude < -12 * Math.PI / 180;

/** Tonight's aurora outlook: the highest Kp forecast for the dark hours of the next 12. */
export async function auroraTonight(p) {
  const rows = await kpRows();
  const now = Date.now();
  // Each row covers 3 hours from its time.
  const night = rows.filter((r) => r.t + 3 * 3_600_000 > now && r.t < now + 12 * 3_600_000 && (dark(r.t, p) || dark(r.t + 5_400_000, p)));
  if (!night.length) return null;
  const best = night.reduce((a, b) => (b.kp > a.kp ? b : a));
  const ml = Math.abs(magLat(p.lat, p.lon));
  const need = reachAt(best.kp);
  return { kp: best.kp, at: best.t, now: best.t <= now, likely: ml >= need, possible: ml >= need - 3, magLat: ml };
}

// ---------- Space station ----------
let soon = 0;
let pass = null;     // the next pass, kept until it's over
let passAt = 0;
async function nextPass(p) {
  if (pass && pass.end > Date.now() && Date.now() - passAt < 30 * 60_000) return pass;
  const t = await worldGet('iss');
  pass = t.data ? issPass(t.data, p.lat, p.lon) : null;
  passAt = Date.now();
  return pass;
}
const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dirOf = (az) => DIRS[Math.round(((az * 180 / Math.PI) % 360 + 360) % 360 / 45) % 8];

// ---------- Checking ----------
const done = new Set((() => {
  try { const v = JSON.parse(localStorage.getItem('skyAlerted') ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
})());
function once(key) {
  if (done.has(key)) return false;
  done.add(key);
  localStorage.setItem('skyAlerted', JSON.stringify([...done].slice(-40)));
  return true;
}
const canShow = () => !document.hidden && seen() && (!isGaming() || pref('alertsGaming', false));
const credit = { station: 'Orbit: CelesTrak', aurora: 'Data: NOAA SWPC' };

async function check() {
  if (!pref('skyOn', true) || !canShow()) return;
  let p;
  try { p = await ensurePlace(); } catch { return; }
  const now = Date.now();

  if (pref('skyStation', true)) {
    const ps = await nextPass(p).catch(() => null);
    const lead = ps ? ps.start - now : -1;
    // Wake up right at 10 minutes before, rather than up to 5 minutes late.
    if (ps?.dark && lead > 10 * 60_000 && lead <= 15 * 60_000) { clearTimeout(soon); soon = setTimeout(check, lead - 10 * 60_000 + 1000); }
    if (ps?.dark && ps.peak >= 20 && lead > -60_000 && lead <= 10 * 60_000 && once(`iss:${ps.start.getTime()}`)) {
      const mins = Math.max(0, Math.round(lead / 60_000));
      notice({
        id: 'iss', kind: 'station', label: 'Space station',
        title: mins ? `Passing over in ${mins} min` : 'Passing over now',
        lines: [`Rises in the ${dirOf(ps.path[0].az)} at ${clock(ps.start)}, up to ${Math.round(ps.peak)}° high`, `Visible for about ${Math.max(1, Math.round((ps.end - ps.start) / 60_000))} min. Look for a bright, steady dot.`],
        credit: credit.station, onOpen: () => go('world'), ms: 60_000,
      });
    }
  }

  if (pref('skyMeteors', true) && dark(now, p)) {
    const s = nextShower(p.lat);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    // The peak night, from dusk until dawn the next morning.
    const night = s && (s.at.getTime() === today.getTime() || (s.at.getTime() === today.getTime() - 86_400_000 && new Date().getHours() < 12));
    if (night && once(`meteor:${s.name}:${s.at.getFullYear()}`)) {
      const moon = Math.round(SunCalc.getMoonIllumination(new Date()).fraction * 100);
      notice({
        id: 'meteor', kind: 'meteor', label: 'Meteor shower',
        title: `The ${s.name} peak tonight`,
        lines: [`Up to about ${s.zhr} an hour from a dark place, best after midnight`, moon > 60 ? `The moon is ${moon}% lit, so fainter ones will be washed out` : `The moon is ${moon}% lit`],
        onOpen: () => go('world'), ms: 45_000,
      });
    }
  }

  if (pref('skyAurora', true) && dark(now, p)) {
    const a = await auroraTonight(p).catch(() => null);
    if (a?.likely && a.at <= now + 3 * 3_600_000 && once(`aurora:${new Date(now - 12 * 3_600_000).toDateString()}`)) {
      notice({
        id: 'aurora', kind: 'aurora', label: 'Aurora',
        title: a.now ? 'An aurora is likely tonight' : `An aurora is likely after ${clock(a.at)}`,
        lines: [`Kp ${a.kp.toFixed(1)} forecast. Look ${p.lat >= 0 ? 'north' : 'south'}, away from city lights.`],
        credit: credit.aurora, ms: 60_000,
      });
    }
  }
}

// ---------- My page card ----------
export async function skyCardHtml(head) {
  const p = await ensurePlace();
  const rows = [];
  {
    const ps = await nextPass(p).catch(() => null);
    rows.push(['Station', ps ? `${clock(ps.start)}${ps.start - Date.now() > 20 * 3_600_000 ? ` ${day(ps.start)}` : ''}` : 'No pass today', ps ? `up to ${Math.round(ps.peak)}°${ps.dark ? ', in the dark' : ', in daylight'}` : '']);
  }
  const s = nextShower(p.lat);
  if (s) {
    const days = Math.round((s.at - new Date(new Date().toDateString())) / 86_400_000);
    rows.push(['Meteors', s.name, days === 0 ? 'peak tonight' : days === 1 ? 'peak tomorrow night' : `peak ${day(s.at)}`]);
  }
  const a = await auroraTonight(p).catch(() => null);
  rows.push(['Aurora', a ? (a.likely ? 'Likely' : a.possible ? 'Possible' : 'Unlikely') : 'No forecast', a ? `Kp up to ${a.kp.toFixed(1)} tonight` : '']);
  return head('Sky tonight', 'Alerts') + rows.map(([k, v, sub]) => `<div class="dy-row"><span class="dy-k">${esc(k)}</span><span class="dy-v">${esc(v)}${sub ? `<span class="mp-s"> · ${esc(sub)}</span>` : ''}</span></div>`).join('')
    + '<span class="al-c">Orbit: CelesTrak · Kp: NOAA SWPC</span>';
}

export function initSkyAlerts(opts) {
  seen = opts.seen;
  go = opts.go;
  setTimeout(check, 8000);
  setInterval(check, 5 * 60_000);
}
