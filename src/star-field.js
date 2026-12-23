// The faint stars behind the Music page and down the sidebar. Each place is one canvas: a steady
// field and one or two sparser ones that twinkle out of step, all drifting slowly down. They were
// five window-sized layers for the graphics card to blend; now it is one picture, drawn about 24
// times a second on the backdrop's own clock (sky-clock.js) from small stamps made once.
// Every star has a speed of its own: the small faint ones hang back, the bright ones pass them.
// Shared with the phone page.
import { setMoving } from './sky-clock.js';

const app = document.getElementById('app');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const TAU = Math.PI * 2;
const DRAW_MS = 1000 / 24; // often enough that the fastest star slides rather than steps

// ---------- Stamps ----------
// A star is a crisp core with a faint halo; the brightest get two thin crossed glints. A little
// colour: most are white, some a cool blue-white, a few warm.
const TINTS = ['255,255,255', '223,232,255', '255,240,220'];
const SIZE = 28; // css pixels across: room for the largest star's glints
const stamps = new Map(); // look and screen scale → picture

function stamp(r, tint, halo, glints, dpr) {
  const key = [r, tint, halo, glints, dpr].join();
  let s = stamps.get(key);
  if (s) return s;
  const c = new OffscreenCanvas(Math.ceil(SIZE * dpr), Math.ceil(SIZE * dpr));
  const x = c.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, c.width / 2, c.height / 2);
  const glow = (size, stops) => {
    const g = x.createRadialGradient(0, 0, 0, 0, 0, size);
    for (const [at, a] of stops) g.addColorStop(at, `rgba(${TINTS[tint]},${a})`);
    return g;
  };
  if (r > 0.75) {
    x.fillStyle = glow(r * 3.4, [[0, 0.7 * halo], [0.35, 0.18 * halo], [1, 0]]);
    x.fillRect(-SIZE / 2, -SIZE / 2, SIZE, SIZE);
  }
  if (glints) {
    const l = r * 4.5;
    x.fillStyle = glow(l, [[0, 0.55], [1, 0]]);
    x.fillRect(-l, -0.3, l * 2, 0.6);
    x.fillRect(-0.3, -l, 0.6, l * 2);
  }
  x.fillStyle = `rgb(${TINTS[tint]})`;
  x.beginPath();
  x.arc(0, 0, r, 0, TAU);
  x.fill();
  s = c.transferToImageBitmap();
  stamps.set(key, s);
  return s;
}

/** Random stars for a `w` × `h` place: mostly tiny and faint, a few bright. `per` is square pixels a star. */
function scatter(w, h, { per, max, lo, halo = 0.45 }) {
  return Array.from({ length: Math.max(3, Math.round((w * h) / per)) }, () => {
    const t = Math.pow(Math.random(), 2.4); // 0 faint .. 1 bright, most near 0
    const k = Math.random();
    return {
      x: Math.random() * w, y: Math.random() * h,
      r: Math.round((0.45 + t * (max - 0.45)) * 10) / 10, // tenths, so few stamps are needed
      tint: k < 0.72 ? 0 : k < 0.92 ? 1 : 2, halo, glints: t > 0.72,
      pace: 0.55 + t * 0.6 + Math.random() * 0.55, // of its layer's speed: about 1 on average
      a: Math.min(1, lo + (1 - lo) * (0.35 + 0.65 * t) * (0.8 + Math.random() * 0.2)),
    };
  });
}

// ---------- Fields ----------
// `speed` is css pixels a second, more or less for each star (scatter); `twinkle` [low, seconds from low to full, where it starts (0 to 1)].
// `fade`: how much of a star is left at each height, so the field thins out towards the bottom.
const PLACES = {
  music: {
    fade: [[0, 0.85], [0.55, 0.51], [0.85, 0]],
    layers: [
      { per: 3600, max: 1.3, lo: 0.4, speed: 6 },
      { per: 6400, max: 1.7, lo: 0.5, speed: 7, twinkle: [0.3, 4, 0] },
      { per: 12_000, max: 2, lo: 0.6, halo: 0.6, speed: 6.5, twinkle: [0.3, 3.2, 0.5] },
    ],
  },
  rail: {
    fade: [[0.3, 1], [0.75, 0.5], [0.96, 0]],
    layers: [
      { per: 2200, max: 1.4, lo: 0.55, speed: 7.5, bright: 0.9 },
      { per: 4000, max: 2, lo: 0.7, halo: 0.6, speed: 9.3, twinkle: [0.35, 3.5, 0] },
    ],
  },
};
// The strength at `y` (0 top .. 1 bottom), straight between the points given.
function fadeAt(points, y) {
  if (y <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [y1, a1] = points[i], [y0, a0] = points[i - 1];
    if (y <= y1) return a0 + (a1 - a0) * ((y - y0) / (y1 - y0));
  }
  return 0;
}

