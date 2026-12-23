// What each dashboard panel says. Today holds the time, the weather and the next hours; Your PC
// the four readings that matter; the rest are one number each. dash.css lays them out by the
// room each one gets, so nothing here knows the layout.

import { fmtTemp, heatOf, pictograph } from './dashcfg.js';
import { extraOn, playWeek, readLog, recap } from './stats.js';
import { esc } from './util.js';

const round = (v, unit = '') => (v == null ? '–' : `${Math.round(v)}${unit}`);
export const deg = (f) => round(f, '°');
const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// ---------- Today ----------
/** "4:12" and "PM", or just "16:12" where the day has 24 hours. */
function timeNow(now) {
  const parts = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' }).formatToParts(now);
  const ap = parts.find((p) => p.type === 'dayPeriod')?.value;
  const hm = parts.filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
  return `${esc(hm)}${ap ? `<small>${esc(ap)}</small>` : ''}`;
}

const WARN = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l10 18H2z M12 10v5 M12 18v.5"/></svg>';

function today({ day }) {
  const now = new Date();
  const n = day?.now, a = day?.alert;
  const sun = day?.sunset && new Date(day.sunset) > now ? `<span class="t-sub t-sun">Sunset ${esc(clock(day.sunset))}</span>` : '';
  const weather = n
    ? `<div class="t-wx">${pictograph(n.kind, 64)}<div><span class="t-temp">${deg(n.temp)}</span><span class="t-sub t-text">${esc(n.text)}</span><span class="t-sub t-hl">High ${deg(n.hi)}, low ${deg(n.lo)}</span></div></div>`
      + `<div class="t-hours">${day.hours.map((h) => `<div><span>${esc(h.t)}</span>${pictograph(h.kind, 30)}<b>${deg(h.temp)}</b></div>`).join('')}</div>`
    // The main window says when the forecast couldn't be fetched, so this doesn't wait forever.
    : `<div class="t-off">${day?.failed ? '<i></i>Weather isn’t available right now' : 'Waiting for the forecast…'}</div>`;
  return `<div class="t-main"><div class="t-clock"><span class="t-time">${timeNow(now)}</span><span class="t-sub">${esc(now.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }))}</span>${sun}</div>${weather}</div>`
    + (a ? `<div class="t-alert sev-${esc(a.severity).toLowerCase()}">${WARN}<b>${esc(a.event)}</b>${a.ends ? `<span>until ${esc(clock(a.ends))}</span>` : ''}</div>` : '');
}

// ---------- Your PC ----------
const mbps = (v) => (v == null ? '–' : `${v < 10 ? v.toFixed(1) : Math.round(v)} Mbps`);
const size = (gb) => (gb >= 1000 ? `${+(gb / 1024).toFixed(1)} TB` : `${Math.round(gb)} GB`);
/** "17 of 32 GB", "0.9 of 2 TB" */
const amount = (used, total) => {
  if (!total || used == null) return '';
  const [n, unit] = size(total).split(' ');
  return `${unit === 'TB' ? +(used / 1024).toFixed(1) : Math.round(used)} of ${n} ${unit}`;
};

// A 270° ring like PC stats', the percent inside, the name and temperature beside or under it.
const dial = (name, p, tempC, about) => `<div class="p-d${p >= 90 ? ' full' : ''}"><div class="db-ring" style="--fill:${Math.round(Math.max(0, Math.min(100, p ?? 0)))}"><span>${p == null ? '–' : `${Math.round(p)}<small>%</small>`}</span></div>`
  + `<div class="p-t"><div><span class="p-k">${name}</span>${tempC != null ? ` <b class="t-${heatOf(tempC)}">${fmtTemp(tempC)}</b>` : ''}</div><em>${esc(about)}</em></div></div>`;
const fact = (name, v, cls = '') => `<span${cls && ` class="${cls}"`}>${name} <b>${v}</b></span>`;

