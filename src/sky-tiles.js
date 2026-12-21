// The stars, snow and rain behind the pages and down the sidebar: random dots drawn once
// into an SVG picture (a "tile") that a CSS layer slides down, one tile per loop.
// Each tile is made as wide as the place it covers and at least as tall as the window,
// so it never repeats side by side and you never see the same stars twice at once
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
    const r = (min + Math.random() * (max - min)).toFixed(2);
    c += `<circle cx="${(Math.random() * w).toFixed(1)}" cy="${(Math.random() * h).toFixed(1)}" r="${r}" fill="${soft ? 'url(#f)' : '#fff'}" fill-opacity="${(lo + Math.random() * (1 - lo)).toFixed(2)}"/>`;
  }
  const defs = soft ? "<defs><radialGradient id='f'><stop offset='0' stop-color='#fff'/><stop offset='.55' stop-color='#fff' stop-opacity='.9'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>" : '';
  return svg(w, h, c, defs);
}

// Rain: short slanted streaks, also random within one tile
export function rain(w, h, per, lo, hi) {
  const n = Math.max(3, Math.round((w * h) / per));
  let c = '';
  for (let i = 0; i < n; i++) {
    const x = Math.random() * w, y = Math.random() * h, l = 10 + Math.random() * 16;
    c += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}l${(-l * 0.22).toFixed(1)} ${l.toFixed(1)}" stroke="#c8d8ff" stroke-linecap="round" stroke-opacity="${(lo + Math.random() * (hi - lo)).toFixed(2)}" stroke-width="1.2"/>`;
  }
  return svg(w, h, c);
}

/** Sets one tile: its picture, size, and a loop time that keeps the same speed (pixels a second) at any size. */
function setTile(name, url, w, h, speed) {
  const s = app.style;
  s.setProperty(`--${name}`, url);
  s.setProperty(`--${name}-w`, `${w}px`);
  s.setProperty(`--${name}-h`, `${h}px`);
  s.setProperty(`--${name}-t`, `${(h / speed).toFixed(1)}s`);
  // Half-pixel steps: the stars move a few pixels a second, so this redraws them
  // about a dozen times a second instead of at every screen refresh.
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
  // Faint stars behind the Music page: a steady field (a), and two sparser layers (b, c)
  // that twinkle out of step with each other. All three drift slowly down at slightly different speeds.
  setTile('stars-a', flakes(w, h, 4200, 1.4, { min: 0.7, lo: 0.5 }), w, h, 6);
  setTile('stars-b', flakes(w, h, 5800, 1.7, { min: 0.9, lo: 0.6 }), w, h, 7);
  setTile('stars-c', flakes(w, h, 10_300, 1.9, { min: 1, lo: 0.7, soft: true }), w, h, 6.5);
  // Snow behind the pages
  setTile('snow-sky', flakes(w, h, 3800, 2.6, { min: 0.9, lo: 0.45, soft: true }), w, h, 16);
  // The sidebar: stars, snow and rain cut to its width (a narrow icon rail or the wide menu)
  setTile('stars-rail-a', flakes(rw, h, 2400, 1.4, { min: 0.8, lo: 0.65 }), rw, h, 7.5);
  setTile('stars-rail-b', flakes(rw, h, 3700, 2.2, { min: 1.3, lo: 0.85, soft: true }), rw, h, 9.3);
  setTile('snow-rail', flakes(rw, h, 1900, 3.4, { min: 1.6, lo: 0.7, soft: true }), rw, h, 30);
  setTile('rain-rail', rain(rw, h, 2700, 0.3, 0.6), rw, h, 333);
}
