// The Overhead card: when a plane is about to pass over you, a card slides in
// with where it's flying from and to, its height and speed.
//
// Every 3 minutes while Aster is on screen (and no game runs) it looks at the
// aircraft near you (the same download and cache the World › Overhead view
// uses), works out from each plane's speed and heading how close it will come
// in the next few minutes, and times the card for when it's nearest. Routes
// come from adsb.lol's route lookup, one call for all new flights, kept for
// 12 hours. adsb.lol allows 500 requests a day without a key; this uses about
// 20 an hour while on screen.

import { invoke } from '@tauri-apps/api/core';
import { readJson } from './util.js';
import { worldGet, worldPlace } from './world-data.js';
import { isGaming } from './launcher.js';
import { notice, pref } from './notice.js';

const EVERY = 3 * 60_000;
const LOOK_AHEAD = 200;       // seconds: a little past the next check
let seen = () => true;
let go = () => {};
const shownFor = new Map();   // hex -> when its card was shown (no repeats for 20 minutes)
const timers = new Map();     // hex -> timer of a card waiting to show

let routes = readJson('routeCache') ?? {}; // callsign -> { at, from, to }
const ROUTE_TTL = 12 * 3_600_000;
const isAirline = (c) => /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/.test(c);

async function lookUp(list) {
  const now = Date.now();
  for (const [k, v] of Object.entries(routes)) if (now - v.at > ROUTE_TTL) delete routes[k];
  const ask = list.filter((a) => isAirline(a.call) && !routes[a.call]);
  if (ask.length) {
    try {
      const got = await invoke('sky_routes', { flights: ask.map((a) => ({ callsign: a.call, lat: a.lat, lon: a.lon })) });
      for (const a of ask) routes[a.call] = { at: now, from: null, to: null };
      for (const r of Array.isArray(got) ? got : []) {
        const cs = String(r.callsign ?? '').trim();
        const ports = r._airports ?? [];
        if (!cs || ports.length < 2 || r.plausible === false || r.plausible === 0) continue;
        const name = (p) => p.location || p.name || p.iata || p.icao || '';
        const code = (p) => p.iata || p.icao || '';
        routes[cs] = { at: now, from: name(ports[0]), to: name(ports[ports.length - 1]), fc: code(ports[0]), tc: code(ports[ports.length - 1]) };
      }
      localStorage.setItem('routeCache', JSON.stringify(routes));
    } catch (e) { console.error('routes', e); }
  }
}

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const heading = (t) => DIRS[Math.round((((t % 360) + 360) % 360) / 45) % 8];
const title = (t) => String(t ?? '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b(Ii|Iii)\b/g, (m) => m.toUpperCase());

function show(a) {
  timers.delete(a.hex);
  if (!canShow()) return;
  shownFor.set(a.hex, Date.now());
  const r = routes[a.call];
  const where = r?.from && r?.to ? `${r.from} → ${r.to}` : null;
  notice({
    id: `ov:${a.hex}`, kind: 'plane', label: 'Overhead',
    title: where ?? (a.call || 'A plane'),
    lines: [
      [a.call, r?.fc && r?.tc ? `${r.fc}–${r.tc}` : '', title(a.desc ?? a.t)].filter(Boolean).join(' · '),
      [a.ft != null ? `${a.ft.toLocaleString()} ft` : '', a.mph != null ? `${a.mph} mph` : '', `heading ${heading(a.track)}`].filter(Boolean).join(' · '),
    ],
    credit: 'Aircraft and routes: adsb.lol (ODbL)',
    onOpen: () => go('world'),
    ms: 25_000,
  });
}

const canShow = () => pref('ovOn', true) && !document.hidden && seen() && (!isGaming() || pref('alertsGaming', false));

async function check() {
  if (!canShow()) return;
  let pl;
  try { pl = await worldGet('planes'); } catch { return; }
  const p = worldPlace();
  if (!p || !pl.data) return;
  const radius = pref('ovRadius', 3); // km
  const cos = Math.cos(p.lat * Math.PI / 180);
  const now = Date.now();
  for (const [hex, t] of shownFor) if (now - t > 20 * 60_000) shownFor.delete(hex);
  const soon = [];
  for (const a of pl.data.ac ?? pl.data.aircraft ?? []) {
    if (typeof a.lat !== 'number' || typeof a.lon !== 'number' || a.alt_baro === 'ground' || !a.hex) continue;
    if (shownFor.has(a.hex) || timers.has(a.hex)) continue;
    // Where it is now relative to you (km, east and north), and its velocity (km/s).
    const age = (now - pl.at) / 1000 + (a.seen_pos ?? a.seen ?? 0);
    const sp = typeof a.gs === 'number' ? a.gs * 1.852 / 3600 : 0;
    const tr = (a.track ?? a.true_heading ?? 0) * Math.PI / 180;
    const vx = sp * Math.sin(tr), vy = sp * Math.cos(tr);
    const x = (a.lon - p.lon) * cos * 111.32 + vx * age, y = (a.lat - p.lat) * 110.57 + vy * age;
    const v2 = vx * vx + vy * vy;
    const tca = v2 ? Math.max(0, -(x * vx + y * vy) / v2) : 0;
    if (tca > LOOK_AHEAD) continue;
    const dmin = Math.hypot(x + vx * tca, y + vy * tca);
    if (dmin > radius || (tca === 0 && Math.hypot(x, y) > radius)) continue;
    soon.push({
      hex: a.hex, call: (a.flight ?? '').trim() || a.r || '', desc: a.desc, t: a.t, lat: a.lat, lon: a.lon, track: a.track ?? 0, tca,
      ft: typeof a.alt_baro === 'number' ? Math.round(a.alt_baro / 100) * 100 : null,
      mph: typeof a.gs === 'number' ? Math.round(a.gs * 1.151) : null,
    });
  }
  if (!soon.length) return;
  await lookUp(soon);
  // Show each when it's about 20 seconds from its closest point.
  for (const a of soon) timers.set(a.hex, setTimeout(() => show(a), Math.max(0, (a.tca - 20) * 1000)));
}

export function initOverhead(opts) {
  seen = opts.seen;
  go = opts.go;
  setTimeout(check, 10_000);
  setInterval(check, EVERY);
}
