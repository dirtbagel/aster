// My page: the big player at the top, then cards you pick from the other
// pages. Edit shows a handle to drag each card, an × to remove it, and a
// panel listing every card you can add. The choice is kept in localStorage
// ('myCards'). Cards read the same data their own pages use; nothing here
// fetches on its own except through those pages' code.

import SunCalc from 'suncalc';
import { ago } from './ago.js';
import { esc, readJson, setText, statusLine } from './util.js';
import { page } from './state.js';
import { flip } from './motion.js';
import { ensurePlace, iconFor, weatherCheck, weatherNow, wxOf, wxStatus, wxSvg } from './weather.js';
import { dialRow, gb, mbps, ms, onSys, pct, sysUpdate, uptime } from './pcstats.js';
import { coverFor, gameNow, launch, launcherShown } from './launcher.js';
import { newsEnsure, newsState, open as openStory, picture } from './news-data.js';
import { heatHtml } from './listening.js';
import { recapHtml } from './listen-recap.js';
import { playCardHtml } from './playtime.js';
import { dailyCardHtml } from './daily.js';
import { skyCardHtml } from './sky-alerts.js';
import { fillPluginCard, isPluginCard, pluginWantsWeather, syncPluginCards } from './plugin-cards.js';
import './plugins.css';
import { applyLayout, layoutBar, resetLayout } from './mypage-layout.js';
import { clockCard, openDeskClock } from './desk-clock.js';
import { clock, day, issPass, moonName, nextFullMoon, until, worldGet, worldPlace, km } from './world-data.js';
import { daylight } from './daylight.js';
import { moonSvg } from './moon-svg.js';

// Every card: which page it comes from, its name, whether it spans both columns.
const CARDS = {
  'wx-now': { page: 'weather', group: 'Weather', name: 'Now' },
  'wx-hours': { page: 'weather', group: 'Weather', name: 'Next hours', wide: true },
  'wx-days': { page: 'weather', group: 'Weather', name: '5 days', wide: true },
  'pc-rings': { page: 'pc', group: 'PC stats', name: 'CPU and GPU' },
  'pc-net': { page: 'pc', group: 'PC stats', name: 'Network' },
  'pc-drive': { page: 'pc', group: 'PC stats', name: 'Memory and drive' },
  'game-last': { page: 'launcher', group: 'Launcher', name: 'Last played', wide: true },
  'game-time': { page: 'launcher', group: 'Launcher', name: 'Play time', async: async () => playCardHtml(head) },
  'news-top': { page: 'news', group: 'News', name: 'Top story', wide: true },
  'news-list': { page: 'news', group: 'News', name: 'Headlines', wide: true },
  'world-moon': { page: 'world', group: 'World', name: 'Moon' },
  'world-iss': { page: 'world', group: 'World', name: 'Space station' },
  'world-launch': { page: 'world', group: 'World', name: 'Next launch' },
  'world-quakes': { page: 'world', group: 'World', name: 'Earthquakes', wide: true },
  'world-planes': { page: 'world', group: 'World', name: 'Planes overhead' },
  'world-sun': { page: 'world', group: 'World', name: 'Daylight', wide: true },
  'sky-tonight': { page: 'world', group: 'World', name: 'Sky tonight', async: () => skyCardHtml(head) },
  'day-today': { page: 'weather', group: 'Today', name: 'Morning card', wide: true, async: () => dailyCardHtml(head) },
  'music-heat': { page: 'music', group: 'Music', name: 'Listening heat map', wide: true, async: async () => head('When you listen', 'Music') + heatHtml() },
  'music-recap': { page: 'music', group: 'Music', name: 'Listening recap', wide: true, async: async () => recapHtml() },
  // A live clock that draws itself (desk-clock.js); a click opens the desk clock.
  clock: { page: 'music', group: 'Today', name: 'Clock', mount: clockCard, open: openDeskClock },
};
const DEFAULT = ['wx-now', 'pc-rings', 'world-moon', 'world-launch', 'news-top', 'game-last'];

