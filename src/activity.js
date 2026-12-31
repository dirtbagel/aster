// The Activity page (2.1): when you listen, gaming time, the listening recap and average PC stats,
// all seen at once, for this week or this month. Nothing is fetched. Every number comes from
// histories Aster keeps on this PC: listening.js, playtime.js and averages.js.

import './styles/activity.css';
import './recap.css';
import { esc, statusLine } from './util.js';
import { page } from './state.js';
import { heatMap, listenData, listenOn } from './listening.js';
import { playData, playOn } from './playtime.js';
import { averages, averagesOn } from './averages.js';
import { hrs, playDays, playWeek, recap, spanFrom } from './stats.js';

const box = document.querySelector('.pg-activity');
const part = (name) => box.querySelector(`.av-${name}`);
const span = () => (localStorage.getItem('recapSpan') === 'month' ? 'month' : 'week'); // My page's recap card keeps it too

const head = (title, about = '') => `<div class="wd-ch"><span>${title}</span>${about}</div>`;
const sub = (text, title) => `<span class="av-sub"${title ? ` title="${esc(title)}"` : ''}>${esc(text)}</span>`;
const none = (text) => `<p class="mp-wait">${text}</p>`;
/** "4.7 h" with a small unit. */
const big = (sec) => { const [n, unit] = hrs(sec).split(' '); return `<span class="av-big">${n}<small>${unit}</small></span>`; };
const row = (name, sec, by) => `<li><span class="av-n">${esc(name)}${by ? `<small>${esc(by)}</small>` : ''}</span><span class="av-m">${esc(hrs(sec))}</span></li>`;

function drawHeat() {
  const h = heatMap();
  part('heat').innerHTML = h.none ? head('When you listen') + none(h.none)
    : head('When you listen', sub(`Last ${h.weeks} weeks, ${h.most}`)) + h.map;
}

// ---------- Gaming time ----------
const dayName = (d, how) => d.toLocaleDateString([], { weekday: how });
function drawGames() {
  const el = part('games'), title = head('Gaming time');
  if (!playOn()) { el.innerHTML = title + none('Play time is off (Settings › Gaming › Play time).'); return; }
  const s = span(), now = new Date(), from = spanFrom(s, now), log = playData();
  const done = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - from) / 86_400_000) + 1;
  const n = s === 'week' ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const days = playDays(log, from, n);
  const { sec, games } = playWeek(log, 3, s);
  // The week or month before, up to the same day of it.
  const before = s === 'week' ? new Date(from.getFullYear(), from.getMonth(), from.getDate() - 7) : new Date(from.getFullYear(), from.getMonth() - 1, 1);
  const past = playDays(log, before, s === 'week' ? done : Math.min(done, new Date(from - 1).getDate())).reduce((a, b) => a + b, 0);
  const diff = sec - past;
  const about = past < 60 ? '' : Math.abs(diff) < 60 ? `Same as last ${s}` : `${hrs(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than last ${s}`;
  if (sec < 60) { el.innerHTML = title + none(`Nothing played yet this ${s}. Aster counts the time while a game runs.`); return; }
  const most = Math.max(...days);
  const bars = days.map((d, i) => {
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    const under = s === 'week' ? dayName(date, 'narrow') : i % 7 === 0 ? i + 1 : '';
    return `<div${i === done - 1 ? ' class="now"' : ''} title="${esc(`${s === 'week' ? dayName(date, 'long') : date.toLocaleDateString([], { day: 'numeric', month: 'long' })}: ${hrs(d)}`)}"><p>${s === 'week' && d >= 60 ? `<span>${esc(hrs(d))}</span>` : ''}<i style="height:${((d / most) * 100).toFixed(1)}%"></i></p><b>${under}</b></div>`;
  }).join('');
  el.innerHTML = `${title}<div class="av-top">${big(sec)}${about ? sub(about, `Up to the same day of last ${s}`) : ''}</div>
    <div class="av-bars${s === 'month' ? ' av-month' : ''}" role="img" aria-label="Hours played each day this ${s}" style="--n:${n}">${bars}</div>
    <ol class="av-list">${games.map((g) => row(g.name, g.sec)).join('')}</ol>`;
}

