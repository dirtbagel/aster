// The snow and rain behind the pages and down the sidebar: random dots drawn once
// into an SVG picture (a "tile") that a CSS layer slides down, one tile per loop.
// Each tile is made as wide as the place it covers and at least as tall as the window,
// so it never repeats side by side and you never see the same flakes twice at once
// (small fixed tiles repeated in a grid, which showed in full screen and the wide menu).
// Tiles are remade only when the window or the sidebar changes size enough to need it.

const app = document.getElementById('app');
const svg = (w, h, body, defs = '') =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'>${defs}${body}</svg>`)}")`;

// `per` is how many square pixels each dot gets (density, the same at any size),
// `min`/`max` the radius and `soft` a feathered edge (snow, rather than dots that read as dust).
function flakes(w, h, per, max, { min = 0.6, lo = 0.35, soft = false } = {}) {
  const n = Math.max(3, Math.round((w * h) / per));
  let c = '';
  for (let i = 0; i < n; i++) {
    const r = (min + Math.pow(Math.random(), 1.6) * (max - min)).toFixed(2); // most small and far, a few near
    // Wholly inside the tile, so none is cut in half where two tiles meet.
    const at = (size) => (Number(r) + Math.random() * Math.max(0, size - 2 * r)).toFixed(1);
    c += `<circle cx="${at(w)}" cy="${at(h)}" r="${r}" fill="${soft ? 'url(#f)' : '#fff'}" fill-opacity="${(lo + Math.random() * (1 - lo)).toFixed(2)}"/>`;
  }
  const defs = soft ? "<defs><radialGradient id='f'><stop offset='0' stop-color='#fff'/><stop offset='.4' stop-color='#fff' stop-opacity='.85'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>" : '';
  return svg(w, h, c, defs);
}

// Rain: fine streaks that fade in from the top to a brighter tip, a few near and longer, most far
// and faint (`slant` across per pixel down; 0 for upright streaks, which the wind then tips by
// turning the whole layer). One that crosses the tile's lower edge is drawn at the top too, so no
// streak is ever cut short where two tiles meet.
export function rain(w, h, per, lo, hi, slant = 0.22) {
  const n = Math.max(3, Math.round((w * h) / per));
  const turn = ((Math.atan(slant) * 180) / Math.PI).toFixed(1);
  let c = '';
  for (let i = 0; i < n; i++) {
    const near = Math.pow(Math.random(), 1.8); // 0 far .. 1 near
    const x = Math.random() * w, y = Math.random() * h, l = 9 + near * 15 + Math.random() * 4;
    const drop = (at) => `<rect width="${(0.7 + near * 0.5).toFixed(2)}" height="${l.toFixed(1)}" rx=".5" fill="url(#r)" fill-opacity="${(lo + near * (hi - lo)).toFixed(2)}" transform="translate(${x.toFixed(1)} ${at.toFixed(1)}) rotate(${turn})"/>`;
    c += drop(y) + (y + l > h ? drop(y - h) : '');
  }
  return svg(w, h, c, "<defs><linearGradient id='r' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#c8d8ff' stop-opacity='0'/><stop offset='.7' stop-color='#d3e0ff' stop-opacity='.75'/><stop offset='1' stop-color='#eaf1ff'/></linearGradient></defs>");
}

/** Each tile's height and speed (pixels a second), for falling.js. */
export const TILES = {};
/** Sets one tile: its picture, size, and a loop time that keeps the same speed (pixels a second) at any size. */
function setTile(name, url, w, h, speed) {
  TILES[name] = { tall: h, speed };
  const s = app.style;
  s.setProperty(`--${name}`, url);
  s.setProperty(`--${name}-w`, `${w}px`);
  s.setProperty(`--${name}-h`, `${h}px`);
  s.setProperty(`--${name}-t`, `${(h / speed).toFixed(1)}s`);
  // Half-pixel steps, so slow snow isn't redrawn at every screen refresh.
  s.setProperty(`--${name}-n`, String(h * 2));
}

// Sizes go up in steps of 256 px, so dragging the window's edge remakes the tiles a few times, not constantly.
const step = (x) => Math.max(256, Math.ceil(x / 256) * 256);
let made = '';

/** Makes the tiles to fit the window and the sidebar (`railW`, its width now). Cheap when nothing changed. */
export function skyTiles(railW) {
  const w = step(window.innerWidth), h = step(window.innerHeight), rw = Math.max(1, Math.round(railW) || 76);
  const key = `${w}x${h}:${rw}`;
  if (key === made) return;
  made = key;
  // Snow behind the pages
  setTile('snow-sky', flakes(w, h, 3200, 3.2, { min: 1, lo: 0.4, soft: true }), w, h, 16);
  // The sidebar: snow and rain cut to its width (a narrow icon rail or the wide menu)
  setTile('snow-rail', flakes(rw, h, 1800, 3.8, { min: 1.4, lo: 0.55, soft: true }), rw, h, 30);
  setTile('rain-rail', rain(rw, h, 2100, 0.25, 0.75), rw, h, 333);
  app.style.setProperty('--rain-rail-up', rain(rw, h, 2100, 0.25, 0.75, 0)); // upright, for the wind to tip
}