const saved = readJson('myCards');
let cards = (Array.isArray(saved) ? saved : DEFAULT).filter((id) => CARDS[id] || isPluginCard(id));
const save = () => localStorage.setItem('myCards', JSON.stringify(cards));
// Sizes (1.2): Small 1×1, Wide 2×1, Tall 1×2, Large 2×2 on a four-column grid (two
// in a narrow window). Cards from before keep their look: full-width ones become
// Wide, the rest Small.
const SIZES = [['S', 'Small'], ['W', 'Wide'], ['T', 'Tall'], ['L', 'Large']];
let sizes = readJson('myCardSizes');
if (!sizes || typeof sizes !== 'object') sizes = {};
const sizeOf = (id) => (SIZES.some(([k]) => k === sizes[id]) ? sizes[id] : CARDS[id]?.wide ? 'W' : 'S');
const saveSizes = () => localStorage.setItem('myCardSizes', JSON.stringify(sizes));
let editing = false;
const go = (to) => window.dispatchEvent(new CustomEvent('aster:go', { detail: to }));
const isShown = () => page === 'mine';
let lastSys = null;

const box = document.querySelector('.pg-mine');
const grid = box.querySelector('.mp-grid');
const sheet = box.querySelector('.mp-sheet');
const editBtn = box.querySelector('.mp-edit');
const opts = layoutBar({ changed: () => requestAnimationFrame(placeGlow), reset });
box.querySelector('.nt-head').after(opts);
applyLayout();
/** Everything on My page back to how it came. */
function reset() {
  resetLayout();
  sizes = {};
  localStorage.removeItem('myCardSizes');
  setCards([...DEFAULT]);
  for (const id of DEFAULT) load(id);
  requestAnimationFrame(placeGlow);
}

/** What the cards need while My page is open (pages.js asks for these by name: `wants` and the kind). */
export const wantsSys = () => cards.some((id) => id.startsWith('pc-'));
export const wantsWeather = () => cards.some((id) => id.startsWith('wx-') || id === 'day-today' || pluginWantsWeather(id));

// ---------- Card contents ----------
const head = (title, src) => `<div class="mp-h"><span class="mp-t">${esc(title)}</span><span class="mp-src">${esc(src ?? '')}</span></div>`;
const wait = (t = 'Loading…') => `<p class="mp-wait">${esc(t)}</p>`;
const r = (v) => Math.round(Number(v));
const retry = (act) => `<button type="button" class="st-btn" data-act="${act}">Try again</button>`;
/** A card whose data is out of date: the last data dimmed, then the status line. */
const stale = (body, kind, text, act) => `<div class="st-stale">${body}</div>${statusLine(kind, text, act ? retry(act) : '')}`;

function weatherHtml(id) {
  const { wx, place, err } = weatherNow();
  const where = place?.name ?? '';
  const st = wxStatus();
  if (!wx) return head('Weather', where) + (err ? wait('Weather isn\'t available right now') + statusLine(st.kind, st.text, st.kind === 'setup' ? '' : retry('wx-retry')) : wait('Getting the weather…'));
  const body = weatherBody(id, wx, where);
  if (!err) return body;
  const i = body.indexOf('</div>') + 6; // keep the header bright
  return body.slice(0, i) + stale(body.slice(i), st.kind, st.text, 'wx-retry');
}
function weatherBody(id, wx, where) {
  const c = wx.current, d = wx.daily, h = wx.hourly;
  if (id === 'wx-now') {
    const now = head('Weather', where) + `<div class="mp-row"><span class="mp-big">${r(c.temperature_2m)}°</span>${wxSvg(iconFor(c.weather_code, c.is_day ?? 1), 40)}</div><span class="mp-s">${esc(wxOf(c.weather_code)[1])} · H ${r(d.temperature_2m_max[0])}° L ${r(d.temperature_2m_min[0])}°</span>`;
    const sz = sizeOf(id);
    if (sz === 'S') return now;
    // Wide: the next hours in a row. Tall: the next days as a list. Large: both.
    const nowKey = c.time.slice(0, 13);
    const start = Math.max(0, h.time.findIndex((t) => t.slice(0, 13) === nowKey));
    const hrs = [];
    for (let i = start + 1; i < start + 6 && i < h.time.length; i++) hrs.push(`<div class="mp-cell"><span class="mp-s">${esc(new Date(h.time[i]).toLocaleTimeString([], { hour: 'numeric' }))}</span>${wxSvg(iconFor(h.weather_code[i], h.is_day?.[i] ?? 1), 20)}<span class="mp-v">${r(h.temperature_2m[i])}°</span></div>`);
    const days = [1, 2, 3, 4].filter((i) => i < d.time.length).map((i) => `<div class="mp-drow"><span>${esc(i === 1 ? 'Tomorrow' : new Date(`${d.time[i]}T12:00`).toLocaleDateString([], { weekday: 'long' }))}</span>${wxSvg(iconFor(d.weather_code?.[i], 1), 18)}<b>${r(d.temperature_2m_max[i])}°</b><span class="mp-s">${r(d.temperature_2m_min[i])}°</span></div>`).join('');
    return now + (sz !== 'T' ? `<div class="mp-cells">${hrs.join('')}</div>` : '') + (sz !== 'W' ? `<div class="mp-days">${days}</div>` : '');
  }
  if (id === 'wx-hours') {
    const nowKey = c.time.slice(0, 13);
    const start = Math.max(0, h.time.findIndex((t) => t.slice(0, 13) === nowKey));
    const cells = [];
    for (let i = start; i < start + 6 && i < h.time.length; i++) {
      const label = i === start ? 'Now' : new Date(h.time[i]).toLocaleTimeString([], { hour: 'numeric' });
      cells.push(`<div class="mp-cell"><span class="mp-s">${esc(label)}</span>${wxSvg(iconFor(h.weather_code[i], h.is_day?.[i] ?? 1), 20)}<span class="mp-v">${r(i === start ? c.temperature_2m : h.temperature_2m[i])}°</span></div>`);
    }
    return head('Next hours', where) + `<div class="mp-cells">${cells.join('')}</div>`;
  }
  const rows = [1, 2, 3, 4, 5].filter((i) => i < d.time.length).map((i) => {
    const name = i === 1 ? 'Tomorrow' : new Date(`${d.time[i]}T12:00`).toLocaleDateString([], { weekday: 'short' });
    return `<div class="mp-cell"><span class="mp-s">${esc(name)}</span>${wxSvg(iconFor(d.weather_code?.[i], 1), 20)}<span class="mp-v">${r(d.temperature_2m_max[i])}°</span><span class="mp-s">${r(d.temperature_2m_min[i])}°</span></div>`;
  });
  return head('5 days', where) + `<div class="mp-cells">${rows.join('')}</div>`;
}

