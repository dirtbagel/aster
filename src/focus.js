// Focus timer: a small button by the clock. While it runs, a soft light rises
// from the bottom of the window and fills as the time runs out.
// Cheap by design: the readout updates once a second, the glow steps every
// 2 s (one transform on one gradient layer). Hidden, it only waits for the end.

import './focus.css';
import { toast } from './util.js';
import { play } from './sounds.js';
import { isGaming } from './launcher.js';

const KEY = 'focus';            // { end, total, left? } — left is set while paused
const PRESETS = [15, 25, 45, 60];
const GLOW_STEP_MS = 2000;

let glowOn = localStorage.getItem('focusGlow') !== '0';
let chime = localStorage.getItem('focusChime') !== '0';
let defMin = PRESETS.includes(Number(localStorage.getItem('focusLen'))) ? Number(localStorage.getItem('focusLen')) : 25;

let state = null;               // { end, total, left }
try { state = JSON.parse(localStorage.getItem(KEY)); } catch { state = null; }
if (!state || !(state.total > 0)) state = null;

let btn, label, pop, glow, timer = 0, lastGlow = 0;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const save = () => (state ? localStorage.setItem(KEY, JSON.stringify(state)) : localStorage.removeItem(KEY));
const leftMs = () => (!state ? 0 : state.left != null ? state.left : Math.max(0, state.end - Date.now()));
const paused = () => Boolean(state && state.left != null);
export const focusRunning = () => Boolean(state && !paused());
const fmt = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function focusStart(min = defMin) {
  min = Math.max(1, Math.min(600, Math.round(Number(min) || defMin)));
  state = { end: Date.now() + min * 60_000, total: min * 60_000, left: null };
  save();
  play('tap');
  closePop();
  update(true);
}
function pause() {
  if (!focusRunning()) return;
  state.left = leftMs();
  save(); play('tap'); update(true);
}
function resume() {
  if (!paused()) return;
  state.end = Date.now() + state.left;
  state.left = null;
  save(); play('tap'); update(true);
}
function reset() {
  state = null;
  save(); play('tap'); update(true);
}
/** Start with the default length, or pause and resume. */
export function focusToggle() {
  if (!state) focusStart(defMin);
  else if (paused()) resume();
  else pause();
}

function finish() {
  state = null;
  save();
  const away = document.hidden;
  play('done', { force: chime, hidden: chime });
  toast('Focus time is up');
  // Nobody saw that one: say it again when Aster is back on screen.
  if (away) document.addEventListener('visibilitychange', () => toast('Focus time is up'), { once: true });
  btn?.classList.remove('on');
  if (glow && glowOn && !calm.matches && !document.hidden) {
    glow.style.transform = 'scaleY(1)';
    glow.classList.add('done');
    setTimeout(() => { glow.classList.remove('done'); glow.style.transform = 'scaleY(0)'; }, 3200);
  } else if (glow) glow.style.transform = 'scaleY(0)';
  update(true);
}

function update(force = false) {
  clearTimeout(timer);
  if (!btn) return;
  if (state && !paused() && leftMs() <= 0) { finish(); return; }
  const running = focusRunning();
  btn.classList.toggle('on', Boolean(state));
  btn.classList.toggle('paused', paused());
  const t = state ? fmt(leftMs()) : '';
  if (label.textContent !== t) label.textContent = t;
  btn.setAttribute('aria-label', state ? `Focus timer, ${t} left${paused() ? ', paused' : ''}` : 'Focus timer');
  btn.title = btn.getAttribute('aria-label');
  // The glow: filled by the share of time already gone, stepped every 2 s.
  const now = Date.now();
  if (glow && !glow.classList.contains('done') && (force || now - lastGlow >= GLOW_STEP_MS)) {
    lastGlow = now;
    const show = state && glowOn;
    const k = show ? Math.min(1, 1 - leftMs() / state.total) : 0;
    glow.classList.toggle('show', Boolean(show));
    glow.classList.toggle('quiet', isGaming());
    glow.style.transform = `scaleY(${k.toFixed(3)})`;
  }
  if (!pop.hidden) renderPop();
  if (running) timer = setTimeout(update, document.hidden ? leftMs() + 20 : 1000 - (leftMs() % 1000 || 0) + 20);
}

