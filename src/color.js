// Pull an ambient palette out of a cover image: a dark background tone and
// three accent colours for the blurred blobs.

export const DEFAULT_PALETTE = { bg: '#141420', c1: '#5b5bd6', c2: '#2b7f9e', c3: '#c48b5a', accent: '#ffffff', onAccent: '#141420', dim: 0 };

async function decoded(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}
const whole = (img) => ({ x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight });
/**
 * The part of a picture worth showing: all of it, apart from what YouTube adds. Its older pictures
 * are 4:3 with black bars above and below, and a song it made a video of itself has the album
 * cover in the middle of a wide picture (`inside`).
 */
function partOf(img, inside) {
  const p = whole(img);
  if (Math.abs(p.w / p.h - 4 / 3) < 0.02 && barred(img)) { p.y = p.h / 8; p.h *= 3 / 4; }
  if (inside && p.w > p.h) { p.x = (p.w - p.h) / 2; p.w = p.h; }
  return p;
}
/** Whether the top and bottom eighths are black from side to side. */
function barred(img) {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 24;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 32, 24);
  // Two of the three rows in each bar: the third touches the picture.
  return [0, 22].every((y) => x.getImageData(0, y, 32, 2).data.every((v, i) => i % 4 === 3 || v < 14));
}
/** A copy of that part, no longer than `most` pixels on either side; the picture itself where it is all of it and that small already. */
function atMost(img, part, most) {
  const k = Math.min(1, most / Math.max(part.w, part.h));
  if (k === 1 && part.w === img.naturalWidth && part.h === img.naturalHeight) return img.src;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(part.w * k));
  c.height = Math.max(1, Math.round(part.h * k));
  const x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(img, part.x, part.y, part.w, part.h, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.92);
}
/**
 * All the player makes of a cover, from reading it once: its colours; the picture to show, no larger
 * than Aster ever shows it (a video's can be 1920 pixels wide); a small one for the blurred backs;
 * and whether it is wide, as a video's is.
 */
export async function coverParts(src, inside = false) {
  const img = await decoded(src), part = partOf(img, inside);
  return { palette: paletteOf(img, part), picture: atMost(img, part, 1200), back: atMost(img, part, 160), width: img.naturalWidth, wide: part.w > part.h * 1.2 };
}
/** The same for the dashboard's small player. */
export async function smallCover(src, inside = false) {
  const img = await decoded(src), part = partOf(img, inside);
  return { palette: paletteOf(img, part), picture: atMost(img, part, 1200) };
}
export const paletteFromImage = async (src) => paletteOf(await decoded(src));

function paletteOf(img, part = whole(img)) {
  const n = 48;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, part.x, part.y, part.w, part.h, 0, 0, n, n);
  const data = ctx.getImageData(0, 0, n, n).data;

  // Bucket pixels into a 16x16x16 colour cube, averaging within each bucket.
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let e = buckets.get(key);
    if (!e) buckets.set(key, (e = { r: 0, g: 0, b: 0, n: 0 }));
    e.r += r; e.g += g; e.b += b; e.n++;
  }
  const colours = [...buckets.values()].map((e) => {
    const rgb = [e.r / e.n, e.g / e.n, e.b / e.n];
    const [h, s, l] = rgbToHsl(...rgb);
    return { rgb, h, s, l, n: e.n };
  });
  if (!colours.length) return DEFAULT_PALETTE;

  // Favour common, colourful, mid-lightness colours; keep picks distinct.
  const score = (c) => c.n * (0.15 + c.s) * (c.l > 0.08 && c.l < 0.92 ? 1 : 0.05);
  colours.sort((a, b) => score(b) - score(a));
  const picked = [];
  for (const c of colours) {
    if (picked.every((p) => dist(p.rgb, c.rgb) > 70)) picked.push(c);
    if (picked.length === 3) break;
  }
  // Too few distinct colours (e.g. a near-monochrome cover): vary the main one.
  while (picked.length < 3) {
    const base = picked[0];
    picked.push({ ...base, l: base.l + (picked.length === 1 ? 0.18 : -0.12), h: (base.h + 0.04 * picked.length) % 1 });
  }

  const [a, b, c] = picked.map(blobColour);
  const dom = picked[0];
  const bg = hslToHex(dom.h, Math.min(dom.s, 0.5), 0.11);
  const { accent, onAccent } = accentFrom(colours, bg);
  return { bg, c1: a, c2: b, c3: c, accent, onAccent, dim: dimFor([a, b, c]) };
}

// Readability: how much to darken the album light so white text on it keeps
// at least 4.5:1 contrast (design spec, section 3). The two main wash colours
// count (the third is a faint highlight), as they look once the backdrop's
// shade has darkened them. Dark and mid covers get 0; a bright or pale cover
// gets up to 0.45 of black laid over its glow.
function dimFor([c1, c2]) {
  const L = Math.max(luminance(c1), luminance(c2)) * 0.6;
  const target = 1.05 / 4.5 - 0.05; // the brightest a background can be under white text
  return L <= target ? 0 : Math.min(0.45, Math.round((1 - target / L) * 100) / 100);
}

// The play button's colour: the most vivid colour that's actually present,
// brightened so it reads against the glass. Grey covers get plain white.
function accentFrom(colours, bg) {
  const total = colours.reduce((n, c) => n + c.n, 0);
  // Saturation counts most, then closeness to mid-lightness, then area
  // (square-rooted so big pale areas don't drown out a strong highlight).
  const score = (c) => c.s ** 2 * (1 - Math.abs(c.l - 0.5) * 1.4) * Math.sqrt(c.n);
  const vivid = colours
    .filter((c) => c.n / total > 0.004 && c.l > 0.15 && c.l < 0.85)
    .sort((x, y) => score(y) - score(x))[0];
  if (!vivid || vivid.s < 0.18) return { accent: '#ffffff', onAccent: bg };
  const accent = hslToHex(vivid.h, Math.min(Math.max(vivid.s, 0.55), 0.9), Math.min(Math.max(vivid.l, 0.58), 0.7));
  // Dark icon on light accents, white on dark ones (whichever contrasts more).
  const onAccent = contrast(accent, '#ffffff') >= contrast(accent, bg) ? '#ffffff' : bg;
  return { accent, onAccent };
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

// Keep blob colours in a band where white text on top stays readable.
function blobColour(c) {
  const s = c.s < 0.08 ? c.s : Math.min(Math.max(c.s, 0.35), 0.9);
  const l = Math.min(Math.max(c.l, 0.32), 0.62);
  return hslToHex(c.h, s, l);
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex(h, s, l) {
  l = Math.min(Math.max(l, 0), 1);
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}