function pcHtml(id) {
  const s = lastSys;
  if (id === 'pc-net') {
    return head('Network', s?.ping != null ? `Ping ${ms(s.ping)} ms` : '') + (s
      ? `<div class="mp-pair"><div><span class="mp-v2" data-v="down">${mbps(s.down)}</span><span class="mp-s">Mbps down</span></div><div><span class="mp-v2" data-v="up">${mbps(s.up)}</span><span class="mp-s">Mbps up</span></div></div>`
      : wait('Waiting for readings…'));
  }
  return head(id === 'pc-rings' ? 'PC stats' : 'Memory and drive', pcSrc(id)) + '<div class="dials mp-dials"></div>';
}
const pcSrc = (id) => (id === 'pc-rings' ? uptime(lastSys?.uptimeS) : (lastSys?.driveFreeGb != null ? `${gb(lastSys.driveFreeGb)} GB free` : ''));
/** New readings: change the numbers in place (rebuilding every second would flicker and cost more). */
function updatePc(el, id) {
  if (id === 'pc-net') {
    const s = lastSys;
    const down = el.querySelector('[data-v="down"]');
    if (!s || !down) return fillCard(el, id);
    setText(down, mbps(s.down));
    setText(el.querySelector('[data-v="up"]'), mbps(s.up));
    setText(el.querySelector('.mp-src'), s.ping != null ? `Ping ${ms(s.ping)} ms` : '');
    return;
  }
  if (!el.querySelector('.mp-dials')) return fillCard(el, id);
  fillDials(el, id);
  setText(el.querySelector('.mp-src'), pcSrc(id));
  if (id === 'pc-rings') gpuNote(el);
}
// Some PCs don't report graphics card use to Windows: say so rather than show a dash.
function gpuNote(el) {
  const missing = Boolean(lastSys) && lastSys.gpu == null;
  const note = el.querySelector('.st-line');
  if (missing && !note) el.insertAdjacentHTML('beforeend', statusLine('setup', "This PC doesn't report GPU use"));
  else if (!missing && note) note.remove();
}
function fillDials(el, id) {
  const s = lastSys;
  const dials = el.querySelector('.mp-dials');
  if (!dials) return;
  // Temperatures under the rings when this PC reports them (1.2)
  const x = s?.sensors;
  const t = (v) => (v == null ? undefined : v);
  dialRow(dials, id === 'pc-rings'
    ? [{ label: 'CPU', value: pct(s?.cpu), pct: s?.cpu, temp: t(x?.cpuTemp) }, { label: 'GPU', value: pct(s?.gpu), pct: s?.gpu, temp: t(x?.gpuTemp) }]
    : [{ label: 'Memory', value: pct(s?.ram), pct: s?.ram }, { label: 'Drive', value: pct(s?.drive), pct: s?.drive, temp: t(x?.drives?.find((d) => d.system)?.temp) }]);
}

