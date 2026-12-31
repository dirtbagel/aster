// The Listening recap card on My page (1.5): this week or this month in music.
// Minutes listened, the busiest day, and the top songs, artists and albums,
// from the listening history kept on this PC (listening.js). The This week /
// This month switch is remembered in localStorage ('recapSpan').

import { esc } from './util.js';
import { listenData, listenOn } from './listening.js';
import { hrs, recap } from './stats.js';
import './recap.css';

const recapSpan = () => (localStorage.getItem('recapSpan') === 'month' ? 'month' : 'week');

const dayName = (k, span) => new Date(`${k}T12:00`).toLocaleDateString([], span === 'week' ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });

function list(title, rows) {
  if (!rows.length) return '';
  return `<div class="lr-col"><span class="lr-h">${esc(title)}</span><ol class="lr-list">${rows.map((r) => `<li title="${esc(`${r.name}${r.by ? ` · ${r.by}` : ''} · ${hrs(r.sec)}`)}"><span class="lr-n">${esc(r.name)}</span>${r.by ? `<span class="lr-by">${esc(r.by)}</span>` : ''}<span class="lr-m">${esc(hrs(r.sec))}</span></li>`).join('')}</ol></div>`;
}

/** The card's contents. */
export function recapHtml() {
  const span = recapSpan();
  const sw = `<span class="lr-sw" role="radiogroup" aria-label="Recap covers">${[['week', 'This week', 'Week'], ['month', 'This month', 'Month']].map(([k, n, short]) => `<button type="button" class="lr-b" role="radio" aria-checked="${k === span}" aria-label="${n}" data-act="recap" data-span="${k}"><span class="lr-long">${n}</span><span class="lr-short">${short}</span></button>`).join('')}</span>`;
  const top = `<div class="mp-h"><span class="mp-t">Listening recap</span>${sw}</div>`;
  if (!listenOn()) return `${top}<p class="mp-wait">Listening history is off (Settings › Music › Listening history).</p>`;
  const { days, songs } = listenData();
  const r = recap(days, songs, span);
  const when = span === 'week' ? 'this week' : 'this month';
  const sum = r.sec >= 60
    ? `<span class="mp-big2">${esc(hrs(r.sec))}</span><span class="mp-s">${esc(when)}${r.busy ? ` · busiest ${esc(dayName(r.busy.day, span))} (${esc(hrs(r.busy.sec))})` : ''}</span>`
    : '';
  if (r.songSec < 60) return `${top}${sum}<p class="mp-wait">This fills in as you listen in a music app, such as Spotify, Apple Music or TIDAL.</p>`;
  return `${top}${sum}<div class="lr-cols">${list('Songs', r.songs)}${list('Artists', r.artists)}${list('Albums', r.albums)}</div>`;
}

// The switch: the card is redrawn through the same event as the heat map.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.lr-b[data-span]');
  if (!b || b.getAttribute('aria-checked') === 'true') return;
  localStorage.setItem('recapSpan', b.dataset.span);
  window.dispatchEvent(new Event('aster:listen'));
  requestAnimationFrame(() => document.querySelector(`.lr-b[data-span="${b.dataset.span}"]`)?.focus({ preventScroll: true }));
});
