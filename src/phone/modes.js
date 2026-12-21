// The phone as a display (1.7): the Desk clock (the face chosen on the PC, full screen, for a
// phone on a stand) and Now playing (a big cover with the visualizer, the song and the play
// button). Both fill the screen over Aster's sky, upright or wide. A tap shows the way out for
// a few seconds. While one shows, the phone asks to keep its screen on (Wake Lock). Browsers
// allow that only on a secure page, which a page from your own PC over Wi-Fi usually isn't, so
// where it can't, the phone says how to keep the screen on by hand.
import { createClock, refreshClocks } from '../clock-faces.js';
import { icon } from './icons.js';
import { addMode } from './pages.js';
import { run } from './music.js';
import { note } from './notices.js';
import { on, ph, position, still } from './state.js';
import { vizOn } from './viz.js';
import { esc, setText } from '../util.js';

const desk = document.querySelector('.p-desk');
let mode = null, stopper = null, hideTimer = 0, lock = null, told = false;

async function keepAwake() {
  if (!mode || document.hidden) return;
  if ('wakeLock' in navigator) {
    try { lock = await navigator.wakeLock.request('screen'); return; } catch { /* not allowed here: fall through */ }
  }
  if (!told) { told = true; note('This phone may still dim its screen. To keep it on, set its screen timeout to the longest in the phone’s settings.'); }
}
function letSleep() { lock?.release().catch(() => {}); lock = null; }

function chrome() {
  desk.classList.add('show-ui');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => desk.classList.remove('show-ui'), 3500);
}

function open(m) {
  close();
  mode = m;
  desk.className = `p-desk pd-${m.id}`;
  desk.hidden = false;
  desk.innerHTML = `<div class="pd-body"></div><button type="button" class="pd-close" aria-label="Close ${esc(m.title)}">${icon('close', 22)}</button>`;
  stopper = m.mount(desk.querySelector('.pd-body'));
  document.getElementById('app').classList.add('in-desk');
  // Full screen hides the phone's own bars; asked for on the tap that opened it, if the browser allows.
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  keepAwake();
  chrome();
}
function close() {
  if (!mode) return;
  stopper?.();
  stopper = null;
  mode = null;
  letSleep();
  desk.hidden = true;
  desk.replaceChildren();
  document.getElementById('app').classList.remove('in-desk');
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
}
desk.addEventListener('click', (e) => {
  if (e.target.closest('.pd-close')) { close(); return; }
  if (!e.target.closest('button')) chrome();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mode) close(); });
// The screen lock goes when the page is hidden; ask again when it comes back.
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });

// ---------- Desk clock ----------
const songLine = () => {
  const s = ph.status;
  return ph.look?.clock?.song !== false && s?.title && s.playing ? `${s.title}${s.artist ? ` · ${s.artist}` : ''}` : '';
};
addMode({
  id: 'desk', title: 'Desk clock', icon: 'clock', open: () => open(deskMode),
});
const deskMode = {
  id: 'desk', title: 'Desk clock',
  mount(box) {
    const c = createClock(box, { size: 'full', still, lines: () => [songLine()].filter(Boolean), prefs: () => ph.look?.clock ?? {} });
    const off = [on('look', refreshClocks), on('status', refreshClocks)];
    return () => { off.forEach((f) => f()); c.destroy(); };
  },
};

// ---------- Now playing ----------
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const nowMode = {
  id: 'now', title: 'Now playing',
  mount(box) {
    box.innerHTML = `<div class="np">
      <div class="np-art"><div class="p-viz-host"><canvas class="p-viz" aria-hidden="true"></canvas><div class="p-cover"><img alt="" hidden><span class="p-cover-none">${icon('music', 60)}</span></div></div></div>
      <div class="np-side"><h2 class="np-title"></h2><p class="np-artist"></p>
        <div class="np-pos"><i></i></div><div class="np-times"><span></span><span></span></div>
        <div class="np-btns"><button type="button" class="p-icon-b" data-nrun="previous" aria-label="Previous">${icon('prev', 28, true)}</button><button type="button" class="mu-play np-play" data-nrun="play-pause" aria-label="Play">${icon('play', 32, true)}</button><button type="button" class="p-icon-b" data-nrun="next" aria-label="Next">${icon('next', 28, true)}</button></div>
      </div></div>`;
    const q = (s) => box.querySelector(s);
    const img = q('.p-cover img');
    const paint = () => {
      const s = ph.status;
      const has = Boolean(s?.title);
      setText(q('.np-title'), has ? s.title : 'Nothing playing');
      setText(q('.np-artist'), has ? s.artist || s.app || '' : 'Start music on your PC');
      const p = q('.np-play');
      const want = s?.playing ? 'pause' : 'play';
      if (p.dataset.k !== want) { p.dataset.k = want; p.innerHTML = icon(want, 32, true); p.setAttribute('aria-label', s?.playing ? 'Pause' : 'Play'); }
      q('[data-nrun="previous"]').disabled = !s?.canPrevious;
      q('[data-nrun="next"]').disabled = !s?.canNext;
      tickPos();
    };
    const tickPos = () => {
      const d = ph.status?.durationMs || 0, at = position();
      q('.np-pos i').style.width = d ? `${((at / d) * 100).toFixed(2)}%` : '0';
      const [a, b] = q('.np-times').children;
      setText(a, d ? mmss(at) : ''); setText(b, d ? mmss(d) : '');
    };
    const art = (url) => { img.hidden = !url; q('.p-cover').classList.toggle('has-art', Boolean(url)); if (url && img.src !== url) img.src = url; };
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-nrun]'); if (b && !b.disabled) run(b.dataset.nrun); });
    paint(); art(ph.cover);
    const offViz = vizOn(q('.p-viz'), q('.p-cover'));
    const t = setInterval(() => { if (!document.hidden) tickPos(); }, 1000);
    const off = [on('status', paint), on('cover', art)];
    return () => { off.forEach((f) => f()); offViz(); clearInterval(t); };
  },
};
addMode({ id: 'now', title: 'Now playing', icon: 'display', open: () => open(nowMode) });

/** Closes the desk clock or Now playing (the link went away). */
export const closeMode = close;
