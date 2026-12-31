// The phone's Music page: the cover with the visualizer around it, the song, where it is, the
// controls (previous, play or pause, next, like, the sleep timer), the volume, the song's details
// and Up next. Every button runs one of the PC's allowed commands; the PC answers with the new
// state, so the page always shows what the PC is really doing.
import { command, get } from './link.js';
import { icon } from './icons.js';
import { closeSheet, openSheet } from './pages.js';
import { note } from './notices.js';
import { on, ph, position } from './state.js';
import { vizOn } from './viz.js';
import { esc, setText } from '../util.js';

const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let el = null;
let tick = 0;
let stopViz = null;
let dragging = false, volBusy = 0, volAt = 0, lastQueueKey = '';

/** Runs a command, telling the person in plain words if it didn't work. */
export function run(name, args) {
  command(name, args).catch((e) => note(e.message));
}

function build(box) {
  box.innerHTML = `
    <div class="mu">
      <div class="mu-art"><div class="p-viz-host"><canvas class="p-viz" aria-hidden="true"></canvas><div class="p-cover"><img alt="" hidden><span class="p-cover-none">${icon('music', 44)}</span></div></div></div>
      <div class="mu-side">
        <div class="mu-meta"><h2 class="mu-title">Nothing playing</h2><p class="mu-artist">Start music on your PC</p></div>
        <div class="mu-seek"><input class="p-range mu-pos" type="range" min="0" max="1000" value="0" aria-label="Position in the song" disabled><span class="mu-el">0:00</span><span class="mu-rem"></span></div>
        <div class="mu-ctrls">
          <button type="button" class="p-icon-b mu-like" aria-label="Like" aria-pressed="false" hidden>${icon('heart', 22)}</button>
          <button type="button" class="p-icon-b mu-prev" data-run="previous" aria-label="Previous">${icon('prev', 26, true)}</button>
          <button type="button" class="mu-play" data-run="play-pause" aria-label="Play">${icon('play', 30, true)}</button>
          <button type="button" class="p-icon-b mu-next" data-run="next" aria-label="Next">${icon('next', 26, true)}</button>
          <button type="button" class="p-icon-b mu-sleep" aria-label="Sleep timer" aria-pressed="false">${icon('moon', 21)}</button>
        </div>
        <div class="mu-vol"><button type="button" class="p-icon-b mu-mute" aria-label="Mute">${icon('vol', 20)}</button><input class="p-range mu-volr" type="range" min="0" max="100" value="0" aria-label="Volume"><span class="mu-volp">–</span></div>
        <section class="p-card mu-info"><h3 class="p-card-h">${icon('info', 16)}Song</h3><dl class="mu-facts"></dl></section>
        <section class="p-card mu-up"><h3 class="p-card-h">${icon('music', 16)}Up next</h3><ol class="mu-list"></ol></section>
      </div>
    </div>`;
  el = {
    host: box.querySelector('.p-viz-host'), canvas: box.querySelector('.p-viz'), cover: box.querySelector('.p-cover'),
    img: box.querySelector('.p-cover img'), title: box.querySelector('.mu-title'), artist: box.querySelector('.mu-artist'),
    pos: box.querySelector('.mu-pos'), elapsed: box.querySelector('.mu-el'), rem: box.querySelector('.mu-rem'),
    play: box.querySelector('.mu-play'), prev: box.querySelector('.mu-prev'), next: box.querySelector('.mu-next'),
    like: box.querySelector('.mu-like'), sleep: box.querySelector('.mu-sleep'), mute: box.querySelector('.mu-mute'),
    vol: box.querySelector('.mu-volr'), volPct: box.querySelector('.mu-volp'), facts: box.querySelector('.mu-facts'),
    list: box.querySelector('.mu-list'),
  };
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-run]');
    if (b && !b.disabled) run(b.dataset.run);
  });
  el.like.onclick = () => run('like');
  el.mute.onclick = () => run('mute');
  el.sleep.onclick = sleepSheet;
  el.pos.addEventListener('input', () => { dragging = true; setText(el.elapsed, mmss((el.pos.value / 1000) * (ph.status?.durationMs || 0))); });
  el.pos.addEventListener('change', () => {
    dragging = false;
    run('seek', { ms: Math.round((el.pos.value / 1000) * (ph.status?.durationMs || 0)) });
  });
  el.vol.addEventListener('input', () => {
    setText(el.volPct, `${el.vol.value}%`);
    volAt = Date.now();
    clearTimeout(volBusy);
    // One change every so often while the finger moves, and the last one when it stops.
    volBusy = setTimeout(() => { volBusy = 0; run('volume-set', { level: Number(el.vol.value) }); }, 120);
  });
}

