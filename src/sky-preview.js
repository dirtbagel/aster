// Live preview (1.8): a small window at the top of Settings › Background showing the player and
// the background as they look with your choices: the sky (with a slider to try any time of day),
// the stars, the moon, the album glow, Song mood's tint, the visualizer style, the clock face and
// the theme. The slider changes only the preview, never the real window.
//
// It stays light: the background is a few CSS layers set when something changes, and only the
// little visualizer moves, about 12 times a second, while the preview can be seen, Settings is
// open and nothing calls for quiet (a game, Dull mode, reduced motion: then it holds one frame).
// Leaving Settings stops it. Hidden until you ask for it (the choice is remembered).
import SunCalc from 'suncalc';
import { extra } from './extras.js';
import { calm, el } from './dom.js';
import { vizGradient, vizIntensity, vizStyle, VIZ_LEVELS } from './state.js';
import { FX_STYLES, vizFx } from './viz-fx.js';
import { backdropSky } from './sky-real.js';
import { skyLook } from './sky-day.js';
import { skyPlace } from './sky-night.js';
import { moonSvg } from './moon-svg.js';
import { moodNow } from './song-mood.js';
import { starsPicture } from './star-field.js';
import { createClock } from './clock-faces.js';
import { sunToday } from './idle.js';

const app = el.app;
const KEY = 'appPreview';
const clockText = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Builds the preview rows: the show/hide row, and (when shown) the preview and its slider. */
export function livePreviewRows({ sw }) {
  const box = document.createElement('div');
  box.className = 'lpv-wrap';
  const toggle = sw('Live preview', () => localStorage.getItem(KEY) === '1', (on) => {
    localStorage.setItem(KEY, on ? '1' : '0');
    if (on) mount(box); else unmount(box);
  });
  toggle.dataset.desc = 'A small live picture of the player and background with your choices. The time slider only changes the preview.';
  if (localStorage.getItem(KEY) === '1') requestAnimationFrame(() => mount(box));
  return [toggle, box];
}

let live = null; // the preview on screen: { box, canvas, ... }

function mount(box) {
  unmount(box);
  box.innerHTML = `
    <div class="lpv" aria-label="Preview of the player and background" role="img">
      <div class="lpv-bg"></div><div class="lpv-wash"></div><div class="lpv-stars"></div><div class="lpv-moon"></div>
      <div class="lpv-aura"></div><canvas class="lpv-viz"></canvas><div class="lpv-cover"></div>
      <div class="lpv-clock"></div><span class="lpv-mood" hidden></span>
    </div>
    <div class="lpv-time">
      <label class="lpv-tl" for="lpv-range">Time of day</label><span class="lpv-tv"></span>
      <input id="lpv-range" class="lpv-range" type="range" min="0" max="1439" step="5">
      <button type="button" class="set-btn lpv-now">Now</button>
    </div>`;
  const q = (s) => box.querySelector(s);
  const range = q('.lpv-range');
  const now = new Date();
  live = { box, view: q('.lpv'), canvas: q('.lpv-viz'), range, label: q('.lpv-tv'), offset: null, seen: false, timer: 0, starsKey: '' };
  q('.lpv-stars').style.setProperty('--lpv-stars', starsPicture(660, 190));
  range.value = String(now.getHours() * 60 + now.getMinutes());
  range.oninput = () => { live.offset = Number(range.value); paintSky(); };
  q('.lpv-now').onclick = () => { live.offset = null; const n = new Date(); range.value = String(n.getHours() * 60 + n.getMinutes()); paintSky(); };
  live.clock = createClock(q('.lpv-clock'), { size: 'tile', sun: sunToday, still: () => true, now: shownTime });
  live.io = new IntersectionObserver((e) => { live && (live.seen = e.some((x) => x.isIntersecting)); tick(); });
  live.io.observe(live.view);
  live.mo = new MutationObserver(() => { paintSky(); tick(); });
  live.mo.observe(app, { attributes: true, attributeFilter: ['class'] });
  paintSky();
  tick();
}
function unmount(box) {
  if (!live) { box.replaceChildren(); return; }
  clearTimeout(live.timer);
  live.io.disconnect();
  live.mo.disconnect();
  live = null;
  box.replaceChildren();
}

