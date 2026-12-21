// Sky events for the backdrop (1.8): meteor shower nights, the aurora, and eclipses.
//
// - Meteor nights: the shower list Sky alerts already keeps (sky-alerts.js). On the night of a
//   peak, and the nights either side, the backdrop's falling stars come far more often and the
//   Weather page names the shower.
// - Aurora: NOAA SWPC's planetary K index (US government, public domain), the latest reading,
//   fetched by the Rust side (sky.rs) at most once an hour, only at night and only while the
//   Aurora switch is on. Compared with how far from the magnetic pole you are.
// - Eclipses: a built-in table of every solar and lunar eclipse from 2026 to 2035 with its peak
//   time (UTC) and rough areas it can be seen from. A lunar eclipse counts as visible when the
//   moon is up where you are at its peak; a solar one when the sun is up and you are inside one
//   of its rough areas. Good to a few minutes and a few hundred kilometres: an approximation,
//   never a guide for where to stand.
import SunCalc from 'suncalc';
import { invoke } from '@tauri-apps/api/core';
import { magLat, nextShower, reachAt } from './sky-alerts.js';
import { readJson } from './util.js';

const H = 3_600_000;

// ---------- Meteor nights ----------
/** The shower whose peak night this is (or the night either side), or null. */
export function showerNight(lat, now = new Date()) {
  const s = nextShower(lat, new Date(now.getTime() - 36 * H));
  if (!s) return null;
  // `at` is local midnight starting the peak day; its night runs into the next morning.
  const from = s.at.getTime() - 12 * H, to = s.at.getTime() + 36 * H;
  return now >= from && now < to ? s : null;
}
/** The small note for the Weather page, or ''. */
export function showerNote(lat, now = new Date()) {
  const s = showerNight(lat, now);
  if (!s) return '';
  const peak = s.at.toDateString() === now.toDateString() ? 'peak tonight' : s.at > now ? 'peak tomorrow night' : 'are still busy tonight';
  return `The ${s.name} ${peak}: up to about ${s.zhr} meteors an hour from a dark place, fewer near city lights.`;
}

// ---------- Aurora ----------
let kp = readJson('kpNow'); // { at, kp }
let kpBusy = false;
/** The latest K index, fetched at most once an hour (only when asked). Null until it arrives. */
export async function kpNow() {
  if (kp && Date.now() - kp.at < H) return kp.kp;
  if (kpBusy) return kp?.kp ?? null;
  kpBusy = true;
  try {
    const v = await invoke('sky_kp_now');
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('no reading');
    kp = { at: Date.now(), kp: v };
    localStorage.setItem('kpNow', JSON.stringify(kp));
  } catch (e) {
    console.error('kp now', e);
    kp = { at: Date.now() - H + 15 * 60_000, kp: kp?.kp ?? null }; // try again in a quarter of an hour
  } finally { kpBusy = false; }
  return kp.kp;
}
/** How strong the aurora would look here at `k`: 0 (not seen) to 1. */
export function auroraStrength(k, lat, lon) {
  if (!Number.isFinite(k)) return 0;
  const over = Math.abs(magLat(lat, lon)) - reachAt(k);
  return over < -1 ? 0 : Math.min(1, 0.4 + (over + 1) * 0.12);
}