function gameHtml() {
  const g = gameNow();
  if (!g.name) return head('Last played', 'Launcher') + wait('No game played yet');
  return head(g.live ? 'Playing now' : 'Last played', 'Launcher') + `<div class="mp-row mp-game"><span class="mp-cover"></span><span class="mp-col"><span class="mp-name">${esc(g.name)}</span><span class="mp-s">${esc([g.dur, g.since].filter(Boolean).join(' · '))}</span></span>${g.g && !g.live ? '<button type="button" class="mp-play">Play</button>' : ''}</div>`;
}

function newsHtml(id) {
  const { stories, fetchedAt, failed, offline } = newsState();
  if (!stories.length) {
    return head(id === 'news-top' ? 'Top story' : 'Headlines', 'News') + (fetchedAt && failed.length
      ? wait('The news feeds didn\'t load') + statusLine(offline ? 'offline' : 'down', offline ? 'Offline' : `${failed[0]} isn't answering`, retry('news-retry'))
      : wait(fetchedAt ? 'No stories right now' : 'Getting the news…'));
  }
  if (id === 'news-top') {
    const st = stories.slice(0, 6).find((s) => s.image) ?? stories[0];
    return head('Top story', `${st.source}${st.publishedMs ? ` · ${ago(st.publishedMs)}` : ''}`) + `<button type="button" class="mp-story" data-i="${stories.indexOf(st)}"><span class="mp-thumb"></span><span class="mp-hl">${esc(st.title)}</span></button>`;
  }
  return head('Headlines', 'News') + stories.slice(0, 4).map((st) => `<button type="button" class="mp-line" data-i="${stories.indexOf(st)}"><span class="mp-hl2">${esc(st.title)}</span><span class="mp-s">${esc(st.source)}</span></button>`).join('');
}

// World cards need the network; they fill in when the data arrives.
async function worldHtml(id) {
  const now = new Date();
  if (id === 'world-moon') {
    const p = worldPlace() ?? await ensurePlace().catch(() => null);
    const ill = SunCalc.getMoonIllumination(now);
    const mt = p ? SunCalc.getMoonTimes(now, p.lat, p.lon) : {};
    const when = mt.rise && mt.rise > now ? `rises ${clock(mt.rise)}` : mt.set && mt.set > now ? `sets ${clock(mt.set)}` : `full ${day(nextFullMoon(now))}`;
    return head('Moon', 'Sky') + `<div class="mp-row mp-start"><svg class="mp-moon" viewBox="-24 -24 48 48" aria-hidden="true">${moonSvg(0, 0, 22, ill.phase, ill.fraction)}</svg><span class="mp-col"><span class="mp-name">${esc(moonName(ill.phase))}</span><span class="mp-s">${Math.round(ill.fraction * 100)}% lit · ${esc(when)}</span></span></div>`;
  }
  if (id === 'world-sun') {
    const p = worldPlace() ?? await ensurePlace();
    const html = daylight(now, SunCalc.getTimes(now, p.lat, p.lon));
    // The Sky view's bar, without its own card around it
    return head('Daylight today', 'Sky') + (html ? html.replace(/^<div class="wd-card wd-day">\s*<div class="wd-ch">[\s\S]*?<\/div>/, '<div class="wd-day mp-day">') : wait('No sunrise or sunset here today'));
  }
  if (id === 'world-iss') {
    const t = await worldGet('iss');
    const p = worldPlace();
    const pass = t.data && p ? await issPass(t.data, p.lat, p.lon) : null;
    return head('Space station', 'Sky') + (pass
      ? `<span class="mp-big2">${esc(clock(pass.start))}</span><span class="mp-s">${Math.max(1, Math.round((pass.end - pass.start) / 60_000))} min, up to ${Math.round(pass.peak)}° high${pass.dark ? ', in the dark' : ''}</span>`
      : wait(t.err ?? 'No pass in the next day'));
  }
  if (id === 'world-launch') {
    const l = await worldGet('launches');
    const n = (l.data?.results ?? []).find((x) => Date.parse(x.net) > Date.now() - 3_600_000);
    return head('Next launch', 'Launches') + (n
      ? `<span class="mp-big2">${esc(until(Date.parse(n.net)))}</span><span class="mp-s">${esc(n.name ?? '')}</span>`
      : wait(l.err ?? 'No launches listed'));
  }
  if (id === 'world-quakes') {
    const q = await worldGet('quakes');
    const rows = (q.data?.features ?? []).slice(0, 3).map((f) => `<div class="mp-qrow"><span class="mp-mag">${(f.properties.mag ?? 0).toFixed(1)}</span><span class="mp-col"><span class="mp-hl2">${esc(f.properties.place ?? 'Unknown place')}</span><span class="mp-s">${esc(ago(f.properties.time))}</span></span></div>`).join('');
    return head('Earthquakes', '4.5 and stronger') + (rows || wait(q.err ?? 'None reported'));
  }
  // Planes overhead: how many, and the nearest.
  const pl = await worldGet('planes');
  const p = worldPlace();
  const list = (pl.data?.ac ?? pl.data?.aircraft ?? []).filter((a) => typeof a.lat === 'number' && a.alt_baro !== 'ground' && p && km(p.lat, p.lon, a.lat, a.lon) <= 100);
  const near = list.map((a) => ({ a, d: km(p.lat, p.lon, a.lat, a.lon) })).sort((x, y) => x.d - y.d)[0];
  return head('Planes overhead', 'Within 60 miles') + (pl.data
    ? `<span class="mp-big2">${list.length}</span><span class="mp-s">${near ? `Nearest: ${esc((near.a.flight ?? '').trim() || near.a.r || 'unknown')}, ${Math.round(near.d * 0.621)} mi` : 'None right now'}</span>`
    : wait(pl.err ?? 'Loading…'));
}