function sleepSheet() {
  const s = ph.status?.sleep;
  const now = !s ? 'off' : s.endOfSong ? 'end' : '';
  const opt = (k, name, cmd) => `<button type="button" class="p-opt${now === k ? ' on' : ''}" data-sleep="${cmd}">${esc(name)}</button>`;
  openSheet(`<div class="p-sheet-h"><span>Sleep timer</span><button type="button" class="p-icon-b" data-close aria-label="Close">${icon('close', 20)}</button></div>
    <p class="p-sheet-sub">${s ? esc(s.endOfSong ? 'Pausing at the end of this song.' : `Pausing in ${s.minutesLeft} min.`) : 'Pause the music on your PC after a while.'}</p>
    <div class="p-opts">${opt('15', '15 min', 'sleep-15')}${opt('30', '30 min', 'sleep-30')}${opt('60', '1 hour', 'sleep-60')}${opt('end', 'End of song', 'sleep-end-of-song')}${opt('off', 'Off', 'sleep-cancel')}</div>`);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sleep]');
  if (b) { run(b.dataset.sleep); closeSheet(); }
});

function paintPos() {
  const s = ph.status;
  if (!el || dragging) return;
  const dur = s?.durationMs || 0;
  const pos = position();
  el.pos.disabled = !s?.canSeek || !dur;
  el.pos.value = dur ? String(Math.round((pos / dur) * 1000)) : '0';
  el.pos.style.setProperty('--fill', dur ? `${(pos / dur) * 100}%` : '0%');
  setText(el.elapsed, dur ? mmss(pos) : '');
  setText(el.rem, dur ? `-${mmss(dur - pos)}` : '');
}

function render(s) {
  if (!el) return;
  const has = Boolean(s?.title);
  setText(el.title, has ? s.title : 'Nothing playing');
  setText(el.artist, has ? s.artist || s.app || '' : 'Start music on your PC');
  el.play.innerHTML = icon(s?.playing ? 'pause' : 'play', 30, true);
  el.play.setAttribute('aria-label', s?.playing ? 'Pause' : 'Play');
  el.play.classList.toggle('playing', Boolean(s?.playing));
  el.prev.disabled = !s?.canPrevious;
  el.next.disabled = !s?.canNext;
  el.like.hidden = s?.liked == null;
  el.like.classList.toggle('on', Boolean(s?.liked));
  el.like.setAttribute('aria-pressed', String(Boolean(s?.liked)));
  el.like.innerHTML = icon('heart', 22, Boolean(s?.liked));
  el.sleep.classList.toggle('on', Boolean(s?.sleep));
  el.sleep.setAttribute('aria-pressed', String(Boolean(s?.sleep)));
  const v = s?.volume;
  el.mute.innerHTML = icon(v?.muted ? 'mute' : 'vol', 20);
  el.mute.setAttribute('aria-label', v?.muted ? 'Unmute' : 'Mute');
  // Yours wins while you move it. (Not for as long as it has focus: it keeps that once touched.)
  if (!volBusy && Date.now() - volAt > 1500) {
    el.vol.value = String(v?.level ?? 0);
    setText(el.volPct, v && v.available !== false ? `${v.level}%` : '–');
  }
  el.vol.disabled = el.mute.disabled = v?.available === false; // no app on the PC to set the volume of
  el.vol.closest('.mu-vol').style.opacity = el.vol.disabled ? '.35' : '';
  el.vol.style.setProperty('--fill', `${el.vol.value}%`);
  const facts = [['Album', s?.album], ['Playing in', s?.app], ['Length', s?.durationMs ? mmss(s.durationMs) : ''],
    ['Sleep timer', s?.sleep ? (s.sleep.endOfSong ? 'End of this song' : `${s.sleep.minutesLeft} min left`) : ''],
    ['This week', s?.listenWeekMinutes ? `${Math.round(s.listenWeekMinutes / 6) / 10} h of music${s.topArtistWeek ? `, most of it ${s.topArtistWeek}` : ''}` : '']];
  el.facts.innerHTML = facts.filter(([, v2]) => v2).map(([k, v2]) => `<dt>${esc(k)}</dt><dd>${esc(v2)}</dd>`).join('') || '<dd class="p-muted">Nothing playing on the PC.</dd>';
  paintPos();
  const key = `${s?.title}|${s?.artist}`;
  if (key !== lastQueueKey && current()) { lastQueueKey = key; loadQueue(); }
}

function cover(url) {
  if (!el) return;
  el.img.hidden = !url;
  el.cover.classList.toggle('has-art', Boolean(url));
  if (url && el.img.src !== url) el.img.src = url;
}

async function loadQueue() {
  try {
    const q = await get('queue');
    el.list.innerHTML = (q ?? []).length ? q.slice(0, 12).map((t) => `<li>${esc(t)}</li>`).join('') : '<li class="p-muted">Up next shows here when Spotify is connected on the PC.</li>';
  } catch (e) { el.list.innerHTML = `<li class="p-muted">${esc(e.message)}</li>`; }
}

const current = () => el && !el.title.closest('.p-page').hidden;

export const musicPage = {
  id: 'music', title: 'Music', icon: 'music', inBar: true, build,
  show() {
    clearInterval(tick);
    tick = setInterval(paintPos, 1000);
    stopViz ??= vizOn(el.canvas, el.cover);
    render(ph.status); cover(ph.cover);
    lastQueueKey = '';
    render(ph.status);
  },
  hide() { clearInterval(tick); tick = 0; stopViz?.(); stopViz = null; },
};
on('status', render);
on('cover', cover);
