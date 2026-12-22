// Retromorphism's colours (Settings › Appearance › Retromorphism colours). Out of the box they
// live in styles/retro/tokens.css. A ready-made set, or one worked out from your main colour
// (retro-themes.js), is laid over those, and any single colour you change goes on top. Each is
// worked out here into every shade the style draws with it, and set on <html>.
//
// Whatever is picked, words stay readable: a colour used for text or small icons is moved
// lighter or darker until it stands out enough from the plastic or the screen behind it, and
// the symbol on a coloured key is dark or white, whichever reads better.
import { contrast } from './color.js';
import { MINE, fromLch, themeColours, themeId } from './retro-themes.js';

export const HEX = /^#[0-9a-f]{6}$/i;
const STORE = 'retroColours';

/** The colours you can change: [key, name, the default in Dark, the default in Light]. */
export const RETRO = [
  ['keys', 'Main keys and lights', '#ff7a2f', '#e8602a'],
  ['screen', 'Screens', '#ffb43c', '#b9c795'],
  ['s1', 'First stripe', '#2f9c95', '#2f9c95'],
  ['s2', 'Second stripe', '#e9b53a', '#e9b53a'],
  ['s3', 'Third stripe', '#f07c2c', '#f07c2c'],
  ['s4', 'Fourth stripe', '#d6423a', '#d6423a'],
];

// What text can sit on: the ground, the cards, the wells pressed into them and the two halves of
// a key, as [lightness, strength], the same numbers as in tokens.css. A set's tint colours them.
const PLASTIC = {
  dark: { hue: 265, of: [[0.272, 0.005], [0.322, 0.007], [0.245, 0.003], [0.393, 0.009], [0.345, 0.011]] },
  light: { hue: 86, of: [[0.875, 0.034], [0.932, 0.026], [0.845, 0.037], [0.975, 0.014], [0.918, 0.027]] },
};
const plastic = (theme, { hue, tint = 1 }) => {
  const p = PLASTIC[theme === 'light' ? 'light' : 'dark'];
  return p.of.map(([l, c]) => fromLch(l, c * tint, hue ?? p.hue));
};

/** The colours you changed one by one. */
export function retroColours() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(STORE)); } catch { /* the defaults */ }
  return Object.fromEntries(RETRO.map(([k]) => [k, v?.[k]]).filter(([, c]) => HEX.test(c ?? '')));
}
export function saveRetroColours(v) {
  if (Object.keys(v).length) localStorage.setItem(STORE, JSON.stringify(v)); else localStorage.removeItem(STORE);
}

/** Everything in use: the set, with your own changes over it. */
export const coloursNow = (theme) => ({ ...themeColours(themeId(), theme === 'light'), ...retroColours() });
/** Whether the keys' colour is one you chose yourself, which Dull mode then leaves alone. */
export const ownKeys = () => themeId() === MINE || Boolean(retroColours().keys);

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
/** Colour a with `share` (0..1) of colour b mixed in. */
const mix = (a, b, share) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * share)); };
const triple = (c) => rgb(c).join(' ');
const fade = (c, a) => `rgba(${rgb(c).join(', ')}, ${a})`;
const worst = (c, on) => Math.min(...on.map((b) => contrast(c, b)));

/** c moved towards `to` just far enough to stand out from every colour in `on`. */
export function readable(c, on, to, ratio = 4.5) {
  for (let s = 0; s < 1; s += 0.04) {
    const t = mix(c, to, s);
    if (worst(t, on) >= ratio) return t;
  }
  return to;
}

/** Every shade made from the picked colours, as CSS variables, for the dark or light plastic. */
export function retroVars(picked, theme) {
  const light = theme === 'light';
  const end = light ? '#000000' : '#ffffff';
  const out = {}, body = plastic(theme, picked);
  if (picked.hue != null) { out['--bh'] = picked.hue.toFixed(1); out['--bt'] = picked.tint.toFixed(2); }
  if (picked.keys) {
    const c = picked.keys, top = mix(c, '#ffffff', 0.16); // a key is a little paler along its top
    out['--acc'] = c;
    out['--acc2'] = readable(c, body, end);
    out['--onacc'] = worst('#ffffff', [c, top]) > worst('#15130f', [c, top]) ? '#ffffff' : '#15130f';
  }
  if (picked.screen) {
    const c = picked.screen;
    if (light) {
      // A lit, pale screen tinted with the colour, and near-black writing
      const lcd = readable(mix(c, '#c4c8be', 0.45), ['#17201a'], '#ffffff', 8);
      const ink = mix('#131815', c, 0.06), ink2 = mix('#28302b', c, 0.08);
      Object.assign(out, { '--lcd': lcd, '--lcdb': mix(lcd, '#ffffff', 0.18), '--lcdink': ink, '--lcdw': triple(ink), '--lcdink2': readable(ink2, [lcd], '#000000', 6), '--off': fade(ink, 0.06), '--offbar': fade(ink, 0.15), '--wx': ink });
    } else {
      // A dark screen with glowing writing
      const lcd = mix('#0e0d0c', c, 0.05);
      const ink = readable(c, [lcd], '#ffffff', 7);
      Object.assign(out, { '--lcd': lcd, '--lcdb': mix('#121110', c, 0.02), '--lcdink': ink, '--lcdw': triple(ink), '--lcdink2': readable(mix(ink, lcd, 0.14), [lcd], '#ffffff', 5.5), '--off': fade(ink, 0.075), '--offbar': fade(ink, 0.16), '--glow': fade(ink, 0.1), '--halo': fade(ink, 0.4), '--wx': ink });
    }
  }
  for (const [k, name] of [['s1', '--teal'], ['s2', '--gold'], ['s3', '--amber'], ['s4', '--red']]) if (picked[k]) out[name] = picked[k];
  return out;
}

/** Whether the main colour is so close to the plastic that a key or light hardly shows. */
export const keysFaint = (theme) => { const c = coloursNow(theme); return Boolean(c.keys) && contrast(c.keys, plastic(theme, c)[1]) < 1.6; };
