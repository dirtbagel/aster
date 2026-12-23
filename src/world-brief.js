// The World page in short, for the phone link (1.7): the same sources the PC's World page uses,
// read through its cache (world-data.js keeps each kind for a while, so a phone asking never goes over
// a service's limits), boiled down to plain numbers and words. Pictures, maps and links stay on the PC.
import SunCalc from 'suncalc';
import { ago } from './ago.js';
import { clock, day, issPass, km, moonName, nextFullMoon, until, worldGet, worldPlace } from './world-data.js';

const rad = Math.PI / 180;

async function sky() {
  const iss = await worldGet('iss');
  const place = worldPlace();
  if (!place) return null;
  const now = new Date();
  const { lat, lon } = place;
  const t = SunCalc.getTimes(now, lat, lon);
  const ill = SunCalc.getMoonIllumination(now);
  const mt = SunCalc.getMoonTimes(now, lat, lon);
  const pass = iss.data ? await issPass(iss.data, lat, lon) : null;
  const full = nextFullMoon(now);
  return {
    place: place.name ?? '',
    sunUp: SunCalc.getPosition(now, lat, lon).altitude > 0,
    sunrise: clock(t.sunrise), sunset: clock(t.sunset),
    moon: { name: moonName(ill.phase), lit: Math.round(ill.fraction * 100), phase: ill.phase, rise: clock(mt.rise), set: clock(mt.set) },
    fullMoon: full ? day(full) : '',
    station: pass ? { when: `${day(pass.start)} ${clock(pass.start)}`, in: until(pass.start.getTime()), peak: Math.round(pass.peak), dark: Boolean(pass.dark) } : null,
  };
}

async function earth() {
  const [q, s] = await Promise.all([worldGet('quakes'), worldGet('storms')]);
  return {
    quakes: (q.data?.features ?? []).slice(0, 8).map((f) => ({ mag: Number(f.properties?.mag ?? 0), place: String(f.properties?.place ?? 'Unknown place'), ago: ago(f.properties?.time ?? Date.now()) })),
    storms: (s.data?.activeStorms ?? []).slice(0, 8).map((st) => ({ name: `${st.classification ?? ''} ${st.name ?? ''}`.trim(), mph: st.intensity ? Math.round(Number(st.intensity) * 1.15078) : null })),
    noQuakes: Boolean(q.err && !q.data), noStorms: Boolean(s.err && !s.data), // not known, which isn't the same as none
    err: q.err || s.err ? 'Some of this couldn’t be loaded on the PC just now.' : '',
  };
}

async function launches() {
  const l = await worldGet('launches');
  return {
    list: (l.data?.results ?? []).slice(0, 10).map((r) => ({
      name: String(r.name ?? ''),
      by: [r.launch_service_provider?.name, r.pad?.location?.name].filter(Boolean).join(' · '),
      in: until(Date.parse(r.net)),
      when: `${day(r.net)} ${clock(r.net)}`,
      status: r.status?.abbrev && r.status.abbrev !== 'Go' ? String(r.status.abbrev) : '',
    })),
    err: l.err ? 'The launch list couldn’t be loaded on the PC just now.' : '',
  };
}

async function overhead() {
  const p = await worldGet('planes');
  const place = worldPlace();
  if (!place) return null;
  const { lat, lon } = place;
  const planes = (p.data?.ac ?? p.data?.aircraft ?? [])
    .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number' && a.alt_baro !== 'ground')
    .map((a) => ({
      call: String((a.flight ?? '').trim() || a.r || a.hex || ''),
      type: String(a.desc ?? a.t ?? ''),
      ft: typeof a.alt_baro === 'number' ? Math.round(a.alt_baro) : null,
      mph: typeof a.gs === 'number' ? Math.round(a.gs * 1.151) : null,
      // Where it is from you, in km east and north, for the little radar.
      x: Math.round((a.lon - lon) * Math.cos(lat * rad) * 111.32 * 10) / 10,
      y: Math.round((a.lat - lat) * 110.57 * 10) / 10,
      track: Math.round(a.track ?? a.true_heading ?? 0),
      d: km(lat, lon, a.lat, a.lon),
    }))
    .filter((s) => s.d <= 100)
    .sort((a, b) => a.d - b.d)
    .slice(0, 24)
    .map((s) => ({ ...s, miles: Math.round(s.d * 0.621), d: undefined }));
  return { planes, err: p.err ? 'Aircraft couldn’t be loaded on the PC just now.' : '' };
}

const KINDS = { sky, earth, launches, overhead };
/** One World view in short: 'sky', 'earth', 'launches' or 'overhead'. */
export async function worldBrief(kind) {
  return (KINDS[kind] ?? sky)();
}