// ---------- Eclipses ----------
// [kind, type, peak UTC, rough areas]. Areas are [south, north, west, east] in degrees;
// lunar ones need none (the moon being up is the test).
const ECLIPSES = [
  ['solar', 'annular', '2026-02-17T12:13Z', [[-90, -50, -180, 180], [-56, -30, -75, 40]]],
  ['lunar', 'total', '2026-03-03T11:34Z'],
  ['solar', 'total', '2026-08-12T17:46Z', [[35, 85, -75, 30], [25, 60, -100, 40]]],
  ['lunar', 'partial', '2026-08-28T04:13Z'],
  ['solar', 'annular', '2027-02-06T16:00Z', [[-60, 15, -90, 20]]],
  ['solar', 'total', '2027-08-02T10:07Z', [[0, 62, -25, 90]]],
  ['lunar', 'partial', '2028-01-12T04:13Z'],
  ['solar', 'annular', '2028-01-26T15:08Z', [[-40, 60, -95, 10]]],
  ['lunar', 'partial', '2028-07-06T18:20Z'],
  ['solar', 'total', '2028-07-22T02:56Z', [[-60, 20, 90, 180]]],
  ['lunar', 'total', '2028-12-31T16:52Z'],
  ['solar', 'partial', '2029-01-14T17:13Z', [[5, 75, -170, -50]]],
  ['solar', 'partial', '2029-06-12T04:06Z', [[40, 90, -180, 180]]],
  ['lunar', 'total', '2029-06-26T03:22Z'],
  ['solar', 'partial', '2029-07-11T15:37Z', [[-60, -30, -80, -50]]],
  ['solar', 'partial', '2029-12-05T15:03Z', [[-90, -35, -80, -20]]],
  ['lunar', 'total', '2029-12-20T22:42Z'],
  ['solar', 'annular', '2030-06-01T06:29Z', [[10, 75, -20, 160]]],
  ['lunar', 'partial', '2030-06-15T18:33Z'],
  ['solar', 'total', '2030-11-25T06:51Z', [[-60, -5, 0, 160]]],
  ['solar', 'annular', '2031-05-21T07:16Z', [[-35, 35, 0, 150]]],
  ['solar', 'hybrid', '2031-11-14T21:07Z', [[-25, 40, -170, -60]]],
  ['lunar', 'total', '2032-04-25T15:13Z'],
  ['solar', 'annular', '2032-05-09T13:26Z', [[-75, -15, -70, 40]]],
  ['lunar', 'total', '2032-10-18T19:02Z'],
  ['solar', 'partial', '2032-11-03T05:34Z', [[10, 70, 40, 150]]],
  ['solar', 'total', '2033-03-30T18:02Z', [[30, 85, -180, -95], [45, 80, 140, 180]]],
  ['lunar', 'total', '2033-04-14T19:13Z'],
  ['solar', 'partial', '2033-09-23T13:54Z', [[-90, -20, -80, 0]]],
  ['lunar', 'total', '2033-10-08T10:55Z'],
  ['solar', 'total', '2034-03-20T10:18Z', [[-25, 60, -20, 120]]],
  ['solar', 'annular', '2034-09-12T16:19Z', [[-60, 20, -90, -30]]],
  ['lunar', 'partial', '2034-09-28T02:46Z'],
  ['solar', 'annular', '2035-03-09T23:05Z', [[-60, 0, 110, 180], [-50, 0, -180, -150]]],
  ['lunar', 'partial', '2035-08-19T01:11Z'],
  ['solar', 'total', '2035-09-02T01:56Z', [[0, 65, 70, 180], [10, 50, -180, -150]]],
];
const inArea = (lat, lon, areas) => areas.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);
const NAME = { total: 'Total', partial: 'Partial', annular: 'Annular', hybrid: 'Hybrid' };

/**
 * An eclipse whose peak falls on `now`'s day where you are and that can be seen from your place:
 * { kind, type, peak, title }, or null. A lunar eclipse after midnight also counts the evening before.
 */
export function eclipseToday(lat, lon, now = new Date()) {
  const day = (t) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  for (const [kind, type, iso, areas] of ECLIPSES) {
    const peak = new Date(iso);
    const d = day(peak), today = day(now);
    const sameDay = d === today || (kind === 'lunar' && peak.getHours() < 6 && d - today === 86_400_000 && now.getHours() >= 12);
    if (!sameDay) continue;
    const up = kind === 'lunar' ? SunCalc.getMoonPosition(peak, lat, lon).altitude > 0
      : SunCalc.getPosition(peak, lat, lon).altitude > 0 && inArea(lat, lon, areas);
    if (!up) continue;
    return { kind, type, peak, title: `${NAME[type]} ${kind} eclipse` };
  }
  return null;
}
/**
 * The eclipse in words: { title: "Total lunar eclipse", when: "Tonight, peaks at 4:34 AM" }. A lunar
 * eclipse peaks at the same moment for everyone; the table's solar time is when it is greatest
 * anywhere on Earth, so where you are it peaks "around" then.
 */
export function eclipseWords(e, now = new Date()) {
  const t = e.peak.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const day = e.kind === 'lunar' && (e.peak.getHours() >= 17 || e.peak.toDateString() !== now.toDateString()) ? 'Tonight' : 'Today';
  const at = e.kind === 'solar' ? `peaks around ${t}` : `peaks at ${t}`;
  return { title: e.title, when: e.peak < now ? `${day}, ${at.replace('peaks', 'peaked')}` : `${day}, ${at}` };
}
