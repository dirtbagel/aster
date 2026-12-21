// The phone link's status light in the top bar, its small panel, and the big alert.
// - The light shows only while the switch is on: an outline phone while Aster Link is open and
//   no phone is connected, a filled one with the count when phones are, and a small "auto" mark
//   when one reconnected by itself. Hover names the phones; a click opens the panel with the
//   switch (it can only turn the link off here) and "Disconnect all and new codes".
// - The alert covers the whole window when the watchdog (src-tauri/src/link_watch.rs) found the
//   link running, its port open or its rule present while the switch was off. It shows even
//   during a game: data leaving Aster matters more than a quiet screen.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { errText, link, linkOff, linkReset, onLink } from './link.js';
import { openSettingsAt } from './settings.js';
import { el } from './dom.js';
import { toast, trapTab } from './util.js';
import { play } from './sounds.js';
import './link.css';

const PHONE = '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>';
const svg = (inner, size = 15, fill = 'none') => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// ---------- The light ----------
const wrap = mk('span', 'lk-wrap');
const light = mk('button', 'lk-light');
light.type = 'button';
light.setAttribute('aria-haspopup', 'dialog');
light.setAttribute('aria-expanded', 'false');
// The phone, how many are connected, and a small turning arrow when one came back by itself.
light.innerHTML = `${svg(PHONE)}<span class="lk-count" aria-hidden="true"></span>${svg('<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v4h-4"/>', 11).replace('<svg', '<svg class="lk-auto"')}`;
const panel = mk('div', 'lk-panel');
panel.setAttribute('role', 'dialog');
panel.setAttribute('aria-label', 'Phone link');
panel.dataset.tauriDragRegion = 'false';
panel.hidden = true;
wrap.append(light, panel);
wrap.hidden = true;
el.topRight.insertBefore(wrap, el.topRight.querySelector('.win-btns'));

const names = (list) => list.map((c) => `${c.name}${c.auto ? ' (reconnected by itself)' : ''}`).join(', ');
let shown = '';
function paint() {
  const conn = link.connected ?? [];
  const key = JSON.stringify([link.on, link.running, link.paused, conn]);
  if (key === shown) return;
  shown = key;
  wrap.hidden = !link.on;
  if (!link.on) { closePanel(); return; }
  const n = conn.length;
  light.classList.toggle('conn', n > 0);
  light.classList.toggle('auto', conn.some((c) => c.auto));
  light.classList.toggle('closed', !link.running);
  light.querySelector('.lk-count').textContent = n ? String(n) : '';
  light.querySelector('svg').setAttribute('fill', n > 0 ? 'currentColor' : 'none');
  light.querySelector('svg').style.fillOpacity = n > 0 ? '.35' : '';
  const title = !link.running ? (link.paused ? 'Phone link: closed while you play' : 'Phone link: starting')
    : n ? `Phone link: ${names(conn)}` : 'Phone link: open, no phone connected';
  light.title = title;
  light.setAttribute('aria-label', title);
  if (!panel.hidden) fillPanel();
}

function fillPanel() {
  const conn = link.connected ?? [];
  const head = mk('div', 'lk-p-head');
  head.append(mk('span', 'lk-p-t', 'Phone link'), mk('span', 'lk-p-s', !link.running ? (link.paused ? 'Closed while you play' : 'Starting…') : conn.length ? `${conn.length} connected` : 'Open, no phone connected'));
  const list = mk('ul', 'lk-p-list');
  for (const c of conn) {
    const li = mk('li', '', c.name);
    if (c.auto) li.append(mk('span', 'lk-p-auto', 'auto'));
    list.append(li);
  }
  const sw = mk('button', 'toggle-item lk-p-sw');
  sw.type = 'button';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', 'true');
  sw.innerHTML = '<span>Phone link</span><span class="switch" aria-hidden="true"></span>';
  sw.title = 'Turn it off. Only Settings › Network access can turn it on.';
  sw.onclick = async () => { closePanel(); play('off'); await linkOff(); };
  const reset = mk('button', 'set-btn lk-p-reset', 'Disconnect all and new codes');
  reset.type = 'button';
  reset.disabled = !link.running;
  reset.onclick = async () => { closePanel(); await linkReset(); };
  const more = mk('button', 'set-link lk-p-more', 'Network access settings');
  more.type = 'button';
  more.onclick = () => { closePanel(); openSettingsAt('network'); };
  panel.replaceChildren(head, ...(conn.length ? [list] : []), sw, reset, more);
}

function openPanel() {
  fillPanel();
  panel.hidden = false;
  light.setAttribute('aria-expanded', 'true');
  requestAnimationFrame(() => panel.querySelector('button')?.focus());
}
function closePanel() {
  if (panel.hidden) return;
  panel.hidden = true;
  light.setAttribute('aria-expanded', 'false');
}
light.onclick = () => (panel.hidden ? openPanel() : closePanel());
document.addEventListener('pointerdown', (e) => { if (!wrap.contains(e.target)) closePanel(); });
panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closePanel(); light.focus(); } });