// ---------- Drawing ----------
function html(id) {
  if (id.startsWith('wx-')) return weatherHtml(id);
  if (id.startsWith('pc-')) return pcHtml(id);
  if (id === 'game-last') return gameHtml();
  if (id.startsWith('news-')) return newsHtml(id);
  return head(CARDS[id].name, '') + wait();
}

function fillCard(el, id) {
  const sz = sizeOf(id);
  const plug = CARDS[id].plugin;
  const picker = `<span class="mp-sizes" role="radiogroup" aria-label="Size of ${esc(CARDS[id].name)}">${SIZES.map(([k, n]) => `<button type="button" class="mp-sz" role="radio" aria-checked="${k === sz}" data-size="${k}" title="${n}">${k}</button>`).join('')}</span>`;
  const tools = editing ? `<div class="mp-tools">${picker}<span class="mp-grip" aria-hidden="true">⋮⋮</span><button type="button" class="mp-x" aria-label="Remove ${esc(CARDS[id].name)}" title="Remove">×</button></div>` : '';
  if (plug) return fillPluginCard(el, id, sz, tools);
  if (CARDS[id].mount) return CARDS[id].mount(el, tools);
  if (id.startsWith('world-') || CARDS[id].async) {
    if (!el.innerHTML) el.innerHTML = head(CARDS[id].name, '') + wait();
    (CARDS[id].async ?? worldHtml)(id).then((h) => { if (el.isConnected && el.dataset.card === id) { el.innerHTML = tools + h; } })
      .catch(() => { if (el.isConnected && el.dataset.card === id) el.innerHTML = tools + head(CARDS[id].name, '') + wait("Couldn't load this right now") + statusLine('offline', 'Offline · Aster tries again by itself'); });
    if (tools && !el.querySelector('.mp-tools')) el.insertAdjacentHTML('afterbegin', tools);
    return;
  }
  const oldCover = id === 'game-last' ? el.querySelector('.mp-cover img') : null;
  el.innerHTML = tools + html(id);
  if (oldCover) el.querySelector('.mp-cover')?.replaceChildren(oldCover);
  if (id.startsWith('pc-')) { fillDials(el, id); if (id === 'pc-rings') gpuNote(el); }
  if (id === 'news-top') {
    const st = newsState().stories[Number(el.querySelector('.mp-story')?.dataset.i)];
    const slot = el.querySelector('.mp-thumb');
    if (slot) picture(slot, st?.image).then((shown) => { if (!shown) slot.remove(); });
  }
  if (id === 'game-last') {
    const g = gameNow().g;
    const slot = el.querySelector('.mp-cover');
    if (g && slot) coverFor(g).then((c) => { if (!c || !slot.isConnected || slot.querySelector('img')?.src === c.url) return; const img = document.createElement('img'); img.src = c.url; img.alt = ''; slot.replaceChildren(img); });
  }
}

