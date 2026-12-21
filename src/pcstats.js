// PC stats: uptime, CPU, GPU, memory and drive rings, a network graph.

import { invoke } from '@tauri-apps/api/core';
import { esc, setAttr, setText, toast } from './util.js';
import { fmtTemp, heatOf } from './dashcfg.js';
import { isGaming } from './launcher.js';

// ---------- Rings ----------
// A 270° ring filled in teal, the value in the middle, a name and a detail line below.
export function dialRow(container, items) {
  if (container.children.length !== items.length) {
    container.replaceChildren(...items.map(() => {
      const d = document.createElement('div');
      d.className = 'dial';
      d.innerHTML = '<div class="ring-wrap"><div class="ring"></div><span class="dial-v"></span></div><span class="dial-l"></span><span class="dial-s"></span><span class="dial-t" hidden></span>';
      return d;
    }));
  }
  items.forEach((it, i) => {
    const d = container.children[i];
    const ring = d.querySelector('.ring');
    // Whole percent steps: finer changes can't be seen on the ring.
    const fill = String(Math.round(Math.max(0, Math.min(100, it.pct ?? 0))));
    if (ring.style.getPropertyValue('--fill') !== fill) ring.style.setProperty('--fill', fill);
    setText(d.querySelector('.dial-v'), it.value);
    setText(d.querySelector('.dial-l'), it.label);
    setText(d.querySelector('.dial-s'), it.sub ?? '');
    setAttr(d, 'title', it.title ?? '');
    // A temperature chip under the ring, when there is one to show (1.2)
    const t = d.querySelector('.dial-t');
    const tt = it.temp === undefined ? '' : it.temp == null ? (it.tempMiss ?? '') : fmtTemp(it.temp);
    setText(t, tt);
    t.hidden = !tt;
    const cls = `dial-t${it.temp == null ? ' miss' : ` t-${heatOf(it.temp)}`}`;
    if (t.className !== cls) t.className = cls;
    if (d.classList.contains('na') !== (it.pct == null)) d.classList.toggle('na', it.pct == null);
  });
}
export const pct = (v) => (v == null ? '–' : `${Math.round(v)}%`);
export const mbps = (v) => (v == null ? '–' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
export const ms = (v) => (v == null ? '–' : String(Math.round(v)));
export const gb = (v) => (v == null ? '–' : v >= 100 ? String(Math.round(v)) : v.toFixed(1));
const of = (used, total) => (total ? `${gb(used)} of ${gb(total)} GB` : '');

export function uptime(sec) {
  if (!sec) return '';
  const m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d) return `Up ${d} day${d === 1 ? '' : 's'} ${h % 24} h`;
  return h ? `Up ${h} h ${m % 60} m` : `Up ${m} m`;
}

