// The phone's World page, from what the PC already fetched for its own: the news, the sky tonight,
// the Earth (earthquakes and storms), rocket launches and planes overhead. The news brings headlines
// and summaries only (no pictures or links, which would make the phone reach the internet).
import { dataPage, empty } from './data-page.js';
import { moonSvg } from '../moon-svg.js';
import { esc } from '../util.js';

const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

// ---------- News ----------
let topic = '';
let stories = [];
function newsList(box, list) {
  stories = Array.isArray(list) ? list : stories;
  if (!stories.length) { box.innerHTML = empty('news', 'No headlines yet', 'Open World in Aster on your PC once, and the headlines show here too.'); return; }
  const topics = [...new Set(stories.map((s) => s.topic).filter(Boolean))];
  if (topic && !topics.includes(topic)) topic = '';
  const shown = stories.filter((s) => !topic || s.topic === topic);
  box.innerHTML = `${topics.length > 1 ? `<div class="p-chips" role="group" aria-label="Topics">${['', ...topics].map((t) => `<button type="button" class="p-chip${t === topic ? ' on' : ''}" data-topic="${esc(t)}" aria-pressed="${t === topic}">${esc(t || 'All')}</button>`).join('')}</div>` : ''}
    <div class="nw-list">${shown.map((s, i) => `<details class="p-card nw-item"${i === 0 && !topic ? ' open' : ''}><summary><b>${esc(s.title)}</b><span>${esc([s.source, s.topic, s.publishedMs ? ago(s.publishedMs) : ''].filter(Boolean).join(' · '))}</span></summary>${s.summary ? `<p>${esc(s.summary)}</p>` : ''}</details>`).join('')}</div>
    <p class="p-foot">Read the whole story in Aster on your PC.</p>`;
}
document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-topic]');
  if (!c) return;
  topic = c.dataset.topic;
  newsList(c.closest('.p-content'), null);
});
// ---------- World ----------
const VIEWS = [['news', 'News'], ['sky', 'Sky'], ['earth', 'Earth'], ['launches', 'Launches'], ['overhead', 'Overhead']];
let view = 'news';
const row = (k, v, sub = '') => `<div class="p-row"><span>${esc(k)}</span><b>${esc(v)}</b>${sub ? `<em>${esc(sub)}</em>` : ''}</div>`;
const noPlace = () => empty('world', 'No place set on the PC', 'Choose your town in Aster on your PC, and World shows here too.');

function sky(d) {
  if (!d) return noPlace();
  const m = d.moon;
  return `<section class="p-card wd-moon"><svg viewBox="-24 -24 48 48" width="84" height="84" aria-hidden="true">${moonSvg(0, 0, 22, m.phase, m.lit / 100)}</svg>
      <div><b>${esc(m.name)}</b><span>${m.lit}% lit</span>${d.fullMoon ? `<span>Next full moon ${esc(d.fullMoon)}</span>` : ''}</div></section>
    <section class="p-card"><h3 class="p-card-h">The sun and the moon${d.place ? ` · ${esc(d.place)}` : ''}</h3>${row('Sunrise', d.sunrise)}${row('Sunset', d.sunset)}${row('Moonrise', d.moon.rise)}${row('Moonset', d.moon.set)}</section>
    <section class="p-card"><h3 class="p-card-h">Space station</h3>${d.station
    ? `${row('Next pass', d.station.when, d.station.in)}${row('Highest', `${d.station.peak}°`, d.station.dark ? 'Easy to see' : 'In daylight')}`
    : '<p class="p-muted">No pass over you in the next day or so.</p>'}</section>`;
}
function earth(d) {
  if (!d) return noPlace();
  const q = d.quakes.length ? d.quakes.map((x) => `<div class="wd-q"><b class="wd-mag" style="--m:${Math.min(1, Math.max(0, (x.mag - 4) / 4)).toFixed(2)}">${x.mag.toFixed(1)}</b><span>${esc(x.place)}</span><em>${esc(x.ago)}</em></div>`).join('') : `<p class="p-muted">${d.noQuakes ? 'Earthquakes couldn’t be loaded.' : 'No big earthquakes just now.'}</p>`;
  const s = d.storms.length ? d.storms.map((x) => row(x.name, x.mph ? `${x.mph} mph` : '')).join('') : `<p class="p-muted">${d.noStorms ? 'Storms couldn’t be loaded.' : 'No named storms just now.'}</p>`;
  return `<section class="p-card"><h3 class="p-card-h">Earthquakes</h3>${q}</section><section class="p-card"><h3 class="p-card-h">Storms</h3>${s}</section>${d.err ? `<p class="p-foot">${esc(d.err)}</p>` : ''}`;
}
function launches(d) {
  if (!d) return noPlace();
  if (!d.list.length) return empty('world', 'No launches listed', d.err || 'The launch list shows here when your PC has it.');
  return `<div class="wd-launch">${d.list.map((l) => `<section class="p-card"><b>${esc(l.name)}</b><span>${esc(l.by)}</span><div class="wd-when"><em>${esc(l.when)}</em><strong>${esc(l.in)}</strong>${l.status ? `<i>${esc(l.status)}</i>` : ''}</div></section>`).join('')}</div>`;
}
function overhead(d) {
  if (!d) return noPlace();
  const R = 100; // km at the edge of the radar
  const dots = d.planes.map((p) => {
    const x = (p.x / R) * 46, y = (-p.y / R) * 46;
    return Math.hypot(x, y) > 47 ? '' : `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${Number(p.track) || 0})"><path d="M0 -2.6 L1.8 2.2 L0 1.2 L-1.8 2.2 Z"/></g>`;
  }).join('');
  return `<section class="p-card wd-radar"><svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="46"/><circle r="31"/><circle r="15.5"/><path d="M-46 0H46M0 -46V46"/><g class="wd-dots">${dots}</g><circle class="wd-you" r="1.6"/></svg><span>${d.planes.length ? `${d.planes.length} within 100 km` : 'Nothing overhead just now'}</span></section>
    ${d.planes.length ? `<section class="p-card">${d.planes.slice(0, 12).map((p) => row(p.call || 'Unknown', p.ft ? `${p.ft.toLocaleString()} ft` : '', `${p.miles} mi${p.type ? ` · ${p.type}` : ''}`)).join('')}</section>` : ''}
    ${d.err ? `<p class="p-foot">${esc(d.err)}</p>` : ''}`;
}
const DRAW = { sky, earth, launches, overhead };

export const worldPage = dataPage({
  id: 'world', title: 'World', icon: 'world', what: () => (view === 'news' ? 'news' : 'world'), args: () => ({ kind: view }), every: 60_000,
  render: (box, d) => { if (view === 'news') newsList(box, d); else box.innerHTML = DRAW[view](d); },
  head(h, again) {
    h.innerHTML = `<div class="p-tabs" role="tablist">${VIEWS.map(([k, n]) => `<button type="button" role="tab" class="p-tab${k === view ? ' on' : ''}" data-view="${k}" aria-selected="${k === view}">${n}</button>`).join('')}</div>`;
    const pick = (v) => {
      if (v === view) return;
      view = v;
      for (const t of h.querySelectorAll('.p-tab')) { const on = t.dataset.view === view; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)); }
      again();
    };
    h.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) pick(b.dataset.view); });
    // A card on My page opens the view it came from.
    document.addEventListener('click', (e) => { const g = e.target.closest('[data-world]'); if (g) pick(g.dataset.world); }, true);
  },
});
