// Settings rows for two 1.2 features:
// - Pages and dashboard › Dashboard: its layout, what's in it, keep on top.
// - PC stats: the PC sensors add-on (PawnIO), the hot warning, °F or °C, and
//   where the ping goes.
// Plus the hot warning itself: a notice when the CPU or GPU stays above 90 °C
// (194 °F) for a minute while readings are on.

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LAYOUTS, PANELS, dashLayout, dashOnTop, dashPanels, fmtTemp, pluginPanels, setDashLayout, setDashOnTop, tempUnit, toggleDashPanel } from './dashcfg.js';
import { dashOpen, toggleDash } from './dashboard.js';
import { extra, registerExtra } from './extras.js';
import { notice } from './notice.js';
import { esc, toast } from './util.js';
import { play } from './sounds.js';

registerExtra({ key: 'hotWarn', label: 'Warn when it runs hot', def: true,
  hint: () => `A notice when the CPU or GPU stays above ${fmtTemp(90)} for a minute, while PC stats or the dashboard is open` });

// ---------- Dashboard ----------
export function dashSettingsRows({ sw, choice, action, signal }) {
  const layout = choice('Layout', Object.entries(LAYOUTS).map(([k, v]) => [k, v.label]), () => dashLayout(), setDashLayout);
  layout.dataset.desc = 'Compact fits the player and 2 panels, Wide 3, Two rows 6. Desk clock makes it one big clock, for a second screen or the bedside.';
  const top = sw('Keep the dashboard on top', () => dashOnTop(), (on) => setDashOnTop(on));
  // The panels, as chips in two groups; the ones that don't fit the layout say so.
  const chips = document.createElement('div');
  chips.className = 'set-chips';
  const paintChips = () => {
    const cap = LAYOUTS[dashLayout()].cap, picked = dashPanels(), all = [...PANELS, ...pluginPanels()];
    chips.hidden = !cap; // the Desk clock has no panels
    chips.innerHTML = [['day', 'Your day'], ['pc', 'Your PC'], ['plugins', 'Plugins']].filter(([g]) => all.some((p) => p.group === g)).map(([g, name]) => `<div class="set-chip-g"><span class="set-chip-h">${name}</span>${all.filter((p) => p.group === g).map((p) => {
      const i = picked.indexOf(p.id), on = i >= 0, fits = on && i < cap;
      return `<button type="button" class="set-chip${fits ? ' fits' : ''}" aria-pressed="${on}" data-panel="${p.id}">${esc(p.label)}${on && !fits ? ' <small>(doesn’t fit)</small>' : ''}</button>`;
    }).join('')}</div>`).join('');
  };
  chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-panel]');
    if (!b) return;
    toggleDashPanel(b.dataset.panel);
    play('tap');
    paintChips();
  });
  paintChips();
  chips.sync = paintChips;
  window.addEventListener('aster:plugins', () => { if (chips.isConnected) paintChips(); }, { signal });
  const openRow = action('The dashboard', () => (dashOpen() ? 'Close it' : 'Open it'), () => toggleDash(), 'The player and the panels you pick in a small window. Press M, or use the button by the pin. Right-click it to change what’s in it.');
  return [openRow, layout, chips, top];
}

