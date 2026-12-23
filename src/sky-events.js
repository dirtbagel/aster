// Sky events for the backdrop (1.8): meteor shower nights, the aurora, and eclipses.
//
// - Meteor nights: the shower list Sky alerts uses too (sky-sums.js). On the night of a
//   peak, and the nights either side, the backdrop's falling stars come far more often and the
//   Weather page names the shower.
// - Aurora: NOAA SWPC's planetary K index (US government, public domain), the latest reading,
//   fetched by the Rust side (sky.rs) at most once an hour, only at night and only while the
//   Aurora switch is on. Compared with how far from the magnetic pole you are.
// - Eclipses: the solar and lunar eclipses from 2026 to 2035 (eclipse-data.js). A lunar eclipse
//   counts as visible when the moon is up where you are at its peak. A solar one is worked out for
//   your own place: when the most of the sun is covered there, and whether that is all of it.
//   Good to about a minute, but never a guide for where to stand or when it is safe to look.
import SunCalc from 'suncalc';
import { invoke } from '@tauri-apps/api/core';
import { magLat, nextShower, reachAt } from './sky-sums.js';
import { readJson } from './util.js';
import { LUNAR, SOLAR } from './eclipse-data.js';

const H = 3_600_000;

// ---------- Meteor nights ----------
// The date a night belongs to: the hours before 6 AM are still the evening before's night.
const nightOf = (now) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() < 6 ? 1 : 0));
const nightsFrom = (a, b) => Math.round((b - a) / (24 * H)); // rounded: a clock change makes a day 23 or 25 hours

/** The shower whose peak night this is (or the night either side), or null. */
export function showerNight(lat, now = new Date()) {
  const night = nightOf(now);
  const s = nextShower(lat, new Date(night.getFullYear(), night.getMonth(), night.getDate() - 1));
  // `at` is local midnight starting the peak day; its night runs into the next morning.
  return s && nightsFrom(night, s.at) <= 1 ? s : null;
}
/** Nights from tonight to the shower's peak night: 0 from that evening until the morning after. */
export const nightsTo = (s, now = new Date()) => nightsFrom(nightOf(now), s.at);
/** The shower whose peak night this is or comes next. */
export const comingShower = (lat, now = new Date()) => nextShower(lat, nightOf(now));
/** The small note for the Weather page, or ''. */
export function showerNote(lat, now = new Date()) {
  const s = showerNight(lat, now);
  if (!s) return '';
  const left = nightsTo(s, now);
  const peak = left === 0 ? 'peak tonight' : left > 0 ? 'peak tomorrow night' : 'are still busy tonight';
  return `The ${s.name} ${peak}: up to about ${s.zhr} meteors an hour from a dark place, fewer near city lights.`;
}

// ---------- Aurora ----------
const KP_STALE = 6 * H; // a reading older than this says nothing about tonight
const KP_WAIT = 60_000;
let kp = readJson('kpNow'); // { at: when to count an hour from, kp, read: when the reading arrived }
let kpBusy = false;
const kpGood = () => {
  const age = Date.now() - (kp?.read ?? kp?.at ?? 0);
  return age > -60_000 && age < KP_STALE ? kp?.kp ?? null : null;
};
/** The latest K index, fetched at most once an hour (only when asked). Null until it arrives. */
export async function kpNow() {
  if (kp && Date.now() - kp.at < H && kp.at <= Date.now() + 60_000) return kpGood();
  if (kpBusy) return kpGood();
  kpBusy = true;
  try {
    // An answer that never comes must not stop it asking again.
    const v = await Promise.race([invoke('sky_kp_now'), new Promise((_, no) => { setTimeout(() => no(new Error('no answer')), KP_WAIT); })]);
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('no reading');
    kp = { at: Date.now(), kp: v, read: Date.now() };
    localStorage.setItem('kpNow', JSON.stringify(kp));
  } catch (e) {
    console.error('kp now', e);
    kp = { at: Date.now() - H + 15 * 60_000, kp: kp?.kp ?? null, read: kp?.read ?? kp?.at ?? 0 }; // try again in a quarter of an hour
  } finally { kpBusy = false; }
  return kpGood();
}
/** How strong the aurora would look here at `k`: 0 (not seen) to 1. */
export function auroraStrength(k, lat, lon) {
  if (!Number.isFinite(k)) return 0;
  const over = Math.abs(magLat(lat, lon)) - reachAt(k);
  return over < -1 ? 0 : Math.min(1, 0.4 + (over + 1) * 0.12);
}

