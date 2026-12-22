// The real night sky over your place (1.8): where the bright stars from the built-in list
// (star-data.js) stand at a given time, and two ways of drawing them: a full picture for the
// backdrop behind the Music page, and the stars and constellation figures for World › Sky view,
// where hovering a figure names it. All worked out on this PC; nothing is fetched.
//
// The arithmetic is the usual one for a star chart: the sidereal time at your longitude turns
// each star's right ascension into an hour angle, and with your latitude that gives its height
// above the horizon and its direction. Star positions are for the year 2000; the sky has moved
// about a third of a degree since, which nobody can see in a backdrop.
import { FIGURES, STARS } from './star-data.js';

const RAD = Math.PI / 180;
const N = STARS.length / 4;
const TINTS = ['#ffffff', '#dfe8ff', '#fff0dc'];

/**
 * Every star's place in the sky at `date` from `lat`, `lon`: { alt, az, mag, tint } with alt and
 * az in radians and az measured from the south towards the west (as SunCalc does).
 */
export function starsAt(date, lat, lon) {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  const lst = ((280.46061837 + 360.98564736629 * (jd - 2451545) + lon) % 360 + 360) % 360;
  const phi = lat * RAD, sp = Math.sin(phi), cp = Math.cos(phi);
  const out = new Array(N);
  for (let i = 0; i < N; i++) {
    const ra = STARS[i * 4] / 10, dec = (STARS[i * 4 + 1] / 10) * RAD;
    const h = (lst - ra) * RAD;
    const sd = Math.sin(dec), cd = Math.cos(dec), ch = Math.cos(h);
    const alt = Math.asin(sp * sd + cp * cd * ch);
    const az = Math.atan2(Math.sin(h) * cd, ch * cd * sp - sd * cp);
    out[i] = { alt, az, mag: STARS[i * 4 + 2] / 10, tint: STARS[i * 4 + 3] };
  }
  return out;
}

// Which way the backdrop faces: south in the northern half of the world, north in the southern,
// so the stars that wheel overhead through the night are the ones you would see.
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// A line between two stars on either side of the picture's back edge would cut across the whole
// picture: such lines are left out.
const across = (a, b, face) => Math.abs(wrap(a.az - face) - wrap(b.az - face)) > Math.PI;
export const facing = (lat) => (lat >= 0 ? 0 : Math.PI);

/**
 * Where a point in the sky lands in a `w` × `h` picture of the sky facing the equator, the horizon
 * near the bottom and the zenith at the top. The same scale both ways, and each degree of direction
 * shrinks with height (as it does on the sky), so the figures keep their shapes.
 */
export function backdropXY(alt, az, lat, w, h) {
  const s = (h * 0.95) / 88;
  const d = wrap(az - facing(lat));
  return [w / 2 + (d / RAD) * Math.cos(alt) * s, h * 0.95 - (alt / RAD) * s];
}

const svgUrl = (w, h, body, defs = '') =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${defs}${body}</svg>`)}")`;
const DEFS = `<defs>${TINTS.map((c, i) => `<radialGradient id='h${i}'><stop offset='0' stop-color='${c}' stop-opacity='.7'/><stop offset='.35' stop-color='${c}' stop-opacity='.18'/><stop offset='1' stop-color='${c}' stop-opacity='0'/></radialGradient>`).join('')}</defs>`;
const sizeOf = (mag) => Math.min(2.6, Math.max(0.5, 2.3 - 0.42 * mag));
const glowOf = (mag) => Math.min(1, Math.max(0.35, 1.02 - 0.13 * mag));

function starSvg(x, y, s) {
  const r = sizeOf(s.mag), op = glowOf(s.mag);
  const X = (Math.round(x * 2) / 2).toFixed(1), Y = (Math.round(y * 2) / 2).toFixed(1);
  let c = '';
  if (s.mag < 1.8) c += `<circle cx="${X}" cy="${Y}" r="${(r * 3.6).toFixed(2)}" fill="url(#h${s.tint})" fill-opacity="${(op * 0.6).toFixed(2)}"/>`;
  return `${c}<circle cx="${X}" cy="${Y}" r="${r.toFixed(2)}" fill="${TINTS[s.tint]}" fill-opacity="${op.toFixed(2)}"/>`;
}

