// Meteor showers and how far south an aurora reaches: the lists and sums that Sky alerts
// (sky-alerts.js) and the backdrop's night sky (sky-events.js) share.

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