// ---------- Eclipses ----------
const RAD = Math.PI / 180;
const INNER = 0.54596;            // how much narrower the full shadow is than the outer one
const CONE1 = 0.00468, CONE2 = 0.00465; // how fast each narrows on the way down to the ground
const HORIZON = -0.0145;          // the sun still shows a little below level (0.83 degrees)

// The solar eclipse `s` (a row of SOLAR) `h` hours from its reference time, seen from the place
// `g`: how much of the sun's width is covered (`mag`), whether the sun is up, and whether the moon
// sits wholly in front of it.
function solarView(s, h, g) {
  const [, x0, x1, x2, y0, y1, y2, d0, d1, l1, turn] = s;
  const d = (d0 + d1 * h) * RAD, a = (turn + 15.0015 * h) * RAD + g.lon;
  const sd = Math.sin(d), cd = Math.cos(d), ca = Math.cos(a);
  const up = g.sin * sd + g.cos * cd * ca; // towards the sun: 1 overhead, 0 on the horizon
  const off = Math.hypot(x0 + (x1 + x2 * h) * h - g.cos * Math.sin(a), y0 + (y1 + y2 * h) * h - (g.sin * cd - g.cos * sd * ca));
  const outer = l1 - up * CONE1, inner = l1 - INNER - up * CONE2;
  return { mag: (outer - off) / (outer + inner), up: up > HORIZON, full: off < Math.abs(inner) ? (inner < 0 ? 'total' : 'annular') : 'partial' };
}

/**
 * The solar eclipse `s` from one place: { type, peak } at its best moment there with the sun up,
 * or null when it can't be seen (or covers less than a fiftieth of the sun's width).
 */
function solarAt(s, lat, lon) {
  // The Earth is slightly flattened, which moves the shadow's edge by up to 20 km.
  const flat = Math.atan(0.996647 * Math.tan(lat * RAD));
  const g = { lon: lon * RAD, sin: 0.996647 * Math.sin(flat), cos: Math.cos(flat) };
  let best = null, at = 0;
  const look = (from, to, step) => {
    for (let h = from; h <= to; h += step) {
      const v = solarView(s, h, g);
      if (v.up && v.mag > (best?.mag ?? 0.02)) { best = v; at = h; }
    }
  };
  look(-3.5, 3.5, 1 / 20);
  if (!best) return null;
  look(at - 1 / 20, at + 1 / 20, 1 / 600);
  return { type: best.full, peak: new Date(Date.parse(s[0]) + at * H) };
}

const NAME = { total: 'Total', partial: 'Partial', annular: 'Annular' };
const DAY = 24 * H;

/**
 * An eclipse whose peak falls on `now`'s day where you are and that can be seen from your place:
 * { kind, type, peak, title }, or null. A lunar eclipse after midnight also counts the evening before.
 */
export function eclipseToday(lat, lon, now = new Date()) {
  const day = (t) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  const found = (kind, type, peak) => ({ kind, type, peak, title: `${NAME[type]} ${kind} eclipse` });
  for (const [type, iso] of LUNAR) {
    const peak = new Date(iso);
    if (Math.abs(peak - now) > 2 * DAY) continue;
    const eve = new Date(peak);
    eve.setDate(eve.getDate() - 1);
    const tonight = day(peak) === day(now) || (peak.getHours() < 6 && day(eve) === day(now) && now.getHours() >= 12);
    if (tonight && SunCalc.getMoonPosition(peak, lat, lon).altitude > 0) return found('lunar', type, peak);
  }
  for (const s of SOLAR) {
    if (Math.abs(Date.parse(s[0]) - now) > 2 * DAY) continue;
    const e = solarAt(s, lat, lon);
    if (e && day(e.peak) === day(now)) return found('solar', e.type, e.peak);
  }
  return null;
}
/** The eclipse in words: { title: "Total lunar eclipse", when: "Tonight, peaks at 4:34 AM" }. */
export function eclipseWords(e, now = new Date()) {
  const t = e.peak.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = e.kind === 'lunar' && (e.peak.getHours() >= 17 || e.peak.toDateString() !== now.toDateString()) ? 'Tonight' : 'Today';
  return { title: e.title, when: `${day}, ${e.peak < now ? 'peaked' : 'peaks'} at ${t}` };
}