// ---------- PC stats ----------
export function pcSettingsGroups(group, { sw, choice, action, signal }, extraRows) {
  // The add-on: its state comes from Windows, so the row fills in a moment later.
  const addon = action('PC sensors add-on', '…', () => {}, 'Shows the CPU’s temperature and power. It’s PawnIO, a small signed driver (pawnio.eu), and a small Aster service that only reads the sensors, so Aster never needs to run as administrator. Adding it downloads about 3 MB.');
  const btn = addon.querySelector('.set-btn');
  btn.disabled = true;
  // Adding, finishing (PawnIO there, the service not), starting or updating are all one step: Windows asks once.
  const fix = action('Start the sensor service', 'Start', () => run(true),
    'Aster’s sensor service isn’t answering. Setting it up again starts it. Windows asks for permission once.');
  fix.hidden = true;
  const fixBtn = fix.querySelector('.set-btn');
  const run = async (add) => {
    btn.disabled = true;
    fixBtn.disabled = true;
    btn.textContent = add ? 'Setting up…' : 'Removing…';
    if (add) fixBtn.textContent = 'Setting up…';
    try {
      await invoke('sensors_addon', { add });
      toast(add ? 'PC sensors add-on ready' : 'PC sensors add-on removed');
    } catch (e) { toast(String(e)); }
    fixBtn.disabled = false;
    state();
  };
  let addonState = '';
  window.addEventListener('aster:sensors', (e) => { if (e.detail !== addonState) { addonState = e.detail; state(); } }, { signal });
  const state = async () => {
    let s;
    // Without an answer the button can't act, but it shouldn't sit on "Setting up…".
    try { s = await invoke('sensors_info'); } catch { btn.textContent = 'Not available'; return; }
    btn.disabled = false;
    btn.textContent = s.installed ? 'Remove' : s.pawnio ? 'Set up' : 'Add';
    btn.onclick = () => run(!s.installed);
    if (!s.installed && !s.bundled) { btn.disabled = true; btn.title = 'This copy of Aster came without its setup.'; }
    // PawnIO there but no service: the Set up button above does it. Installed but
    // not answering, or older than this copy's: this row starts or updates it.
    const needs = s.installed && ['off', 'update'].includes(addonState) ? addonState : '';
    fix.hidden = !needs || !s.bundled;
    const lab = fix.querySelector(':scope > span');
    if (lab?.firstChild) lab.firstChild.nodeValue = needs === 'update' ? 'Update the sensor service' : 'Start the sensor service';
    const sub = fix.querySelector('.set-desc');
    if (sub) {
      sub.textContent = needs === 'update' ? 'This copy of Aster comes with a newer sensor service. Windows asks for permission once.'
        : 'Aster’s sensor service isn’t answering. Setting it up again starts it. Windows asks for permission once.';
    }
    fixBtn.textContent = needs === 'update' ? 'Update' : 'Start';
  };
  state();
  const unit = choice('Temperatures in', [['f', '°F'], ['c', '°C']], () => tempUnit(), (k) => {
    localStorage.setItem('tempUnit', k);
    window.dispatchEvent(new StorageEvent('storage', { key: 'tempUnit' }));
  });
  // Ping address
  const ping = document.createElement('div');
  ping.className = 'choice-row set-action';
  ping.dataset.desc = 'Where the ping and jitter on PC stats and in the dashboard are measured to. An address like 1.1.1.1.';
  ping.append(Object.assign(document.createElement('span'), { textContent: 'Ping address' }));
  const input = document.createElement('input');
  input.className = 'set-input set-ping';
  input.spellcheck = false;
  input.value = localStorage.getItem('pingTo') || '1.1.1.1';
  input.setAttribute('aria-label', 'Ping address');
  input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') input.blur(); };
  input.onchange = async () => {
    const v = input.value.trim() || '1.1.1.1';
    try {
      await invoke('ping_target', { addr: v });
      localStorage.setItem('pingTo', v);
      input.value = v;
    } catch (e) { toast(String(e)); input.value = localStorage.getItem('pingTo') || '1.1.1.1'; }
  };
  ping.append(input);
  return [
    group('Sensors', [addon, fix, ...extraRows('hotWarn'), unit], 'Without the add-on, PC stats still shows load, memory, drives and network, the GPU’s temperature, NVIDIA cards’ clocks, power and fan, and drive temperatures.'),
    group('Network', [ping]),
  ];
}

// The saved ping address goes to the stats worker when Aster starts.
const savedPing = localStorage.getItem('pingTo');
if (savedPing) invoke('ping_target', { addr: savedPing }).catch(() => {});

// ---------- Running hot ----------
const since = { cpu: 0, gpu: 0 };
const warned = { cpu: 0, gpu: 0 };
listen('sys', (e) => {
  if (!extra('hotWarn')) return;
  const x = e.payload?.sensors;
  const now = Date.now();
  for (const [k, name] of [['cpu', 'CPU'], ['gpu', 'GPU']]) {
    const t = x?.[`${k}Temp`];
    if (t == null || t < 90) { since[k] = 0; continue; }
    if (!since[k]) since[k] = now;
    // A minute above 90 °C, then at most once every 15 minutes
    if (now - since[k] >= 60_000 && now - warned[k] >= 15 * 60_000) {
      warned[k] = now;
      notice({ id: `hot-${k}`, kind: 'sun', label: 'PC stats', title: `Your ${name} is running hot`, lines: [`${fmtTemp(t)} for over a minute`], ms: 15_000 });
    }
  }
}).catch(() => {});