function render() {
  syncPluginCards(CARDS);
  box.classList.toggle('editing', editing);
  setText(editBtn.querySelector('span'), editing ? 'Done' : 'Edit');
  editBtn.setAttribute('aria-label', editing ? 'Done editing My page' : 'Edit My page');
  editBtn.classList.toggle('on', editing);
  sheet.hidden = opts.hidden = !editing;
  requestAnimationFrame(placeGlow);
  const els = cards.filter((id) => CARDS[id]).map((id) => { // plugin cards of a plugin that is off or gone wait here
    const el = document.createElement('section');
    el.className = `mp-card sz-${sizeOf(id)}`;
    el.dataset.card = id;
    if (id === justAdded) el.classList.add('mp-new');
    if (!editing) el.tabIndex = 0; // Tab reaches each card; Enter opens its page
    fillCard(el, id);
    return el;
  });
  grid.replaceChildren(...els);
  sortable?.option('disabled', !editing);
  if (!cards.length) grid.innerHTML = '<p class="mp-empty">No cards yet. Choose Edit to add some.</p>';
  if (editing) renderSheet();
  if (justAdded) grid.querySelector('.mp-new')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  justAdded = null;
}
let justAdded = null; // the card just added, which grows in

/** Redraw only the cards of one kind (new data arrived). */
function refresh(prefix) {
  if (!isShown() || dragging) return;
  for (const el of grid.querySelectorAll('.mp-card')) if (el.dataset.card.startsWith(prefix)) fillCard(el, el.dataset.card);
}

function renderSheet() {
  syncPluginCards(CARDS);
  const groups = [...new Set(Object.values(CARDS).map((c) => c.group))];
  sheet.querySelector('.mp-chips').innerHTML = groups.map((g) => `<div class="mp-group"><span class="mp-s">${esc(g)}</span><div class="mp-chiprow">${
    Object.entries(CARDS).filter(([, c]) => c.group === g).map(([id, c]) => {
      const on = cards.includes(id);
      return `<button type="button" class="mp-chip${on ? ' on' : ''}" data-card="${id}" aria-pressed="${on}">${on ? '✓' : '+'} ${esc(c.name)}</button>`;
    }).join('')}</div></div>`).join('');
}

