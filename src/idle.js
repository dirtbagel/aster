// The idle screen, now the desk clock (1.6): the clock face picked in Settings › Appearance ›
// Clock, large, over NASA's picture of the day, the page colours (Plain) or the last album
// cover, blurred. It comes up by itself after a while with nothing playing on the Music page,
// or straight away from My page's Clock card or the "Show desk clock" command; music starting,
// a click or a key brings the player back (except that music doesn't close a clock you asked for).
// A clock opened from another page goes back to that page when it closes.
import SunCalc from 'suncalc';
import { calm, el } from './dom.js';
import { mode, seen, snap } from './state.js';
import { isGaming } from './launcher.js';
import { spacePicture } from './world-data.js';
import { weatherNow, wxPlace } from './weather.js';
import { clockPrefs, createClock, refreshClocks } from './clock-faces.js';
import { eclipseNote } from './sky-night.js';

export let idleAfter = (() => { const v = Number(localStorage.getItem('idleAfter')); return [5, 15, 30].includes(v) ? v : 0; })();

const onMusic = () => mode === 1;
const playing = () => Boolean(snap?.active && snap?.playing);

// Over the whole window, under the night dimming (#app::after), so dimming lowers the clock too.
const idle = document.createElement('div');
idle.className = 'idle';
idle.hidden = true;
idle.setAttribute('role', 'dialog');
idle.setAttribute('aria-label', 'Desk clock. Press any key to close it');
idle.innerHTML = '<img class="idle-pic" alt=""><canvas class="idle-art" width="160" height="160"></canvas><div class="idle-shade"></div>'
  + '<div class="idle-ck"></div>'
  + '<p class="idle-credit" hidden><span>Image: NASA</span><span class="idle-title"></span></p>';
el.app.append(idle);
const idlePic = idle.querySelector('.idle-pic');
const idleArt = idle.querySelector('.idle-art');
const idleCredit = idle.querySelector('.idle-credit');

/** Today's sunrise and sunset where you are (for the Orbit face), worked out on this PC. */
export function sunToday() {
  const now = new Date();
  const p = wxPlace ?? weatherNow().place;
  if (p && Number.isFinite(p.lat) && Number.isFinite(p.lon)) {
    const t = SunCalc.getTimes(now, p.lat, p.lon);
    if (!isNaN(t.sunrise) && !isNaN(t.sunset)) return { rise: t.sunrise, set: t.sunset };
  }
  const d = weatherNow().wx?.daily;
  return d?.sunrise?.[0] ? { rise: new Date(d.sunrise[0]), set: new Date(d.sunset[0]) } : null;
}
/** What's playing, as one quiet line under the clock (when that choice is on). */
export function songLine() {
  if (!clockPrefs().song || !snap?.active || !snap.title) return '';
  return `${snap.playing ? '' : 'Paused · '}${snap.title}${snap.artist ? ` · ${snap.artist}` : ''}`;
}
let clock = null;
const mountClock = () => {
  clock = createClock(idle.querySelector('.idle-ck'), { size: 'full', lines: () => [songLine(), eclipseNote()], sun: sunToday, still: isGaming });
};

let quietSince = Date.now();
let shown = false;
let asked = false; // brought up on purpose, so music starting doesn't close it
let check = 0;
let from = ''; // the page the clock was opened from, when that wasn't Music
let spots = []; // how far down that page was scrolled: [element, its class, distance]
export const idleShown = () => shown;

// Album art: the cover drawn small once with a blur, then stretched to fill the screen. A still
// picture, so nothing is blurred live. Without a cover it falls back to the page colours.
function drawCover() {
  const img = el.artImg;
  if (!img?.complete || !img.naturalWidth || !img.getAttribute('src')) return false;
  const ctx = idleArt.getContext('2d');
  ctx.clearRect(0, 0, 160, 160);
  ctx.filter = 'blur(13px) saturate(1.15)';
  ctx.drawImage(img, -24, -24, 208, 208);
  ctx.filter = 'none';
  return true;
}

async function background() {
  const bg = clockPrefs().bg;
  idle.dataset.bg = bg;
  idle.classList.remove('has-pic', 'has-art');
  idleCredit.hidden = true;
  idlePic.removeAttribute('src');
  if (bg === 'album') { if (drawCover()) idle.classList.add('has-art'); return; }
  if (bg !== 'nasa') return;
  // The picture fades in over the page colours once it's here; without one they stay the backdrop.
  let pic = null;
  try { pic = await spacePicture(); } catch { /* keep the page colours */ }
  if (!shown || clockPrefs().bg !== 'nasa' || !pic?.url) return;
  idlePic.onload = () => { if (shown) idle.classList.add('has-pic'); };
  idlePic.src = pic.url;
  idle.querySelector('.idle-title').textContent = pic.title || '';
  idleCredit.hidden = false;
}