// The time the preview shows: the slider's, on today's date, or now.
function shownTime() {
  const d = new Date();
  if (live?.offset != null) d.setHours(Math.floor(live.offset / 60), live.offset % 60, 0, 0);
  return d;
}

function paintSky() {
  if (!live) return;
  const v = live.view;
  const dull = app.classList.contains('dull');
  const t = shownTime();
  const p = skyPlace();
  const living = extra('livingBg') && !dull;
  let part = '';
  let night = t.getHours() >= 19 || t.getHours() < 6;
  if (p) {
    const look = skyLook(t, p.lat, p.lon);
    night = look.alt < -7;
    part = look.part;
    v.style.setProperty('--w1', look.c1); v.style.setProperty('--w2', look.c2); v.style.setProperty('--w3', look.c3);
    v.style.setProperty('--wsx', look.sx); v.style.setProperty('--wsy', look.sy); v.style.setProperty('--wg', extra('skyDay') ? look.glow : 'transparent');
    v.dataset.phase = look.phase;
  }
  v.classList.toggle('lpv-real', living && extra('skyDay') && Boolean(p));
  v.classList.toggle('lpv-living', living);
  v.classList.toggle('lpv-dull', dull);
  v.classList.toggle('lpv-light', app.classList.contains('theme-light'));
  live.clock.render();
  live.label.textContent = `${clockText(t)}${part ? ` · ${part}` : ''}`;
  // Stars: the real ones when Real constellations is on and it's night, else the usual faint field.
  const stars = v.querySelector('.lpv-stars');
  const real = !dull && p && extra('realStars') && night;
  stars.hidden = dull;
  stars.classList.toggle('real', Boolean(real));
  if (real) {
    const w = Math.round(v.clientWidth) || 360, h = Math.round(v.clientHeight) || 190;
    const key = `${w}x${h}|${Math.floor(t / 240_000)}`;
    if (key !== live.starsKey) {
      live.starsKey = key;
      const sky = backdropSky(t, p.lat, p.lon, w, h);
      stars.style.backgroundImage = `${sky.twinkle}, ${sky.steady}`;
    }
  } else stars.style.backgroundImage = '';
  // The moon, when it's on and up at that time
  const moon = v.querySelector('.lpv-moon');
  const m = p && !dull && extra('realMoon') && night ? SunCalc.getMoonPosition(t, p.lat, p.lon) : null;
  moon.hidden = !(m && m.altitude > 0);
  if (!moon.hidden) {
    const ill = SunCalc.getMoonIllumination(t);
    moon.style.left = m.azimuth < 0 ? '14%' : '66%'; // east on the left; the clock has the top right
    moon.innerHTML = `<svg viewBox="-10 -10 20 20" width="20" height="20">${moonSvg(0, 0, 9, ill.phase, ill.fraction)}</svg>`;
  }
  // Song mood: its warm or cool tint on the glow, and a word for it
  const mood = moodNow();
  const chip = v.querySelector('.lpv-mood');
  chip.hidden = !(extra('songMood') && mood.on) || dull;
  if (!chip.hidden) chip.textContent = `Song mood: ${mood.live < 0.4 ? 'calm' : mood.live > 0.6 ? 'lively' : 'steady'}${mood.bright < 0.4 ? ', dark' : mood.bright > 0.6 ? ', bright' : ''}`;
  // The cover: the one playing, or the album colours
  const art = el.artImg?.getAttribute('src');
  v.querySelector('.lpv-cover').style.backgroundImage = art ? `url("${art}")` : '';
  drawViz(performance.now());
}