// ---------- Popover ----------
function renderPop() {
  const has = Boolean(state);
  const t = has ? fmt(leftMs()) : `${defMin}:00`;
  const head = pop.querySelector('.fc-time');
  if (head && head.textContent !== t) head.textContent = t;
  if (pop.dataset.mode === (has ? (paused() ? 'paused' : 'run') : 'idle')) return;
  pop.dataset.mode = has ? (paused() ? 'paused' : 'run') : 'idle';
  pop.innerHTML = `<div class="fc-head"><span class="fc-t">Focus</span><span class="fc-time">${t}</span></div>
    ${has ? '' : `<div class="fc-presets" role="group" aria-label="Length">${PRESETS.map((m) => `<button type="button" class="fc-pre" data-min="${m}">${m} min</button>`).join('')}</div>
    <label class="fc-custom"><span>Custom</span><input type="number" min="1" max="600" step="1" inputmode="numeric" placeholder="${defMin}" aria-label="Custom minutes"><span>min</span></label>`}
    <div class="fc-actions">
      ${has ? `<button type="button" class="fc-btn fc-reset">Reset</button><button type="button" class="fc-btn fc-main fc-pause">${paused() ? 'Resume' : 'Pause'}</button>`
        : '<button type="button" class="fc-btn fc-main fc-start">Start</button>'}
    </div>`;
  pop.querySelectorAll('.fc-pre').forEach((b) => { b.onclick = () => focusStart(Number(b.dataset.min)); });
  const input = pop.querySelector('input');
  if (input) input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') focusStart(input.value || defMin); if (e.key === 'Escape') closePop(true); });
  pop.querySelector('.fc-start')?.addEventListener('click', () => focusStart(input?.value || defMin));
  pop.querySelector('.fc-pause')?.addEventListener('click', () => (paused() ? resume() : pause()));
  pop.querySelector('.fc-reset')?.addEventListener('click', reset);
}
function openPop() {
  pop.dataset.mode = '';
  renderPop();
  pop.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  play('open');
  (pop.querySelector('.fc-pre, .fc-main'))?.focus({ preventScroll: true });
}
function closePop(refocus = false) {
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  btn.setAttribute('aria-expanded', 'false');
  play('close');
  if (refocus) btn.focus();
}

export function initFocus({ mount }) {
  const wrap = document.createElement('span');
  wrap.className = 'fc-wrap';
  wrap.innerHTML = `<button type="button" class="win-btn fc-btn-top" aria-haspopup="dialog" aria-expanded="false" aria-label="Focus timer" title="Focus timer">
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/></svg>
      <span class="fc-left"></span></button>
    <div class="fc-pop" role="dialog" aria-label="Focus timer" hidden></div>`;
  btn = wrap.querySelector('button');
  label = wrap.querySelector('.fc-left');
  pop = wrap.querySelector('.fc-pop');
  const clock = mount.querySelector('#clock');
  mount.insertBefore(wrap, clock ?? mount.firstChild);

  glow = document.createElement('div');
  glow.className = 'fc-glow';
  glow.setAttribute('aria-hidden', 'true');
  (document.querySelector('.ambient') ?? document.getElementById('app')).append(glow);

  btn.onclick = () => (pop.hidden ? openPop() : closePop());
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePop(true); } });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !e.target.closest('.fc-wrap')) closePop(); });
  document.addEventListener('visibilitychange', () => update(true));
  window.addEventListener('aster:game', () => update(true));
  update(true);
}

// ---------- Settings ----------
export function focusSettingsRows({ sw, choice }) {
  return [
    sw('Focus glow', () => glowOn, (on) => { glowOn = on; localStorage.setItem('focusGlow', on ? '1' : '0'); update(true); }),
    choice('Default minutes', PRESETS.map((m) => [String(m), String(m)]), () => String(defMin), (k) => { defMin = Number(k); localStorage.setItem('focusLen', k); if (pop && !pop.hidden) { pop.dataset.mode = ''; renderPop(); } }),
    sw('Chime when done', () => chime, (on) => { chime = on; localStorage.setItem('focusChime', on ? '1' : '0'); }),
  ];
}