function showIdle() {
  if (leaving) gone();
  shown = true;
  idle.hidden = false;
  el.app.classList.add('idle-on');
  if (!clock) mountClock();
  refreshClocks();
  if (!calm.matches) requestAnimationFrame(() => { if (shown) idle.classList.add('on'); });
  else idle.classList.add('on');
  window.dispatchEvent(new CustomEvent('aster:idle', { detail: true }));
  background();
}

// It fades away as it came, over the page it goes back to; then it is put out of the way.
const FADE_MS = 450;
let leaving = 0;
function gone() {
  clearTimeout(leaving);
  leaving = 0;
  idle.classList.remove('leaving', 'has-pic', 'has-art');
  idle.hidden = true;
  idleCredit.hidden = true;
  idlePic.removeAttribute('src');
}

export function hideIdle() {
  quietSince = Date.now();
  if (!shown) return;
  shown = false;
  asked = false;
  idle.classList.remove('on');
  el.app.classList.remove('idle-on');
  if (calm.matches || isGaming() || document.hidden) gone();
  else { idle.classList.add('leaving'); leaving = setTimeout(gone, FADE_MS); }
  window.dispatchEvent(new CustomEvent('aster:idle', { detail: false }));
  // Back to where it was opened from, unless another page has been picked meanwhile.
  const back = from;
  const down = spots;
  from = '';
  spots = [];
  if (!back || !onMusic()) return;
  window.dispatchEvent(new CustomEvent('aster:go', { detail: back }));
  // Settings builds its list afresh when it opens, so look for the new one by its class.
  for (const [n, cls, top] of down) (n.isConnected ? n : el.app.querySelector(`.${cls}`))?.scrollTo({ top, behavior: 'instant' });
}

/** Brings the desk clock up now (My page's Clock card, the "Show desk clock" command). */
export function showIdleNow() {
  if (isGaming()) return false;
  asked = true;
  if (!onMusic()) {
    from = localStorage.getItem('page') ?? ''; // pages.js keeps the current page there
    spots = [...el.app.querySelectorAll('*')].filter((n) => n.scrollTop > 0 && n.classList.length).map((n) => [n, n.classList[0], n.scrollTop]);
    window.dispatchEvent(new CustomEvent('aster:go', { detail: 'music' }));
  }
  // The page change lands on the next turn; show the clock after it.
  setTimeout(() => { if (asked && !shown) showIdle(); });
  return true;
}

function tick() {
  if (shown) {
    if (!onMusic() || isGaming()) hideIdle();
    return;
  }
  if (playing() || !onMusic()) { quietSince = Date.now(); return; }
  if (!idleAfter || !seen || document.hidden || isGaming()) return;
  if (Date.now() - quietSince >= idleAfter * 60_000) showIdle();
}

function setup() {
  clearInterval(check);
  check = 0;
  quietSince = Date.now();
  // Off by default. While on, a check every 30 seconds is all it costs until it shows.
  if (idleAfter) check = setInterval(tick, 30_000);
  else if (!asked) hideIdle();
}

/** Sets how many minutes with nothing playing before the desk clock comes up (0: never). */
export function setIdleAfter(min) {
  idleAfter = Number(min) || 0;
  localStorage.setItem('idleAfter', String(idleAfter));
  setup();
}

// A click or a key closes the clock; that click or key does nothing else
// (without this, the click would land on whatever is under the idle screen).
let swallowUntil = 0;
idle.addEventListener('pointerdown', (e) => { e.preventDefault(); swallowUntil = Date.now() + 800; hideIdle(); });
document.addEventListener('click', (e) => {
  if (Date.now() > swallowUntil) return;
  swallowUntil = 0;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
window.addEventListener('keydown', (e) => {
  if (!shown) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  hideIdle();
}, true);
// Using Aster counts as activity, so the screen doesn't drop in while you browse.
for (const ev of ['pointerdown', 'wheel']) document.addEventListener(ev, () => { if (!shown) quietSince = Date.now(); }, { passive: true, capture: true });
window.addEventListener('aster:media', () => {
  if (playing() && !asked) hideIdle();
  else if (shown) refreshClocks(); // the song line
});
window.addEventListener('aster:game', () => { if (isGaming()) hideIdle(); });
// pages.js sends 'aster:page' just before it sets the new mode, so look after it has.
window.addEventListener('aster:page', () => setTimeout(() => { if (!onMusic()) hideIdle(); else quietSince = Date.now(); }));
// A new background picked while it shows.
window.addEventListener('aster:clock', (e) => { if (shown && e.detail?.key === 'bg') background(); });

setup();
