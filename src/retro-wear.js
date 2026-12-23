// How worn Retromorphism's machine is (Settings › Look › Style and theme): Clean, as it left the
// factory; Loved, a few hairlines and keys gone smooth; Used, scratched and scuffed; Vintage,
// yellowed, stained and dusty as well.
//
// The marks are drawn here once, into two small tiles (one for the plastic, one for the glass),
// and handed to the stylesheet as pictures; the edges, keys and screws are in
// styles/retro/wear.css. They lie under the words, never over them, and nothing moves. The same
// numbers are drawn every time, so a scratch stays where it is.

/** [key, name] of each, newest first. */
export const WEARS = [['clean', 'Clean'], ['loved', 'Loved'], ['used', 'Used'], ['vintage', 'Vintage']];
export const wear = () => { const v = localStorage.getItem('retroWear'); return WEARS.some(([k]) => k === v) ? v : 'clean'; };

const SIZE = 560; // the plastic's tile, wide enough that its repeat isn't seen in a window
//               hairlines, deep scratches, scuffs, stains, specks of dust, yellowing
const AMOUNT = {
  loved: { hair: 38, deep: 3, scuff: 8, stain: 0, dust: 0, yellow: 0 },
  used: { hair: 46, deep: 8, scuff: 11, stain: 4, dust: 60, yellow: 0 },
  vintage: { hair: 64, deep: 15, scuff: 18, stain: 10, dust: 260, yellow: 0.085 },
};

// A small random-number maker with a fixed start.
function dice(seed) {
  let s = seed;
  return (a = 1, b = 0) => { s = (s * 1664525 + 1013904223) >>> 0; return b + (s / 2 ** 32) * (a - b); };
}
const sheet = (size) => { const c = document.createElement('canvas'); c.width = c.height = size; return c; };
const picture = (c) => new Promise((done) => c.toBlob((b) => done(`url("${URL.createObjectURL(b)}")`)));