// ---------- Network graph ----------
// The last 60 readings (one a second) of download and upload speed, and of CPU
// and GPU load. While Aster is on screen with another page open, a light history
// (those four numbers only) keeps coming, so the graphs are already full when you
// look. It stops while Aster is hidden or covered and while a game runs.
const SPAN = 60;
let hist = [];
const addPoint = (p) => { hist = [...hist.slice(1 - SPAN), { down: p.down, up: p.up, cpu: p.cpu, gpu: p.gpu }]; };
// A new graph fills from the left; once full, it scrolls.
function line(vals, top, w, h) {
  const step = w / (SPAN - 1);
  return vals.map((v, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)} ${(h - (Math.min(v ?? 0, top) / top) * h).toFixed(1)}`).join('');
}
function renderGraph() {
  const svg = document.querySelector('.pc-graph');
  if (!svg) return;
  const [w, h] = [600, 120];
  const down = hist.map((s) => s.down), up = hist.map((s) => s.up);
  // Scale to the busiest second, never below 1 Mbps so an idle line stays low.
  const top = Math.max(1, ...down.map((v) => v ?? 0), ...up.map((v) => v ?? 0)) * 1.1;
  const d = hist.length > 1 ? line(down, top, w, h) : '';
  setAttr(svg.querySelector('.g-down'), 'd', d);
  setAttr(svg.querySelector('.g-fill'), 'd', d ? `${d}L${((hist.length - 1) * (w / (SPAN - 1))).toFixed(1)} ${h}L0 ${h}Z` : '');
  setAttr(svg.querySelector('.g-up'), 'd', hist.length > 1 ? line(up, top, w, h) : '');
  setText(document.querySelector('.pc-peak'), hist.length ? `Peak ${mbps(top / 1.1)} Mbps` : '');
}

let lastAddon = '';
function renderSys(s) {
  const drivePct = s?.drive;
  const x = s?.sensors;
  const sysDrive = x?.drives?.find((d) => d.system);
  // The CPU's temperature needs the add-on (or a board that reports it to Windows)
  const cpuMiss = !x || x.cpuTemp != null ? '' : x.addon === 'none' ? 'Temp needs add-on' : x.addon === 'setup' ? 'Finish add-on setup' : x.addon === 'off' ? 'Sensor service off' : '';
  // Settings › PC stats offers to finish, start or update the add-on from this
  if (x && x.addon !== lastAddon) { lastAddon = x.addon; window.dispatchEvent(new CustomEvent('aster:sensors', { detail: x.addon })); }
  dialRowAll('pc', [
    { label: 'CPU', value: pct(s?.cpu), pct: s?.cpu, sub: 'Processor', temp: x ? x.cpuTemp ?? null : undefined, tempMiss: cpuMiss },
    { label: 'GPU', value: pct(s?.gpu), pct: s?.gpu, sub: s?.vramTotalGb ? `${of(s.vramUsedGb, s.vramTotalGb)} video` : 'Graphics', title: 'Graphics card, and its video memory in use', temp: x ? x.gpuTemp ?? null : undefined },
    { label: 'Memory', value: pct(s?.ram), pct: s?.ram, sub: of(s?.ramUsedGb, s?.ramTotalGb) },
    { label: 'Drive', value: pct(drivePct), pct: drivePct, sub: s?.driveFreeGb == null ? '' : `${gb(s.driveFreeGb)} GB free`, title: 'Space used on the drive Windows is on', temp: sysDrive ? sysDrive.temp : undefined },
  ]);
  renderSensors(x);
  setText(document.querySelector('.pc-up'), uptime(s?.uptimeS));
  const nums = { down: mbps(s?.down), up: mbps(s?.up), ping: ms(s?.ping), jitter: ms(s?.jitter) };
  for (const [k, v] of Object.entries(nums)) setText(document.querySelector(`.pc-n[data-n="${k}"] .pc-nv`), v);
  if (s) addPoint(s);
  renderGraph();
  // Load graph: CPU and GPU on a 0–100 scale
  const svg = document.querySelector('.pc-graph2');
  if (svg) {
    setAttr(svg.querySelector('.g-cpu'), 'd', hist.length > 1 ? line(hist.map((h) => h.cpu), 100, 600, 120) : '');
    setAttr(svg.querySelector('.g-gpu'), 'd', hist.length > 1 && hist.some((h) => h.gpu != null) ? line(hist.map((h) => h.gpu), 100, 600, 120) : '');
  }
  setText(document.querySelector('.pc-clock'), s?.cpuGhz ? `${s.cpuGhz.toFixed(2)} GHz${s.cores ? ` · ${s.cores} threads` : ''}` : '');
  // Disk activity
  setText(document.querySelector('.pc-busy'), s?.diskBusy == null ? '' : `${Math.round(s.diskBusy)}% busy`);
  const bar = document.querySelector('.pc-bar span');
  if (bar) bar.style.transform = `scaleX(${Math.min(1, (s?.diskBusy ?? 0) / 100)})`;
  const mb = (v) => (v == null ? '–' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
  setText(document.querySelector('.pc-n[data-n="read"] .pc-nv'), mb(s?.diskReadMb));
  setText(document.querySelector('.pc-n[data-n="write"] .pc-nv'), mb(s?.diskWriteMb));
  // Names and counts
  if (s?.cpuName) setText(document.querySelector('.f-cpu'), s.cpuName);
  if (s?.gpuName) setText(document.querySelector('.f-gpu'), s.gpuName);
  setText(document.querySelector('.pc-procs'), s?.processes ? `${s.processes} processes` : '');
}
// ---------- Temperatures, clocks, power and fan (1.2; sensors.rs) ----------
const fact = (k, v, cls = '') => `<dt>${esc(k)}</dt><dd${cls ? ` class="${cls}"` : ''}>${esc(v)}</dd>`;
let inviteNo = localStorage.getItem('pcInviteNo') === '1';
function renderSensors(x) {
  const tl = document.querySelector('.pc-tl'), pl = document.querySelector('.pc-pl');
  if (!tl || !pl) return;
  const temps = [];
  if (x) {
    temps.push(['Processor', x.cpuTemp != null ? fmtTemp(x.cpuTemp) : x.addon === 'none' ? 'Needs the add-on' : x.addon === 'setup' ? 'Finish setting up the add-on' : x.addon === 'off' ? 'Sensor service is off' : 'Not reported', x.cpuTemp != null ? `t-${heatOf(x.cpuTemp)}` : 'miss']);
    temps.push(['Graphics', x.gpuTemp != null ? fmtTemp(x.gpuTemp) : 'Not reported', x.gpuTemp != null ? `t-${heatOf(x.gpuTemp)}` : 'miss']);
    for (const d of x.drives ?? []) temps.push([d.system ? `${d.name} (Windows)` : d.name, fmtTemp(d.temp), `t-${heatOf(d.temp)}`]);
  }
  const html = temps.map(([k, v, c]) => fact(k, v, c)).join('');
  if (tl.innerHTML !== html) tl.innerHTML = html;
  const hot = temps.length ? Math.max(...[x?.cpuTemp, x?.gpuTemp].filter((v) => v != null)) : -Infinity;
  setText(document.querySelector('.pc-hot'), Number.isFinite(hot) && hot >= 80 ? 'Running warm' : '');
  const rows = [];
  if (x?.cpuPower != null) rows.push(['CPU power', `${Math.round(x.cpuPower)} W`]);
  if (x?.gpuClock != null) rows.push(['GPU clock', `${(x.gpuClock / 1000).toFixed(2)} GHz`]);
  if (x?.gpuMemClock != null) rows.push(['GPU memory clock', `${(x.gpuMemClock / 1000).toFixed(2)} GHz`]);
  if (x?.gpuPower != null) rows.push(['GPU power', `${Math.round(x.gpuPower)} W`]);
  if (x?.gpuFan != null) rows.push(['GPU fan', `${Math.round(x.gpuFan)}%`]);
  if (x && !rows.length) rows.push(['', ['ok', 'update'].includes(x.addon) ? 'Nothing more reported by this PC' : 'CPU power needs the PC sensors add-on. Clocks, power and fan show for NVIDIA cards.']);
  const ph = rows.map(([k, v]) => fact(k, v, k ? '' : 'miss')).join('');
  if (pl.innerHTML !== ph) pl.innerHTML = ph;
  document.querySelector('.pc-sense')?.toggleAttribute('hidden', !x);
  // The invitation: once, until you add it or say not now
  const inv = document.querySelector('.pc-invite');
  if (inv) inv.hidden = !x || x.addon !== 'none' || inviteNo;
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('.pc-inv-no')) {
    inviteNo = true;
    localStorage.setItem('pcInviteNo', '1');
    document.querySelector('.pc-invite').hidden = true;
  } else if (e.target.closest('.pc-inv-go')) {
    const b = e.target.closest('.pc-inv-go');
    b.disabled = true;
    b.textContent = 'Adding…';
    try { await invoke('sensors_addon', { add: true }); b.textContent = 'Added'; } catch (err) { b.textContent = 'Add PC sensors'; b.disabled = false; toast(String(err)); }
  }
});

function dialRowAll(name, items) {
  for (const c of document.querySelectorAll(`[data-dials="${name}"]`)) dialRow(c, items);
}
renderSys(null);

// main.js says when the PC readings are on screen.
let shown = () => false;
export function sysShownWhen(fn) { shown = fn; }

// main.js says when Aster is on screen (shown, not covered) for the light history.
let onScreen = () => false;
export function sysHistoryWhen(fn) { onScreen = fn; }

// A phone showing PC stats (link-calls.js) keeps the readings coming while Aster is out of sight.
let also = () => false;
export function sysAlsoWhen(fn) { also = fn; }

let sysOn = false, histOn = false;
export function sysUpdate() {
  const want = (shown() && !document.hidden) || also();
  const keep = !want && onScreen() && !document.hidden && !isGaming();
  if (keep !== histOn) {
    histOn = keep;
    invoke('sys_history', { on: keep }).catch(console.error);
  }
  // Nothing sampling: the next readings start a new graph rather than join an old one across a gap.
  if (!want && !keep) hist = [];
  if (want === sysOn) return;
  sysOn = want;
  invoke('sys_enable', { on: want }).catch(console.error);
  if (!want) { renderSys(null); for (const f of sysFns) f(null); }
}
document.addEventListener('visibilitychange', sysUpdate);
/** A light reading (CPU, GPU, network) from sys.rs, while only the history is kept. */
export function sysPoint(p) { if (histOn && !sysOn && p) addPoint(p); }

// Readings reported by Aster's background worker (sys.rs).
// Others that show readings too (My page).
const sysFns = new Set();
export const onSys = (fn) => sysFns.add(fn);
export function showSys(s) { if (sysOn) { renderSys(s); for (const f of sysFns) f(s); } }