// ---------- The little visualizer ----------
const levels = new Float32Array(40);
let lastT = 0;
// Made-up music for the preview: a kick about twice a second and a gently moving middle.
function fakeLevels(now) {
  const beat = Math.pow(Math.max(0, 1 - ((now % 520) / 520) * 3), 2);
  for (let i = 0; i < levels.length; i++) {
    const body = 0.32 + 0.18 * Math.sin(now / 900 + i * 0.45) + 0.1 * Math.sin(now / 370 + i);
    levels[i] = Math.min(1, Math.max(0, (i < 4 ? beat * 0.9 + 0.1 : body * (1 - i / 60))));
  }
}
function colours() {
  const cs = getComputedStyle(app);
  return ['--accent', '--c1', '--c3', '--c2'].map((k) => cs.getPropertyValue(k).trim()).filter(Boolean);
}
function drawViz(now) {
  if (!live) return;
  const c = live.canvas;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
  if (!W || !H) return;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const dull = app.classList.contains('dull');
  const cols = dull ? ['#e8e8ee'] : vizGradient ? colours() : [colours()[0] || '#fff'];
  fakeLevels(now);
  const dt = Math.min(200, lastT ? now - lastT : 80);
  lastT = now;
  const aw = 58 * dpr, ah = 58 * dpr, x0 = (W - aw) / 2, y0 = (H - ah) / 2 - 6 * dpr;
  const vf = VIZ_LEVELS[vizIntensity] ?? 1;
  let paint = cols[0] || '#fff';
  if (!dull && vizGradient && cols.length > 1) {
    const g = ctx.createConicGradient(now / 2200, x0 + aw / 2, y0 + ah / 2);
    cols.forEach((col, i) => g.addColorStop(i / cols.length, col));
    g.addColorStop(1, cols[0]);
    paint = g;
  }
  ctx.fillStyle = paint;
  ctx.strokeStyle = paint;
  const out = 5 * dpr;
  if (FX_STYLES.includes(vizStyle)) {
    vizFx(vizStyle, { x0, y0, aw, ah, W, H, dpr, vf: vf * 0.8, out, now, dt, shown: levels, raw: levels, dull, quiet: false, cols }).draw(ctx, 0, 0, W, H);
  } else {
    // Bars or Wave, drawn simply: the real ones need the full player around them.
    const n = 10, maxL = 12 * dpr * vf;
    const edge = (len, at) => { for (let k = 0; k < n; k++) at((k + 0.5) / n * len, levels[2 + k * 3] * maxL); };
    ctx.globalAlpha = 0.85;
    if (vizStyle === 'wave') {
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      edge(aw, (p, l) => ctx.lineTo(x0 + p, y0 - out - l));
      edge(ah, (p, l) => ctx.lineTo(x0 + aw + out + l, y0 + p));
      edge(aw, (p, l) => ctx.lineTo(x0 + aw - p, y0 + ah + out + l));
      edge(ah, (p, l) => ctx.lineTo(x0 - out - l, y0 + ah - p));
      ctx.closePath();
      ctx.stroke();
    } else {
      const bw = 2.5 * dpr;
      edge(aw, (p, l) => { ctx.fillRect(x0 + p - bw / 2, y0 - out - l, bw, l + 1); ctx.fillRect(x0 + p - bw / 2, y0 + ah + out, bw, l + 1); });
      edge(ah, (p, l) => { ctx.fillRect(x0 - out - l, y0 + p - bw / 2, l + 1, bw); ctx.fillRect(x0 + aw + out, y0 + p - bw / 2, l + 1, bw); });
    }
  }
  ctx.globalAlpha = 1;
}

function tick() {
  if (!live) return;
  clearTimeout(live.timer);
  live.timer = 0;
  // Stop for good once Settings has closed; hold still while out of sight or asked to be quiet.
  if (!live.box.isConnected || !app.classList.contains('page-settings')) { unmount(live.box); return; }
  const quiet = calm.matches || app.classList.contains('gaming') || document.hidden;
  if (!live.seen || quiet) return;
  drawViz(performance.now());
  live.timer = setTimeout(tick, 1000 / 12);
}
document.addEventListener('visibilitychange', tick);
// A choice changed somewhere in Settings (a style, the intensity, a switch): show it.
window.addEventListener('aster:extras', () => paintSky());
document.addEventListener('click', (e) => { if (live && e.target.closest?.('.pg-settings, .set-pane, .settings')) requestAnimationFrame(paintSky); });
