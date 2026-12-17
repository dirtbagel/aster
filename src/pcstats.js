// PC stats: uptime, CPU, GPU, memory and drive rings, a network graph.

import { invoke } from '@tauri-apps/api/core';
import { setAttr, setText } from './util.js';

// ---------- Rings ----------
// A 270° ring filled in teal, the value in the middle, a name and a detail line below.
export function dialRow(container, items) {
  if (container.children.length !== items.length) {
    container.replaceChildren(...items.map(() => {
      const d = document.createElement('div');
      d.className = 'dial';
      d.innerHTML = '<div class="ring-wrap"><div class="ring"></div><span class="dial-v"></span></div><span class="dial-l"></span><span class="dial-s"></span>';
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
// The last 60 readings (one a second) of download and upload speed.
const SPAN = 60;
let hist = [];
function line(vals, top, w, h) {
  const step = w / (SPAN - 1);
  const x0 = w - (vals.length - 1) * step;
  return vals.map((v, i) => `${i ? 'L' : 'M'}${(x0 + i * step).toFixed(1)} ${(h - (Math.min(v ?? 0, top) / top) * h).toFixed(1)}`).join('');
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
  setAttr(svg.querySelector('.g-fill'), 'd', d ? `${d}L${w} ${h}L${(w - (hist.length - 1) * (w / (SPAN - 1))).toFixed(1)} ${h}Z` : '');
  setAttr(svg.querySelector('.g-up'), 'd', hist.length > 1 ? line(up, top, w, h) : '');
  setText(document.querySelector('.pc-peak'), hist.length ? `Peak ${mbps(top / 1.1)} Mbps` : '');
}

function renderSys(s) {
  const drivePct = s?.drive;
  dialRowAll('pc', [
    { label: 'CPU', value: pct(s?.cpu), pct: s?.cpu, sub: 'Processor' },
    { label: 'GPU', value: pct(s?.gpu), pct: s?.gpu, sub: s?.vramTotalGb ? `${of(s.vramUsedGb, s.vramTotalGb)} video` : 'Graphics', title: 'Graphics card, and its video memory in use' },
    { label: 'Memory', value: pct(s?.ram), pct: s?.ram, sub: of(s?.ramUsedGb, s?.ramTotalGb) },
    { label: 'Drive', value: pct(drivePct), pct: drivePct, sub: s?.driveFreeGb == null ? '' : `${gb(s.driveFreeGb)} GB free`, title: 'Space used on the drive Windows is on' },
  ]);
  setText(document.querySelector('.pc-up'), uptime(s?.uptimeS));
  const nums = { down: mbps(s?.down), up: mbps(s?.up), ping: ms(s?.ping), jitter: ms(s?.jitter) };
  for (const [k, v] of Object.entries(nums)) setText(document.querySelector(`.pc-n[data-n="${k}"] .pc-nv`), v);
  if (!s) hist = [];
  else hist = [...hist.slice(1 - SPAN), { down: s.down, up: s.up, cpu: s.cpu, gpu: s.gpu }];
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
function dialRowAll(name, items) {
  for (const c of document.querySelectorAll(`[data-dials="${name}"]`)) dialRow(c, items);
}
renderSys(null);

// main.js says when the PC readings are on screen.
let shown = () => false;
export function sysShownWhen(fn) { shown = fn; }

let sysOn = false;
export function sysUpdate() {
  const want = shown() && !document.hidden;
  if (want === sysOn) return;
  sysOn = want;
  invoke('sys_enable', { on: want }).catch(console.error);
  if (!want) { renderSys(null); for (const f of sysFns) f(null); }
}
document.addEventListener('visibilitychange', sysUpdate);

// Readings reported by Aster's background worker (sys.rs).
// Others that show readings too (My page).
const sysFns = new Set();
export const onSys = (fn) => sysFns.add(fn);
export function showSys(s) { if (sysOn) { renderSys(s); for (const f of sysFns) f(s); } }
