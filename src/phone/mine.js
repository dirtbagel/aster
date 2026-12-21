// My page on the phone: the player on top, then cards in the order you set on the PC's My page
// (only the kinds the phone can show; the rest stay on the PC). One column upright, two wide.
// A tap on a card opens its page. Each card asks the PC for what it shows while the page is open.
import { createClock } from '../clock-faces.js';
import { get } from './link.js';
import { icon } from './icons.js';
import { run } from './music.js';
import { on, ph, still } from './state.js';
import { iconFor, wxOf, wxSvg } from '../wx-icons.js';
import { moonSvg } from '../moon-svg.js';
import { esc, setText } from '../util.js';

// The PC's card names, and the phone card each becomes.
const FROM_PC = {
  'wx-now': 'weather', 'wx-hours': 'weather', 'wx-days': 'weather', 'day-today': 'weather',
  'pc-rings': 'pc', 'pc-net': 'pc', 'pc-drive': 'pc',
  'world-moon': 'sky', 'world-sun': 'sky', 'world-iss': 'sky', 'sky-tonight': 'sky',
  'world-launch': 'launch', 'world-quakes': 'earth', 'world-planes': 'earth',
  'news-top': 'news', 'news-list': 'news', note: 'note', clock: 'clock', 'game-last': 'games', 'game-time': 'games',
};
const DEFAULT = ['weather', 'pc', 'sky', 'launch', 'news', 'note', 'games'];
const head = (t, ic) => `<h3 class="p-card-h">${icon(ic, 16)}${esc(t)}</h3>`;
const r = Math.round;

const CARDS = {
  weather: { go: 'weather', what: 'weather', every: 60_000, html: (d) => {
    const c = d?.wx?.current;
    if (!c) return `${head('Weather', 'weather')}<p class="p-muted">No forecast on the PC yet.</p>`;
    const today = d.wx.daily;
    return `${head(d.place || 'Weather', 'weather')}<div class="mc-wx">${wxSvg(iconFor(c.weather_code, c.is_day), 40)}<b>${r(c.temperature_2m)}°</b><span>${esc(wxOf(c.weather_code)[1])}${today?.temperature_2m_max ? `<em>High ${r(today.temperature_2m_max[0])}° · Low ${r(today.temperature_2m_min[0])}°</em>` : ''}</span></div>`;
  } },
  pc: { go: 'pc', what: 'pcstats', every: 4000, html: (s) => {
    if (!s) return `${head('PC stats', 'pc')}<p class="p-muted">Reading your PC…</p>`;
    const bar = (k, v) => `<div class="mc-bar"><span>${k}</span><i style="--v:${Math.max(0, Math.min(100, v ?? 0)).toFixed(0)}%"></i><b>${v == null ? '–' : `${r(v)}%`}</b></div>`;
    return `${head('PC stats', 'pc')}${bar('CPU', s.cpu)}${bar('GPU', s.gpu)}${bar('Memory', s.ram)}`;
  } },
  sky: { go: 'world', what: 'world', args: { kind: 'sky' }, every: 10 * 60_000, html: (d) => {
    if (!d) return `${head('Sky', 'world')}<p class="p-muted">Choose your town on the PC to see the sky here.</p>`;
    return `${head('Moon', 'world')}<div class="mc-moon"><svg viewBox="-24 -24 48 48" width="46" height="46" aria-hidden="true">${moonSvg(0, 0, 22, d.moon.phase, d.moon.lit / 100)}</svg><span><b>${esc(d.moon.name)}</b><em>${d.moon.lit}% lit · sunset ${esc(d.sunset)}</em></span></div>`;
  } },
  launch: { go: 'world', what: 'world', args: { kind: 'launches' }, every: 10 * 60_000, html: (d) => {
    const l = d?.list?.[0];
    return `${head('Next launch', 'world')}${l ? `<b class="mc-big">${esc(l.name)}</b><span class="p-muted">${esc(l.when)} · ${esc(l.in)}</span>` : '<p class="p-muted">No launches listed just now.</p>'}`;
  } },
  earth: { go: 'world', what: 'world', args: { kind: 'earth' }, every: 10 * 60_000, html: (d) => {
    const q = d?.quakes?.[0];
    return `${head('Earthquakes', 'world')}${q ? `<b class="mc-big">${q.mag.toFixed(1)} · ${esc(q.place)}</b><span class="p-muted">${esc(q.ago)}</span>` : '<p class="p-muted">No big earthquakes just now.</p>'}`;
  } },
  news: { go: 'news', what: 'news', every: 10 * 60_000, html: (list) => {
    const s = list?.[0];
    return `${head('Top story', 'news')}${s ? `<b class="mc-big">${esc(s.title)}</b><span class="p-muted">${esc(s.source || '')}</span>` : '<p class="p-muted">No headlines on the PC yet.</p>'}`;
  } },
  note: { go: 'notes', what: 'notes', every: 60_000, html: (list) => {
    const n = list?.[0];
    const body = n ? (n.text || n.items.map((i) => `${i.done ? '✓' : '•'} ${i.text}`).join('\n')).slice(0, 220) : '';
    return `${head(n?.title || 'Notes', 'notes')}${n ? `<p class="mc-note">${esc(body)}</p>` : '<p class="p-muted">No notes yet.</p>'}`;
  } },
  games: { go: 'launcher', what: 'launcher', every: 10 * 60_000, html: (list) => `${head('Launcher', 'launcher')}${list?.length
    ? `<b class="mc-big">${list.length} games on your PC</b><span class="p-muted">${esc(list.slice(0, 3).map((g) => g.name).join(', '))}</span>` : '<p class="p-muted">No games found yet.</p>'}` },
  clock: { mode: 'desk' },
};