// ---------- Listening recap ----------
function drawRecap() {
  const el = part('recap'), title = head('Listening recap');
  if (!listenOn()) { el.innerHTML = title + none('Listening history is off (Settings › Music › Listening history).'); return; }
  const s = span(), { days, songs } = listenData(), r = recap(days, songs, s);
  if (r.sec < 60) { el.innerHTML = title + none(`Nothing played in a music app yet this ${s}.`); return; }
  const busy = r.busy && new Date(`${r.busy.day}T12:00`);
  const best = (name, x) => (x ? `<span>${name}<b title="${esc(x.name)}">${esc(x.name)}</b></span>` : '');
  el.innerHTML = `${title}<div class="av-top">${big(r.sec)}${busy ? sub(`Most on ${s === 'week' ? dayName(busy, 'long') : busy.toLocaleDateString([], { day: 'numeric', month: 'short' })}`) : ''}</div>
    <ol class="av-list">${r.songs.map((x) => row(x.name, x.sec, x.by)).join('')}</ol>
    ${r.artists[0] ? `<div class="av-best">${best('Artist', r.artists[0])}${best('Album', r.albums[0])}</div>` : ''}`;
}

// ---------- Average PC stats ----------
const pct = (v) => (v == null ? '–' : `${Math.round(v)}<small>%</small>`);
const bar = (v, cls = '') => `<div class="av-bar${cls}"><i><i style="width:${Math.round(v ?? 0)}%"></i></i><b>${pct(v)}</b></div>`;
async function drawPc() {
  const el = part('pc'), title = 'Average PC stats';
  if (!averagesOn()) { el.innerHTML = head(title) + none('Average PC stats are off (Settings › PC stats).'); return; }
  let got, today;
  try { [got, today] = await Promise.all([averages(spanFrom(span())), averages(new Date())]); } catch (e) {
    console.error('averages', e);
    el.innerHTML = head(title) + statusLine('offline', 'Aster couldn’t read its averages. It tries again in a minute.');
    return;
  }
  if (got.all.cpu == null) { el.innerHTML = head(title) + none('Counting has started. Your first averages show up here in a minute.'); return; }
  el.innerHTML = head(title, '<span class="av-key"><i></i>While gaming<i class="rest"></i>Rest of the time</span>')
    + `<div class="av-pcs">${[['cpu', 'CPU'], ['gpu', 'GPU'], ['ram', 'Memory']].map(([k, n]) => `<div><span class="av-pn">${n}<small>${today.all[k] == null ? '' : `today ${Math.round(today.all[k])}%`}</small></span>${bar(got.game[k])}${bar(got.rest[k], ' rest')}</div>`).join('')}</div>`;
}

// ---------- The page ----------
function drawSpan() {
  drawGames();
  drawRecap();
  drawPc();
  for (const b of box.querySelectorAll('.lr-b')) b.setAttribute('aria-checked', String(b.dataset.for === span()));
}
/** pages.js: the page has been opened. */
export function shown() {
  drawHeat();
  drawSpan();
}

box.querySelector('.lr-sw').addEventListener('click', (e) => {
  const b = e.target.closest('.lr-b');
  if (!b || b.dataset.for === span()) return;
  localStorage.setItem('recapSpan', b.dataset.for);
  drawSpan();
});
const here = () => page === 'activity' && !document.hidden;
window.addEventListener('aster:listen', () => { if (here()) { drawHeat(); drawRecap(); } });
window.addEventListener('aster:playtime', () => { if (here()) drawGames(); });
document.addEventListener('visibilitychange', () => { if (here()) shown(); });
setInterval(() => { if (here()) drawPc(); }, 60_000);
