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
    const r = (min + Math.pow(Math.random(), 1.6) * (max - min)).toFixed(2); // most small and far, a few near
    // Wholly inside the tile, so none is cut in half where two tiles meet.
    const at = (size) => (Number(r) + Math.random() * Math.max(0, size - 2 * r)).toFixed(1);
    c += `<circle cx="${at(w)}" cy="${at(h)}" r="${r}" fill="${soft ? 'url(#f)' : '#fff'}" fill-opacity="${(lo + Math.random() * (1 - lo)).toFixed(2)}"/>`;
  }
  const defs = soft ? "<defs><radialGradient id='f'><stop offset='0' stop-color='#fff'/><stop offset='.4' stop-color='#fff' stop-opacity='.85'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient></defs>" : '';
  return svg(w, h, c, defs);
}

// Stars: mostly tiny pin-points with a few brighter ones, as in a real night sky. Each star is a
// crisp core with a faint halo around it; the brightest few get two thin crossed glints. A little
// colour: most are white, some a cool blue-white, a few warm. `per` is square pixels per star,
// `max` the largest core's radius, `lo` the faintest a star gets.
const TINTS = ['#ffffff', '#dfe8ff', '#fff0dc'];
function stars(w, h, per, max, { lo = 0.45, halo = 0.45 } = {}) {
  const n = Math.max(3, Math.round((w * h) / per));
  let c = '';
  for (let i = 0; i < n; i++) {
    const t = Math.pow(Math.random(), 2.4); // 0 faint .. 1 bright, most near 0
    const r = 0.45 + t * (max - 0.45);
    const k = Math.random();
    const tint = k < 0.72 ? 0 : k < 0.92 ? 1 : 2;
    const op = Math.min(1, lo + (1 - lo) * (0.35 + 0.65 * t) * (0.8 + Math.random() * 0.2));
    // Half-pixel positions keep the small cores sharp rather than smeared over four pixels.
    const x = (Math.round(Math.random() * w * 2) / 2).toFixed(1), y = (Math.round(Math.random() * h * 2) / 2).toFixed(1);
    if (r > 0.75) c += `<circle cx="${x}" cy="${y}" r="${(r * 3.4).toFixed(2)}" fill="url(#h${tint})" fill-opacity="${(op * halo).toFixed(2)}"/>`;
    if (t > 0.72) {
      const l = (r * 4.5).toFixed(1);
      c += `<path d="M${x} ${y}m-${l} 0h${l * 2}M${x} ${y}m0 -${l}v${l * 2}" stroke="url(#g${tint})" stroke-width=".6" stroke-opacity="${(op * 0.55).toFixed(2)}" fill="none"/>`;
    }
    c += `<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="${TINTS[tint]}" fill-opacity="${op.toFixed(2)}"/>`;
  }
  // The halo fades from the star's colour to nothing; the glints fade toward their tips
  // (a radial gradient in the stroke's own box does that for both arms).
  const defs = `<defs>${TINTS.map((col, i) => `<radialGradient id='h${i}'><stop offset='0' stop-color='${col}' stop-opacity='.7'/><stop offset='.35' stop-color='${col}' stop-opacity='.18'/><stop offset='1' stop-color='${col}' stop-opacity='0'/></radialGradient><radialGradient id='g${i}'><stop offset='0' stop-color='${col}'/><stop offset='1' stop-color='${col}' stop-opacity='0'/></radialGradient>`).join('')}</defs>`;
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
  setTile('stars-a', stars(w, h, 3600, 1.3, { lo: 0.4 }), w, h, 6);
  setTile('stars-b', stars(w, h, 6400, 1.7, { lo: 0.5 }), w, h, 7);
  setTile('stars-c', stars(w, h, 12_000, 2, { lo: 0.6, halo: 0.6 }), w, h, 6.5);
  // Snow behind the pages
  setTile('snow-sky', flakes(w, h, 3200, 3.2, { min: 1, lo: 0.4, soft: true }), w, h, 16);
  // The sidebar: stars, snow and rain cut to its width (a narrow icon rail or the wide menu)
  setTile('stars-rail-a', stars(rw, h, 2200, 1.4, { lo: 0.55 }), rw, h, 7.5);
  setTile('stars-rail-b', stars(rw, h, 4000, 2, { lo: 0.7, halo: 0.6 }), rw, h, 9.3);
  setTile('snow-rail', flakes(rw, h, 1800, 3.8, { min: 1.4, lo: 0.55, soft: true }), rw, h, 30);
  setTile('rain-rail', rain(rw, h, 2100, 0.25, 0.75), rw, h, 333);
  app.style.setProperty('--rain-rail-up', rain(rw, h, 2100, 0.25, 0.75, 0)); // upright, for the wind to tip
}