// ---------- Editing ----------
function setCards(next) {
  cards = next;
  save();
  flip(grid, (el) => el.dataset.card, render);
  sysUpdate();
  weatherCheck();
}
editBtn.onclick = () => {
  editing = !editing;
  render();
  if (editing) makeSortable().catch((e) => console.error('sorting', e));
};
sheet.addEventListener('click', (e) => {
  const b = e.target.closest('.mp-chip');
  if (!b) return;
  const id = b.dataset.card;
  if (!cards.includes(id)) justAdded = id;
  setCards(cards.includes(id) ? cards.filter((c) => c !== id) : [...cards, id]);
  sheet.querySelector(`.mp-chip[data-card="${id}"]`)?.focus({ preventScroll: true });
  if (!cards.includes(id)) return;
  load(id);
});
grid.addEventListener('click', (e) => {
  const card = e.target.closest('.mp-card');
  if (!card) return;
  const id = card.dataset.card;
  const szb = e.target.closest('.mp-sz');
  if (szb) {
    sizes[id] = szb.dataset.size;
    saveSizes();
    card.className = `mp-card sz-${sizes[id]}`;
    fillCard(card, id);
    card.querySelector(`.mp-sz[data-size="${sizes[id]}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (e.target.closest('.mp-x')) {
    // Shrink away, then go
    card.classList.add('mp-out');
    setTimeout(() => setCards(cards.filter((c) => c !== id)), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180);
    return;
  }
  if (editing) return;
  if (e.target.closest('[data-act]')) return; // Try again: handled by its page
  if (e.target.closest('.mp-play')) { const g = gameNow().g; if (g) launch(g); return; }
  const story = e.target.closest('[data-i]');
  if (story) { const st = newsState().stories[Number(story.dataset.i)]; if (st) openStory(st); return; }
  if (CARDS[id].open) CARDS[id].open(); else go(CARDS[id].page);
});
grid.addEventListener('keydown', (e) => {
  if (editing || (e.key !== 'Enter' && e.key !== ' ') || !e.target.classList?.contains('mp-card')) return;
  e.preventDefault();
  e.stopPropagation();
  const c = CARDS[e.target.dataset.card];
  if (c.open) c.open(); else go(c.page);
});
// Drag a card (any part of it while editing) to move it. SortableJS with its
// pointer-based fallback: it doesn't rely on the WebView's HTML drag and drop,
// and the other cards slide out of the way. It loads the first time you edit.
let dragging = false;
let sortable = null;
async function makeSortable() {
  const { default: Sortable } = await import('sortablejs');
  sortable ??= Sortable.create(grid, { ...SORTING, disabled: !editing });
}
const SORTING = {
  forceFallback: true,
  fallbackTolerance: 4,
  animation: 200,
  easing: 'cubic-bezier(.2,.7,.2,1)',
  draggable: '.mp-card',
  filter: '.mp-x, .mp-sz',
  preventOnFilter: false,
  ghostClass: 'mp-ghost',
  chosenClass: 'mp-chosen',
  dragClass: 'mp-drag',
  // Cards trade places only once the pointer is well over them, so the layout doesn't twitch
  swapThreshold: 0.65,
  scrollSensitivity: 80,
  onStart: () => { dragging = true; grid.classList.add('sorting'); },
  onEnd: (e) => {
    dragging = false;
    grid.classList.remove('sorting');
    if (e.oldIndex === e.newIndex) return;
    setCards([...grid.querySelectorAll('.mp-card')].map((c) => c.dataset.card).concat(cards.filter((c) => !CARDS[c])));
  },
};

// ---------- Data ----------
// Ask each page's code for fresh data the cards need.
function load(id) {
  if (id.startsWith('wx-') || id === 'day-today') weatherCheck();
  else if (id.startsWith('news-')) newsEnsure();
  else if (id === 'game-last') launcherShown();
}
window.addEventListener('aster:weather', () => { refresh('wx-'); refresh('day-'); });
window.addEventListener('aster:plugins', () => { if (isShown() && !dragging) render(); });
window.addEventListener('aster:news', () => refresh('news-'));
window.addEventListener('aster:game', () => refresh('game-'));
window.addEventListener('aster:listen', () => refresh('music-'));
window.addEventListener('aster:playtime', () => refresh('game-time'));
window.addEventListener('aster:first-song', () => refresh('day-today'));
let sysTick = 0;
onSys((s) => {
  lastSys = s;
  // Readings come every second; update the cards at most every 2 seconds.
  const t = Date.now();
  if (t - sysTick < 2000 && s) return;
  sysTick = t;
  if (!isShown() || dragging) return;
  for (const el of grid.querySelectorAll('.mp-card')) if (el.dataset.card.startsWith('pc-')) updatePc(el, el.dataset.card);
});

// The album light sits behind the cover (styles/pages.css reads --mp-gx/--mp-gy).
const app = document.getElementById('app');
function placeGlow() {
  if (!isShown()) return;
  const t = box.querySelector('.np-thumb');
  if (!t) return;
  const r = t.getBoundingClientRect();
  app.style.setProperty('--mp-gx', `${Math.round(r.left + r.width / 2)}px`);
  app.style.setProperty('--mp-gy', `${Math.round(r.top + r.height / 2)}px`);
}
window.addEventListener('resize', () => requestAnimationFrame(placeGlow));
box.closest('.pages')?.addEventListener('scroll', () => requestAnimationFrame(placeGlow), { passive: true });

/** pages.js: My page has been opened. */
export function shown() {
  requestAnimationFrame(placeGlow);
  setTimeout(placeGlow, 500); // again once the page's fade-up has settled
  for (const id of new Set(cards.map((c) => (c.startsWith('wx-') ? 'wx-' : c.startsWith('news-') ? 'news-' : c)))) load(id);
  render();
}
// While open: world cards and the clock-based ones refresh every minute.
setInterval(() => {
  if (!isShown() || document.hidden || editing) return;
  refresh('world-');
  refresh('sky-');
  refresh('game-');
  refresh('music-recap');
  refresh('day-'); // the date and the sun times (the forecast itself refreshes it when it changes)
}, 60_000);
