// The phone's Weather and PC stats pages, drawn from what the PC already has: the forecast it
// fetched for its own Weather page, and the readings it takes for PC stats (the PC reads its
// sensors only while a phone or its own window shows them).
import { dataPage, empty } from './data-page.js';
import { iconFor, wxOf, wxSvg } from '../wx-icons.js';
import { esc } from '../util.js';

const r = (v) => Math.round(Number(v));
const hour = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric' });
const dayName = (iso, i) => (i === 0 ? 'Today' : new Date(`${iso}T12:00`).toLocaleDateString([], { weekday: 'short' }));
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60_000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };

// ---------- Weather ----------
function weather(box, d) {
  const wx = d?.wx;
  if (!wx?.current) {
    box.innerHTML = d?.kind === 'setup'
      ? empty('weather', 'No place set on the PC', 'Choose your town in Aster on your PC (Weather), and it shows here too.')
      : empty('weather', 'No forecast yet', 'Open Weather in Aster on your PC once, and the forecast shows here too.');
    return;
  }
  const c = wx.current;
  const [, name] = wxOf(c.weather_code);
  const now = Date.now();
  const h = wx.hourly ?? {};
  const hours = (h.time ?? []).map((t, i) => [t, i]).filter(([t]) => Date.parse(t) > now - 3600_000).slice(0, 12)
    .map(([t, i]) => `<div class="wx-h"><span>${i === 0 ? 'Now' : esc(hour(t))}</span>${wxSvg(iconFor(h.weather_code[i], h.is_day?.[i]), 22)}<b>${r(h.temperature_2m[i])}°</b>${h.precipitation_probability?.[i] ? `<em>${r(h.precipitation_probability[i])}%</em>` : '<em></em>'}</div>`).join('');
  const dd = wx.daily ?? {};
  const lo = Math.min(...(dd.temperature_2m_min ?? [0])), hi = Math.max(...(dd.temperature_2m_max ?? [1]));
  const span = Math.max(1, hi - lo);
  const days = (dd.time ?? []).slice(0, 6).map((t, i) => {
    const a = ((dd.temperature_2m_min[i] - lo) / span) * 100, w = ((dd.temperature_2m_max[i] - dd.temperature_2m_min[i]) / span) * 100;
    return `<div class="wx-d"><span class="wx-dn">${esc(dayName(t, i))}</span>${wxSvg(iconFor(dd.weather_code?.[i], 1), 20)}<span class="wx-lo">${r(dd.temperature_2m_min[i])}°</span><span class="wx-bar"><i style="margin-left:${a.toFixed(1)}%;width:${Math.max(4, w).toFixed(1)}%"></i></span><span class="wx-hi">${r(dd.temperature_2m_max[i])}°</span></div>`;
  }).join('');
  box.innerHTML = `
    <section class="p-card wx-now">
      <div class="wx-big">${wxSvg(iconFor(c.weather_code, c.is_day), 64)}<span class="wx-temp">${r(c.temperature_2m)}°</span></div>
      <div class="wx-say"><b>${esc(name)}</b><span>${esc(d.place || '')}</span></div>
      <div class="wx-facts"><span>Feels like <b>${r(c.apparent_temperature)}°</b></span><span>Humidity <b>${r(c.relative_humidity_2m)}%</b></span><span>Wind <b>${r(c.wind_speed_10m)} mph</b></span></div>
    </section>
    ${hours ? `<section class="p-card"><h3 class="p-card-h">Next hours</h3><div class="wx-hours">${hours}</div></section>` : ''}
    ${days ? `<section class="p-card"><h3 class="p-card-h">Next days</h3><div class="wx-days">${days}</div></section>` : ''}
    <p class="p-foot">Forecast from MET Norway, fetched by your PC ${esc(ago(d.at || now))}.</p>`;
}

export const weatherPage = dataPage({ id: 'weather', title: 'Weather', icon: 'weather', inBar: true, what: 'weather', every: 60_000, render: weather });

// ---------- PC stats ----------
const n1 = (v) => (v == null ? '–' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
const pct = (v) => (v == null ? '–' : `${Math.round(v)}%`);
const gb = (used, total) => (total ? `${n1(used)} of ${n1(total)} GB` : '');
function up(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
const dial = (label, v, sub) => `<div class="pc-dial" style="--v:${Math.max(0, Math.min(100, v ?? 0)).toFixed(1)}"><div class="pc-ring"><b>${pct(v)}</b></div><span class="pc-dl">${esc(label)}</span>${sub ? `<span class="pc-sub">${esc(sub)}</span>` : ''}</div>`;
const row = (k, v) => (v && v !== '–' ? `<div class="p-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>` : '');
const deg = (t) => (typeof t === 'number' ? `${Math.round(t)}°C` : '');

function pcstats(box, s) {
  if (!s) { box.innerHTML = empty('pc', 'Reading your PC…', 'The first numbers arrive in a moment.'); return; }
  const t = s.sensors ?? {};
  box.innerHTML = `
    <section class="p-card pc-top">${dial('CPU', s.cpu, deg(t.cpuTemp) || (s.cpuGhz ? `${s.cpuGhz.toFixed(1)} GHz` : ''))}${dial('GPU', s.gpu, deg(t.gpuTemp))}${dial('Memory', s.ram, gb(s.ramUsedGb, s.ramTotalGb))}</section>
    <section class="p-card"><h3 class="p-card-h">Network</h3>
      <div class="pc-net"><div><span>Down</span><b>${n1(s.down)}</b><em>Mbps</em></div><div><span>Up</span><b>${n1(s.up)}</b><em>Mbps</em></div><div><span>Ping</span><b>${s.ping == null ? '–' : Math.round(s.ping)}</b><em>ms</em></div></div>
    </section>
    <section class="p-card"><h3 class="p-card-h">This PC</h3>
      ${row('Processor', s.cpuName)}${row('Graphics', s.gpuName)}${row('Graphics memory', s.vramTotalGb ? gb(s.vramUsedGb, s.vramTotalGb) : '')}
      ${row('Drive', s.driveTotalGb ? `${n1(s.driveFreeGb)} GB free of ${n1(s.driveTotalGb)}` : '')}${row('Drive busy', s.diskBusy == null ? '' : pct(s.diskBusy))}
      ${row('CPU power', typeof t.cpuPower === 'number' ? `${Math.round(t.cpuPower)} W` : '')}${row('GPU power', typeof t.gpuPower === 'number' ? `${Math.round(t.gpuPower)} W` : '')}
      ${row('Apps running', s.processes ? String(s.processes) : '')}${row('On for', s.uptimeS ? up(s.uptimeS) : '')}
    </section>`;
}

export const pcPage = dataPage({ id: 'pc', title: 'PC stats', icon: 'pc', inBar: true, what: 'pcstats', every: 2000, render: pcstats });