function pc({ sys: s }) {
  const x = s?.sensors;
  const work = (ghz, watts) => [ghz && `${ghz.toFixed(1)} GHz`, watts != null && `${Math.round(watts)} W`].filter(Boolean).join(' · ');
  const used = s?.driveTotalGb && s.driveFreeGb != null ? s.driveTotalGb - s.driveFreeGb : null;
  return `<div class="p-dials">${dial('CPU', s?.cpu, x?.cpuTemp, work(s?.cpuGhz, x?.cpuPower))}${dial('GPU', s?.gpu, x?.gpuTemp, work(x?.gpuClock && x.gpuClock / 1000, x?.gpuPower))}`
    + `${dial('Memory', s?.ram, null, amount(s?.ramUsedGb, s?.ramTotalGb))}${dial('Drive C', s?.drive, x?.drives?.find((d) => d.system)?.temp, amount(used, s?.driveTotalGb))}</div>`
    + `<div class="p-foot">${x?.gpuFan != null ? fact('GPU fan', round(x.gpuFan, '%'), 'p-fan') : ''}${fact('Down', mbps(s?.down))}${fact('Up', mbps(s?.up))}${fact('Ping', round(s?.ping, ' ms'))}</div>`;
}

// ---------- The small ones: a name, one big number, a line about it ----------
const small = (name, big, rest) => `<span class="s-k">${name}</span><div class="s-scr">${big ? `<span class="s-big">${big}</span>` : ''}${rest}</div>`;
const sub = (text) => `<span class="t-sub">${text}</span>`;
const hm = (sec) => { const m = Math.round(sec / 60); return [Math.floor(m / 60), m % 60]; };
/** 24300 → 6h 45min */
function hours(sec) {
  const [h, m] = hm(sec);
  return [h && `${h}<small>h</small>`, (m || !h) && `${m}<small>min</small>`].filter(Boolean).join(' ');
}
const hoursText = (sec) => { const [h, m] = hm(sec); return h ? `${h} h${m ? ` ${m}` : ''}` : `${m} min`; };

function focus() {
  let f = null;
  try { f = JSON.parse(localStorage.getItem('focus')); } catch { /* none */ }
  if (!f?.total) return small('Focus', '–', sub('Start a timer in Aster'));
  const left = f.left ?? Math.max(0, f.end - Date.now());
  const sec = Math.ceil(left / 1000);
  const about = f.left != null ? 'Paused' : left > 0 ? `of ${Math.round(f.total / 60000)} min<span class="s-end">, ends at ${esc(clock(f.end))}</span>` : 'Done';
  return small('Focus', `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, `<div class="s-bar"><i style="width:${(100 - (left / f.total) * 100).toFixed(1)}%"></i></div>${sub(about)}`);
}

// The main window saves both logs at most once a minute; a 'storage' event redraws these.
function week() {
  const name = 'This week in music';
  if (!extraOn('listenOn')) return small(name, '', sub('Listening history is off'));
  const r = recap(readLog('listenLog')?.days, readLog('listenSongs'), 'week');
  if (r.sec < 60) return small(name, '–', sub('Adds up as you listen'));
  return small(name, hours(r.sec), (r.artists[0] ? sub(`Mostly ${esc(r.artists[0].name)}`) : '') + (r.songs[0] ? `<span class="t-sub s-2">Top song: ${esc(r.songs[0].name)}</span>` : ''));
}

function games() {
  const name = 'Play time this week';
  if (!extraOn('playOn')) return small(name, '', sub('Play time is off'));
  const w = playWeek(readLog('playLog'), 2);
  if (w.sec < 60) return small(name, '–', sub('Nothing played yet'));
  return small(name, hours(w.sec), `<div class="s-rows">${w.games.map((g) => `<div><span>${esc(g.name)}</span><b>${hoursText(g.sec)}</b></div>`).join('')}</div>`);
}

/** Each panel's contents, from { day, sys }. */
export const DRAW = { today, pc, focus, recap: week, play: games };
