// Real-time sky (1.8, Settings › Appearance › Background and weather): the living background's wash follows the
// sun's real height through the whole day instead of switching between four looks. Night, blue
// hour, dawn or dusk, golden hour, morning, midday and back again, from where the sun stands at
// your weather place (SunCalc, on this PC), with a soft glow low on the side the sun is on.
// Mornings lean rose and gold, evenings deeper orange and violet.
//
// It changes a little each minute at most, and only when the colours move enough to see: a few
// numbers on the backdrop's layer, painted once, with nothing animating in between.
import SunCalc from 'suncalc';

// The wash at each sun height (degrees): top, middle and low colours as [r, g, b, alpha].
const DAWN = [
  [-90, [10, 20, 80, 0.42], [8, 12, 50, 0.22], [0, 0, 20, 0.1]],
  [-14, [14, 26, 92, 0.42], [20, 24, 72, 0.22], [10, 10, 40, 0.1]],
  [-8, [30, 48, 136, 0.38], [84, 66, 148, 0.2], [150, 90, 140, 0.1]],
  [-3, [64, 74, 156, 0.3], [236, 120, 140, 0.18], [255, 160, 100, 0.16]],
  [2, [255, 168, 110, 0.26], [255, 120, 140, 0.13], [255, 196, 130, 0.12]],
  [8, [255, 200, 140, 0.2], [255, 190, 150, 0.08], [255, 220, 170, 0.06]],
  [22, [140, 196, 255, 0.17], [160, 205, 255, 0.06], [200, 225, 255, 0.03]],
  [55, [110, 180, 255, 0.2], [170, 215, 255, 0.07], [210, 232, 255, 0.03]],
];
const DUSK = DAWN.map(([a, t, m, l]) => [a, t, m, l]);
DUSK[2] = [-8, [26, 36, 120, 0.4], [96, 52, 140, 0.22], [170, 70, 120, 0.12]];
DUSK[3] = [-3, [70, 56, 140, 0.32], [220, 90, 120, 0.2], [255, 120, 70, 0.2]];
DUSK[4] = [2, [255, 140, 80, 0.3], [200, 80, 140, 0.15], [255, 170, 90, 0.16]];
DUSK[5] = [8, [255, 180, 110, 0.24], [255, 150, 110, 0.1], [255, 200, 140, 0.08]];

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
function washAt(alt, evening) {
  const t = evening ? DUSK : DAWN;
  let i = 0;
  while (i < t.length - 2 && alt > t[i + 1][0]) i++;
  const [a0, ...c0] = t[i], [a1, ...c1] = t[i + 1];
  const k = Math.min(1, Math.max(0, (alt - a0) / (a1 - a0)));
  return c0.map((c, j) => mix(c, c1[j], k));
}
const rgba = ([r, g, b, a]) => `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a.toFixed(2)})`;

/** The name for the part of the day, as the README and the preview's slider say it. */
export function partOfDay(alt, evening) {
  if (alt < -12) return 'Night';
  if (alt < -4) return 'Blue hour';
  if (alt < 1) return evening ? 'Dusk' : 'Dawn';
  if (alt < 9) return evening ? 'Golden hour' : 'Sunrise';
  if (alt < 35) return evening ? 'Afternoon' : 'Morning';
  return 'Midday';
}

/**
 * The sky's look at `date` from `lat`, `lon`: the three wash colours, the sun's glow (place and
 * colour), the old four-way phase (for the clouds' night look) and the part of the day.
 */
export function skyLook(date, lat, lon) {
  const sun = SunCalc.getPosition(date, lat, lon);
  const alt = (sun.altitude * 180) / Math.PI;
  // Evening once the sun has passed the meridian (its azimuth turns west, positive in SunCalc).
  const evening = sun.azimuth > 0;
  const [c1, c2, c3] = washAt(alt, evening);
  // The glow: across from the sun's direction (facing the equator, as the stars do), low near
  // the horizon and higher as the sun climbs; strongest around sunrise and sunset.
  const face = lat >= 0 ? 0 : Math.PI;
  const d = Math.atan2(Math.sin(sun.azimuth - face), Math.cos(sun.azimuth - face));
  const sx = 50 + Math.max(-1, Math.min(1, d / (Math.PI / 2))) * 42;
  const sy = 92 - Math.max(0, Math.min(1, (alt + 6) / 50)) * 78;
  const near = Math.max(0, 1 - Math.abs(alt - 2) / 12);
  const glowA = alt < -9 ? 0 : Math.min(0.34, 0.1 + near * 0.24) * Math.min(1, (alt + 9) / 5);
  const warm = Math.max(0, Math.min(1, (20 - alt) / 20));
  const glow = [255, 240 - 70 * warm, 210 - 110 * warm, glowA];
  const phase = Math.abs(alt) < 5 ? (evening ? 'dusk' : 'dawn') : alt > 0 ? 'day' : 'night';
  return { c1: rgba(c1), c2: rgba(c2), c3: rgba(c3), sx: `${sx.toFixed(0)}%`, sy: `${sy.toFixed(0)}%`, glow: rgba(glow), phase, alt, evening, part: partOfDay(alt, evening) };
}

let shown = '';
/** Puts the look on the backdrop's sky layer (`el`); returns the phase. Paints only on a change. */
export function applySkyLook(el, look) {
  const key = `${look.c1}|${look.c2}|${look.c3}|${look.sx}|${look.sy}|${look.glow}`;
  if (key !== shown) {
    shown = key;
    el.style.setProperty('--rs-1', look.c1);
    el.style.setProperty('--rs-2', look.c2);
    el.style.setProperty('--rs-3', look.c3);
    el.style.setProperty('--rs-sx', look.sx);
    el.style.setProperty('--rs-sy', look.sy);
    el.style.setProperty('--rs-glow', look.glow);
  }
  return look.phase;
}