let grid = null, player = null, timers = [], clocks = [], open = false;

function order() {
  const pc = Array.isArray(ph.look?.mine) ? ph.look.mine.map((id) => FROM_PC[id]).filter(Boolean) : [];
  return [...new Set(pc.length ? pc : DEFAULT)];
}

function build(box) {
  box.innerHTML = `<h1 class="p-title">My page</h1>
    <section class="p-card mc-player" data-go="music">
      <div class="mc-cover"><img alt="" hidden>${icon('music', 26)}</div>
      <div class="mc-song"><b>Nothing playing</b><span>Start music on your PC</span></div>
      <div class="mc-btns"><button type="button" class="p-icon-b" data-mrun="previous" aria-label="Previous">${icon('prev', 20, true)}</button><button type="button" class="mu-play mc-play" data-mrun="play-pause" aria-label="Play">${icon('play', 22, true)}</button><button type="button" class="p-icon-b" data-mrun="next" aria-label="Next">${icon('next', 20, true)}</button></div>
    </section>
    <div class="mc-grid"></div>`;
  grid = box.querySelector('.mc-grid');
  player = box.querySelector('.mc-player');
  player.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mrun]');
    if (b) { e.stopPropagation(); if (!b.disabled) run(b.dataset.mrun); }
  });
}

function song(s) {
  if (!player) return;
  const has = Boolean(s?.title);
  setText(player.querySelector('.mc-song b'), has ? s.title : 'Nothing playing');
  setText(player.querySelector('.mc-song span'), has ? s.artist || s.app || '' : 'Start music on your PC');
  const p = player.querySelector('.mc-play');
  p.innerHTML = icon(s?.playing ? 'pause' : 'play', 22, true);
  p.setAttribute('aria-label', s?.playing ? 'Pause' : 'Play');
  player.querySelector('[data-mrun="previous"]').disabled = !s?.canPrevious;
  player.querySelector('[data-mrun="next"]').disabled = !s?.canNext;
}
function art(url) {
  const img = player?.querySelector('.mc-cover img');
  if (!img) return;
  img.hidden = !url;
  if (url && img.src !== url) img.src = url;
}

function fill() {
  stop();
  grid.replaceChildren();
  for (const kind of order()) {
    const c = CARDS[kind];
    const el = document.createElement('section');
    el.className = `p-card mc mc-${kind}`;
    if (c.mode) {
      el.dataset.go = `mode:${c.mode}`;
      el.setAttribute('aria-label', 'Clock. Open the desk clock');
      clocks.push(createClock(el, { size: 'card', still, prefs: () => ph.look?.clock ?? {} }));
    } else {
      el.dataset.go = c.go;
      el.innerHTML = `${head('', 'info')}<p class="p-muted">…</p>`;
      const load = () => get(c.what, c.args).then((d) => { if (open) el.innerHTML = c.html(d); }).catch(() => {});
      load();
      timers.push(setInterval(() => { if (!document.hidden) load(); }, c.every));
    }
    grid.append(el);
  }
}
function stop() {
  for (const t of timers) clearInterval(t);
  timers = [];
  for (const c of clocks) c.destroy();
  clocks = [];
}

let shownOrder = '';
export const minePage = {
  id: 'mine', title: 'My page', icon: 'mine', inBar: true, build,
  show() { open = true; song(ph.status); art(ph.cover); shownOrder = order().join(); fill(); },
  hide() { open = false; stop(); },
};
on('status', song);
on('cover', art);
// The card order changed on the PC: lay the page out again if it's showing.
on('look', () => { if (open && order().join() !== shownOrder) minePage.show(); });