/**
 * The backdrop's two pictures for a `w` × `h` window: `steady` (the fainter stars and the
 * constellation lines) and `twinkle` (the brighter stars, which the page lets twinkle slowly).
 */
export function backdropSky(date, lat, lon, w, h) {
  const list = starsAt(date, lat, lon);
  const pts = list.map((s) => (s.alt > 0.02 ? backdropXY(s.alt, s.az, lat, w, h) : null));
  const inside = (p) => p && p[0] > -4 && p[0] < w + 4 && p[1] > -4;
  let lines = '';
  for (const [, pairs] of FIGURES) {
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pts[pairs[i]], b = pts[pairs[i + 1]];
      if (!a || !b || (!inside(a) && !inside(b)) || across(list[pairs[i]], list[pairs[i + 1]], facing(lat))) continue;
      // Each line stops just short of its stars, so they stay clean points of light.
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), g = Math.min(6, l * 0.2) / (l || 1);
      lines += `M${(a[0] + dx * g).toFixed(1)} ${(a[1] + dy * g).toFixed(1)}L${(b[0] - dx * g).toFixed(1)} ${(b[1] - dy * g).toFixed(1)}`;
    }
  }
  let steady = lines ? `<path d="${lines}" stroke="#cfdcff" stroke-opacity=".24" stroke-width=".7" stroke-linecap="round" fill="none"/>` : '';
  let twinkle = '';
  list.forEach((s, i) => {
    if (!inside(pts[i])) return;
    const dot = starSvg(pts[i][0], pts[i][1], s);
    if (s.mag < 2.3) twinkle += dot; else steady += dot;
  });
  return { steady: svgUrl(w, h, steady, DEFS), twinkle: svgUrl(w, h, twinkle, DEFS), count: pts.filter(inside).length };
}

/**
 * World › Sky view's stars and figures, drawn `w` wide with its own `xy(azFromSouth, alt)`. Each figure
 * is a group that names itself on hover or focus (style.css shows the name).
 */
export function skyViewStars(date, lat, lon, xy, opacity, w) {
  if (opacity <= 0) return '';
  const list = starsAt(date, lat, lon);
  const pts = list.map((s) => (s.alt > 0.03 ? xy(s.az, s.alt).map(Number) : null));
  let dots = '';
  list.forEach((s, i) => {
    if (!pts[i] || s.mag > 4.4) return;
    const r = Math.max(0.5, 2.2 - 0.38 * s.mag);
    dots += `<circle cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="${r.toFixed(2)}" fill="${TINTS[s.tint]}" opacity="${glowOf(s.mag).toFixed(2)}"/>`;
  });
  let figs = '';
  for (const [name, pairs] of FIGURES) {
    let d = '';
    const seen = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pts[pairs[i]], b = pts[pairs[i + 1]];
      if (!a || !b || across(list[pairs[i]], list[pairs[i + 1]], 0)) continue;
      d += `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`;
      seen.push(a, b);
    }
    if (seen.length < 4) continue;
    // The name sits over the figure's middle, moved in where the picture's edge would cut it off.
    const half = name.length * 3.6 + 10;
    const cx = Math.min(w - half, Math.max(half, seen.reduce((t, p) => t + p[0], 0) / seen.length));
    const ly = Math.max(20, Math.min(...seen.map((p) => p[1])) - 8);
    figs += `<g class="wd-con" tabindex="0" role="img" aria-label="${name}"><path d="${d}" class="wd-con-l"/><path d="${d}" class="wd-con-hit"/>`
      + `<text x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" class="wd-svg-t wd-con-n">${name}</text></g>`;
  }
  return `<g opacity="${opacity}">${dots}</g><g class="wd-cons" opacity="${Math.min(1, opacity + 0.2)}">${figs}</g>`;
}