// Draws something at every edge it crosses, so the tile's sides meet.
function wrapped(g, x, y, reach, draw) {
  for (const dx of [-SIZE, 0, SIZE]) for (const dy of [-SIZE, 0, SIZE]) {
    if (x + dx < -reach || x + dx > SIZE + reach || y + dy < -reach || y + dy > SIZE + reach) continue;
    g.save(); g.translate(x + dx, y + dy); draw(); g.restore();
  }
}
// A scratch is a groove: a mark, and beside it the lip facing the lamp or the one facing away.
// The lamp stands above and to the left (styles/retro/light.css), so on pale plastic, where the
// second line is light, it lies below or to the right; on dark plastic it is shade, and lies opposite.
function scratch(g, r, long, wide, mark, shine, light) {
  const a = r(Math.PI), bend = r(long * 0.12, -long * 0.12), x = r(SIZE), y = r(SIZE);
  const side = (2 * Math.cos(a) > Math.sin(a)) === light ? wide : -wide;
  wrapped(g, x, y, long, () => {
    g.rotate(a);
    for (const [colour, at] of [[shine, side], [mark, 0]]) {
      const fade = g.createLinearGradient(-long / 2, 0, long / 2, 0);
      fade.addColorStop(0, 'transparent'); fade.addColorStop(0.3, colour); fade.addColorStop(0.75, colour); fade.addColorStop(1, 'transparent');
      g.strokeStyle = fade; g.lineWidth = wide;
      g.beginPath(); g.moveTo(-long / 2, at); g.quadraticCurveTo(0, bend + at, long / 2, at); g.stroke();
    }
  });
}
function plastic(kind, light) {
  const c = sheet(SIZE), g = c.getContext('2d'), r = dice(4177), n = AMOUNT[kind];
  const mark = (a) => (light ? `rgba(92, 70, 40, ${a})` : `rgba(226, 222, 212, ${a * 0.62})`);
  const shine = (a) => (light ? `rgba(255, 253, 244, ${a})` : `rgba(0, 0, 0, ${a * 0.8})`);
  if (n.yellow) {
    g.fillStyle = light ? `rgba(186, 128, 30, ${n.yellow})` : `rgba(168, 128, 62, ${n.yellow * 0.6})`;
    g.fillRect(0, 0, SIZE, SIZE);
  }
  for (let i = 0; i < n.stain; i++) {
    const s = r(120, 46), a = r(0.1, 0.05);
    wrapped(g, r(SIZE), r(SIZE), s, () => {
      const p = g.createRadialGradient(0, 0, 0, 0, 0, s);
      const tone = (k) => (light ? `rgba(122, 84, 28, ${a * k})` : `rgba(0, 0, 0, ${a * 1.9 * k})`);
      p.addColorStop(0, tone(1)); p.addColorStop(0.55, tone(0.7)); p.addColorStop(1, tone(0));
      g.fillStyle = p; g.scale(1, 0.62); g.fillRect(-s, -s, 2 * s, 2 * s);
    });
  }
  for (let i = 0; i < n.scuff; i++) { // short strokes side by side, as from a bag or a shelf
    const x = r(SIZE), y = r(SIZE), a = r(0.6, -0.6), lines = Math.round(r(13, 6));
    const set = Array.from({ length: lines }, () => [r(16, -16), r(7, -7), r(20, 6), r(0.24, 0.07)]);
    wrapped(g, x, y, 44, () => { g.rotate(a); for (const [sx, sy, l, al] of set) { g.fillStyle = mark(al); g.fillRect(sx, sy, l, 0.8); } });
  }
  for (let i = 0; i < n.hair; i++) scratch(g, r, r(130, 24), 0.6, mark(r(0.32, 0.13)), shine(0.22), light);
  for (let i = 0; i < n.deep; i++) scratch(g, r, r(110, 34), 1.15, mark(r(0.5, 0.32)), shine(0.55), light);
  for (let i = 0; i < n.dust; i++) { g.fillStyle = light ? mark(r(0.32, 0.1)) : mark(r(0.42, 0.1)); const s = r(1.5, 0.6); g.fillRect(r(SIZE), r(SIZE), s, s); }
  return c;
}
// On the glass only the fine ones show, and they are pale.
function glass(kind, light) {
  const c = sheet(SIZE), g = c.getContext('2d'), r = dice(911);
  const n = { loved: 6, used: 14, vintage: 24 }[kind], a = light ? 0.34 : 0.15;
  for (let i = 0; i < n; i++) scratch(g, r, r(110, 20), 0.7, `rgba(255, 255, 255, ${r(a, a / 3)})`, 'transparent');
  return c;
}
// The plastic's own fine grain, there however clean it is.
function grain() {
  const c = sheet(128), g = c.getContext('2d'), d = g.createImageData(128, 128), r = dice(77);
  for (let i = 0; i < d.data.length; i += 4) { const v = r() < 0.5 ? 0 : 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = r(11); }
  g.putImageData(d, 0, 0);
  return c;
}

const VARS = ['--grain', '--wear', '--wear-glass'];
let worn = '', turn = 0, urls = [];
/** Puts the marks on, or with `on` false takes them off. Called whenever the style is applied. */
export async function applyWear(root, on, light) {
  const kind = wear();
  for (const [k] of WEARS) root.classList.toggle(`wear-${k}`, on && k === kind);
  const want = on ? `${kind} ${kind === 'clean' ? '' : light}` : '';
  if (want === worn) return;
  worn = want;
  const mine = ++turn;
  const made = !on ? [] : await Promise.all([grain(), ...(kind === 'clean' ? [] : [plastic(kind, light), glass(kind, light)])].map(picture));
  const drop = (list) => { for (const u of list) URL.revokeObjectURL(u.slice(5, -2)); };
  if (mine !== turn) { drop(made); return; } // changed again meanwhile
  VARS.forEach((v, i) => { if (made[i]) root.style.setProperty(v, made[i]); else root.style.removeProperty(v); });
  drop(urls);
  urls = made;
}