// Sizes go up in steps, so dragging the window's edge scatters new stars a few times, not constantly.
const roomy = (x) => Math.max(256, Math.ceil(x / 256) * 256);
let rate = { drift: 1, twinkle: 1 };

class Field {
  constructor(host, place) {
    this.host = host;
    this.place = place;
    this.canvas = document.createElement('canvas');
    host.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.time = 0;
    this.move = (dt) => {
      const slow = calm.matches ? 0.5 : 1; // animation effects off: half the drift, no twinkle
      for (const l of this.layers) {
        const by = l.speed * rate.drift * slow * dt;
        for (const s of l.stars) s.y = (s.y + by * s.pace) % this.tall;
      }
      this.time += dt * rate.twinkle;
      this.draw();
    };
  }

  /** Fits the canvas to `w` × `h` css pixels. Stars are scattered again only when they no longer cover it. */
  fit(w, h) {
    const dpr = devicePixelRatio || 1;
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    Object.assign(this, { w, h, dpr });
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const wide = this.place === PLACES.rail ? w : roomy(w), tall = roomy(h) + SIZE;
    if (wide !== this.wide || tall !== this.tall) {
      Object.assign(this, { wide, tall });
      this.layers = this.place.layers.map((l) => ({ ...l, stars: scatter(wide, tall, l) }));
    }
    this.draw();
  }

  draw() {
    const { ctx, w, h, dpr, place } = this;
    if (!w || !h) return;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const l of this.layers) {
      let bright = l.bright ?? 1;
      if (l.twinkle) {
        const [low, secs, at] = l.twinkle;
        bright = calm.matches ? 0.7 : low + (1 - low) * (0.5 - 0.5 * Math.cos(Math.PI * (this.time / secs + at)));
      }
      for (const s of l.stars) {
        const y = s.y - SIZE / 2; // leaves below the edge before it comes back above it
        if (y > h || s.x > w) continue;
        const a = s.a * bright * fadeAt(place.fade, y / h);
        if (a < 0.02) continue;
        ctx.globalAlpha = a;
        ctx.drawImage(stamp(s.r, s.tint, s.halo, s.glints, dpr), (s.x - SIZE / 2) * dpr, (y - SIZE / 2) * dpr);
      }
    }
  }
}

// ---------- On the page ----------
const fields = new Map(); // host element → Field

/** Starts a field of stars in `host`; `place` is 'music' or 'rail'. */
export function addStars(host, place) {
  fields.set(host, new Field(host, PLACES[place]));
  if (place === 'music') musicHost = host;
}
let musicHost = null;

/** How fast the stars drift and twinkle, 1 as usual (sky-mood.js: Song mood, and a paused song). */
export function setStarRate(drift, twinkle) { rate = { drift, twinkle }; }

// Out of sight, or standing still: nothing is drawn, and the last picture stays.
const HELD = ['is-hidden', 'unseen', 'gaming', 'idle-on', 'stars-held', 'fx-off'];
const has = (c) => app.classList.contains(c);
function shows(host) {
  if (host.hidden || has('dull') || document.documentElement.classList.contains('st')) return false; // only Aster Core has stars
  if (host === musicHost) return has('page-music') && !has('rs-night');
  return !(has('page-music') && has('lay-room') && has('room-still') && !has('room-keep-rail')); // hidden with the sidebar
}

/** Fits the stars to the window and starts or stops them. Cheap when nothing changed. */
export function starsUpdate() {
  const held = document.hidden || HELD.some(has);
  if (stamps.size > 200) stamps.clear(); // many screen scales seen
  for (const [host, f] of fields) {
    const on = shows(host);
    if (on && !document.hidden) f.fit(host.clientWidth, host.clientHeight);
    setMoving(f.move, on && !held, DRAW_MS);
  }
}
new MutationObserver(starsUpdate).observe(app, { attributes: true, attributeFilter: ['class'] });
calm.addEventListener('change', () => { for (const f of fields.values()) if (f.w) f.draw(); });

/** A still picture of the stars as a CSS image (the live preview in Settings). */
export function starsPicture(w, h) {
  const f = new Field(document.createElement('div'), PLACES.music);
  f.fit(w, h);
  return `url("${f.canvas.toDataURL('image/png')}")`;
}