// ---------- The alert ----------
const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', second: '2-digit' });
let current = null;

// What came of it so far. Windows' own question follows the alert, so this says what it will be about.
const outcome = (e) => (e.pending ? 'Windows will ask for permission to remove a firewall rule. Choose Yes to remove it.'
  : e.failed?.length ? e.failed.join(' ') : 'Aster stopped it straight away.');

function showAlert(entry) {
  current = entry;
  let box = document.querySelector('.lk-alert');
  if (!box) {
    box = mk('div', 'lk-alert');
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'lk-alert-t');
    box.setAttribute('aria-describedby', 'lk-alert-q');
    box.dataset.tauriDragRegion = 'false';
    trapTab(box);
    el.app.append(box);
  }
  const card = mk('div', 'lk-alert-card');
  const icon = mk('div', 'lk-alert-i');
  icon.innerHTML = svg('<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>', 34);
  const t = mk('h2', 'lk-alert-t', 'Data is able to leave Aster');
  t.id = 'lk-alert-t';
  const q = mk('p', 'lk-alert-q', 'Did you enable local network access?');
  q.id = 'lk-alert-q';
  const at = mk('p', 'lk-alert-at', `Found ${when(entry.at)}. ${outcome(entry)}`);
  at.setAttribute('aria-live', 'polite');
  const no = mk('button', 'pill-btn lk-alert-no', 'No, keep it off');
  no.type = 'button';
  const yes = mk('button', 'ghost-btn lk-alert-yes', 'Yes, it was me');
  yes.type = 'button';
  const btns = mk('div', 'lk-alert-b');
  btns.append(no, yes);
  no.onclick = () => { answer('no'); details(card); };
  yes.onclick = () => { answer('yes'); closeAlert(); openSettingsAt('network'); };
  card.append(icon, t, q, at, btns);
  box.replaceChildren(card);
  box.hidden = false;
  requestAnimationFrame(() => no.focus());
}

/** Windows answered (or the rule was removed on a second try): the open alert says so in place. */
function updateAlert(entry) {
  if (!current || current.at !== entry.at) return;
  current = entry;
  const card = document.querySelector('.lk-alert-card');
  if (card.querySelector('.lk-alert-l')) details(card);
  else card.querySelector('.lk-alert-at').textContent = `Found ${when(entry.at)}. ${outcome(entry)}`;
}

function details(card) {
  const e = current;
  const failed = e.failed ?? [];
  const t = mk('h2', 'lk-alert-t', e.pending ? 'Waiting for Windows' : failed.length ? 'Not finished yet' : link.on ? 'Stopped' : 'Kept off');
  t.id = 'lk-alert-t';
  const q = mk('p', 'lk-alert-q', `What Aster found, ${when(e.at)}:`);
  q.id = 'lk-alert-q';
  const list = mk('ul', 'lk-alert-l');
  for (const f of e.found) list.append(mk('li', '', f));
  for (const d of e.done) list.append(mk('li', 'done', d));
  for (const f of failed) list.append(mk('li', 'failed', f));
  if (e.pending) list.append(mk('li', 'failed', outcome(e)));
  const close = mk('button', 'pill-btn', 'Close');
  close.type = 'button';
  close.onclick = closeAlert;
  const log = mk('button', 'ghost-btn', 'Open the alert log');
  log.type = 'button';
  log.onclick = () => { closeAlert(); openSettingsAt('network', 'Alert log'); };
  const btns = mk('div', 'lk-alert-b');
  btns.append(close, log);
  if (!e.pending && link.ruleLeft) {
    const again = mk('button', 'ghost-btn', 'Remove the rule');
    again.type = 'button';
    again.onclick = async () => {
      again.disabled = true; // Windows is asking; the alert updates itself if it went
      try { await invoke('link_remove_rule'); } catch (err) { toast(errText(err)); }
      again.disabled = false;
    };
    btns.insertBefore(again, log);
  }
  const note = mk('p', 'lk-alert-at', 'If you didn’t do this, another program on this PC may have started it. A virus scan is a good idea.');
  card.replaceChildren(card.querySelector('.lk-alert-i'), t, q, list, note, btns);
  requestAnimationFrame(() => close.focus());
}

function answer(a) {
  if (current) invoke('link_answer', { at: current.at, answer: a }).catch(() => {});
}
function closeAlert() {
  const box = document.querySelector('.lk-alert');
  if (box) box.hidden = true;
  current = null;
}

/** Called once at start: the light follows the link, and alerts show as they come. */
export async function initLinkUi() {
  onLink(paint);
  paint();
  await listen('link-alert', (e) => showAlert(e.payload));
  await listen('link-alert-update', (e) => updateAlert(e.payload));
  // An alert from the start-up check may come before the window was listening.
  const waiting = ((await invoke('link_log').catch(() => [])) ?? []).find((x) => x.kind === 'alert' && !x.answer && Date.now() - x.at < 10 * 60_000);
  if (waiting) showAlert(waiting);
}
