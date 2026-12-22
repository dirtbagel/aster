// Retromorphism's ready-made colours (2.0.1), and working a whole set out from one colour you
// pick. A set is the keys, the screens, the four stripes and a tint for the plastic; the rest
// of the shades come from those (retro-colours.js and styles/retro/tokens.css).

/** [id, name, keys, screens, the four stripes, the plastic's hue and how strong it is]. Keys,
 *  screens and strength are [Dark, Light]. Sunset is the style's own look, kept in tokens.css. */
export const THEMES = [
  ['sunset', 'Sunset'],
  ['garage', 'Garage', ['#ff4b33', '#c2331a'], ['#ff9a3c', '#d2b06a'], ['#c4201c', '#e8502a', '#f59331', '#f7c65a'], 50, [0.6, 0.8]],
  ['cherry', 'Cherry', ['#ef4560', '#bf2440'], ['#ff6470', '#dca394'], ['#7a1f33', '#c8283d', '#ee6f6a', '#f3c3a5'], 20, [2.2, 0.8]],
  ['bubblegum', 'Bubblegum', ['#ff7fb2', '#dd4f8b'], ['#ffa3d2', '#e9a7bd'], ['#6ec3d1', '#f7d46a', '#ff9fbf', '#e0558f'], 350, [2.8, 0.9]],
  ['grape', 'Grape', ['#a98bff', '#6c4ad0'], ['#c8b0ff', '#b3a4e0'], ['#4b3a9e', '#7350d8', '#b48ae8', '#f0a6c8'], 295, [3.6, 0.8]],
  ['cobalt', 'Cobalt', ['#5b94ff', '#2459c9'], ['#7fd4ff', '#93b7dd'], ['#173f8f', '#2f6fe0', '#6fb4f0', '#f2c14b'], 258, [3.2, 0.5]],
  ['lagoon', 'Lagoon', ['#2cc4b5', '#0a6f68'], ['#5ff0d8', '#86ccb8'], ['#0f5f66', '#1f9c95', '#7fd0b5', '#f3b660'], 195, [3, 0.6]],
  ['phosphor', 'Phosphor', ['#46d46a', '#1d7736'], ['#5cff86', '#93d183'], ['#1d5a30', '#2f9c4c', '#86cf6a', '#d7e28a'], 150, [2.6, 0.7]],
  ['avocado', 'Avocado', ['#b4bf45', '#667117'], ['#d6e06a', '#c0c962'], ['#55611f', '#8a9a2c', '#d9a63a', '#b5562a'], 112, [3.2, 1.3]],
  ['mustard', 'Mustard', ['#f6c431', '#d79a0b'], ['#ffd75a', '#e2c65e'], ['#3b3a36', '#8a5a1c', '#d79a0b', '#f6dc7d'], 92, [2.4, 1.6]],
  ['walnut', 'Walnut', ['#d08a4e', '#97551f'], ['#ffcf8f', '#d6b27c'], ['#4a2a17', '#8a4f24', '#c98a4b', '#ecd0a0'], 60, [4.5, 1.6]],
  ['platinum', 'Platinum', ['#9fb4d6', '#4f6fa5'], ['#dfe9f5', '#c0cdd6'], ['#5b6470', '#8d97a5', '#4f6fa5', '#b7c3d3'], 255, [1, 0.15]],
];
/** The set worked out from your own main colour. */
export const MINE = 'mine';

const HEX = /^#[0-9a-f]{6}$/i;
const FIRST_ACCENT = '#3f7fd8';
export const accentNow = () => (HEX.test(localStorage.getItem('retroAccent') ?? '') ? localStorage.getItem('retroAccent') : FIRST_ACCENT);
export function themeId() {
  const id = localStorage.getItem('retroTheme');
  return id === MINE || THEMES.some(([k]) => k === id) ? id : 'sunset';
}

// ---------- Colour as the eye sees it: lightness, strength and hue (OKLCH) ----------
// Changing one of the three leaves the other two looking the same, which RGB can't do.
const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
export function toLch(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(x, y), (Math.atan2(y, x) * 180 / Math.PI + 360) % 360];
}
function channels(L, C, h) {
  const x = C * Math.cos(h * Math.PI / 180), y = C * Math.sin(h * Math.PI / 180);
  const l = (L + 0.3963377774 * x + 0.2158037573 * y) ** 3, m = (L - 0.1055613458 * x - 0.0638541728 * y) ** 3, s = (L - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
/** The nearest colour a screen can show, giving up strength rather than lightness or hue. */
export function fromLch(L, C, h) {
  let c = C, rgb = channels(L, c, h);
  while (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) { c = Math.max(0, c - 0.004); rgb = channels(L, c, h); }
  return `#${rgb.map((v) => Math.round(gam(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** A whole set from one colour: darker, lighter, stronger and softer versions of it. */
export function fromAccent(accent, light) {
  const [L, C, h] = toLch(accent);
  const at = (l, c) => fromLch(Math.min(0.93, Math.max(0.25, l)), c, h);
  const strong = Math.min(1, C / 0.1); // a grey stays grey all the way through
  return {
    keys: accent,
    screen: light ? at(0.78, 0.1 * strong) : at(0.85, 0.15 * strong),
    s1: at(L - 0.2, C * 0.85), s2: accent, s3: at(L + 0.12, C * 0.75), s4: at(L + 0.24, C * 0.4),
    hue: h, tint: (light ? 0.8 : 3) * strong,
  };
}

/** The colours of a set, for the dark or light plastic. Sunset has none: it is the stylesheet. */
export function themeColours(id, light, accent = accentNow()) {
  if (id === MINE) return fromAccent(accent, light);
  const t = THEMES.find(([k]) => k === id);
  if (!t?.[2]) return {};
  const [, , keys, screen, [s1, s2, s3, s4], hue, tint] = t, n = light ? 1 : 0;
  return { keys: keys[n], screen: screen[n], s1, s2, s3, s4, hue, tint: tint[n] };
}
