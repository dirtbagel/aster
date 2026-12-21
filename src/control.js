// Controllers (1.3): lets a Stream Deck plugin or similar tool on this PC run Aster's commands
// and watch what's playing. The connection itself lives in Rust and only listens on this PC;
// this file switches it, relays commands to runCommand, and sends status and cover while
// someone is watching. Off by default.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { COMMANDS, nowPlaying, onStatus, runCommand } from './commands.js';
import { toast } from './util.js';
import { play } from './sounds.js';
import './plugins.css';

let state = { on: false, port: null, connected: 0 };
let paired = []; // [{ id, name, pairedAt }]
let pairing = null; // { code, until } while a code is showing
let asking = null; // { id, name } while a Remove question is showing
let timer = 0;
let redraw = () => {};

// What controllers are watching: status and cover go out only while someone is subscribed.
let stopStatus = null;
let lastArt = '';
let lastStatus = '';
let lastCover = '';

const errText = (e) => (typeof e === 'string' ? e : e?.message || 'That didn\'t work just now.');

function pushStatus(s) {
  const j = JSON.stringify(s);
  if (j === lastStatus) return;
  lastStatus = j;
  invoke('control_status', { status: s }).catch(console.error);
}

// A 288 x 288 PNG of the cover, cropped square: sharp on a key, even on the larger Stream Deck models.
export function shrink(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = 288;
      c.height = 288;
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      if (!side) { resolve(''); return; }
      c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 288, 288);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

async function pushCover() {
  if (!stopStatus || !lastArt) return;
  const src = lastArt;
  const png = await shrink(src);
  if (!png || src !== lastArt || !stopStatus || png === lastCover) return;
  lastCover = png;
  invoke('control_cover', { dataUrl: png }).catch(console.error);
}

function subscribers(count) {
  if (count > 0 && !stopStatus) {
    lastStatus = '';
    lastCover = '';
    stopStatus = onStatus(pushStatus);
    pushStatus(nowPlaying());
    pushCover();
  } else if (count === 0 && stopStatus) {
    stopStatus();
    stopStatus = null;
  }
}

async function relay({ reqId, name, args }) {
  let result;
  if (name === '__list') result = { ok: true, data: COMMANDS };
  else result = await runCommand(name, args ?? {});
  invoke('control_reply', { reqId, result }).catch(console.error);
}

async function refreshPaired() {
  const list = await invoke('control_list').catch(() => paired);
  if (JSON.stringify(list) !== JSON.stringify(paired)) { paired = list; redraw(); }
}

async function enable(on) {
  try {
    state = await invoke('control_enable', { on });
    localStorage.setItem('controlOn', state.on ? '1' : '0');
  } catch (e) {
    toast(errText(e));
    localStorage.setItem('controlOn', '0');
    state = { ...state, on: false };
  }
  if (!state.on) { pairing = null; asking = null; }
  redraw();
}

/** Called once at start: wires events and brings the connection back if it was on. */
export async function initControl() {
  await listen('control-command', (e) => relay(e.payload));
  await listen('control-subscribers', (e) => subscribers(e.payload?.count ?? 0));
  await listen('control-state', (e) => { state = e.payload; redraw(); });
  await listen('control-paired', (e) => {
    pairing = null;
    toast(`${e.payload?.name || 'A controller'} is paired.`);
    refreshPaired();
    redraw();
  });
  await listen('art', (e) => { lastArt = e.payload?.dataUrl || ''; pushCover(); });
  if (localStorage.getItem('controlOn') === '1') await enable(true);
  else state = await invoke('control_state').catch(() => state);
}

const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const btn = (text, fn, label) => {
  const b = mk('button', 'set-btn', text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.onclick = fn;
  return b;
};
const action = (label, ...buttons) => {
  const r = mk('div', 'choice-row set-action');
  r.append(mk('span', 'set-lab', label));
  const t = mk('span', 'pl-btns');
  t.append(...buttons);
  r.append(t);
  return r;
};

function tick() {
  clearInterval(timer);
  timer = setInterval(() => {
    const n = document.querySelector('.ctl-code');
    const left = pairing ? Math.ceil((pairing.until - Date.now()) / 1000) : 0;
    if (!pairing || left <= 0) { clearInterval(timer); pairing = null; redraw(); return; }
    if (n) n.textContent = `${pairing.code}  ·  ${left}s`;
  }, 1000);
}

async function startPairing() {
  try {
    const r = await invoke('control_pair_start');
    pairing = { code: r.code, until: Date.now() + r.expiresInSecs * 1000 };
    tick();
  } catch (e) { toast(errText(e)); }
  redraw();
}

/** The "Stream Deck and other controllers" group for Settings › Keyboard. */
export function controlGroup(group, again) {
  redraw = again;
  const sw = mk('button', 'toggle-item');
  sw.type = 'button';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-checked', String(state.on));
  sw.dataset.desc = 'Controllers can press Aster\'s buttons and see what\'s playing. The connection stays on this PC.';
  sw.append(mk('span', '', 'Let controllers on this PC control Aster'), mk('span', 'switch'));
  sw.querySelector('.switch').setAttribute('aria-hidden', 'true');
  sw.onclick = async () => { await enable(!state.on); play(state.on ? 'on' : 'off'); };
  const rows = [sw];
  if (state.on) {
    const port = mk('div', 'choice-row set-value');
    port.append(mk('span', '', 'Connection'), mk('span', 'set-val', `${state.port ? `Port ${state.port}` : 'Starting…'}${state.connected ? `, ${state.connected} connected` : ''}`));
    rows.push(port);
    if (pairing) {
      const code = mk('span', 'set-val ctl-code', `${pairing.code}  ·  ${Math.max(0, Math.ceil((pairing.until - Date.now()) / 1000))}s`);
      code.setAttribute('role', 'status');
      const r = mk('div', 'choice-row set-value');
      r.append(mk('span', '', 'Pairing code'), code);
      rows.push(r);
    } else rows.push(action('Pair a controller', btn('Show a code', startPairing)));
    for (const p of paired) {
      if (asking?.id === p.id) {
        const q = mk('div', 'choice-row set-action');
        q.append(mk('span', 'set-lab', `Remove ${p.name}? It will need pairing again.`));
        const t = mk('span', 'pl-btns');
        t.append(btn('Remove', async () => { asking = null; await invoke('control_remove', { id: p.id }).catch((e) => toast(errText(e))); await refreshPaired(); redraw(); }), btn('Keep', () => { asking = null; redraw(); }));
        q.append(t);
        rows.push(q);
      } else rows.push(action(p.name, btn('Remove', () => { asking = { id: p.id }; redraw(); }, `Remove ${p.name}`)));
    }
    refreshPaired();
  }
  rows.push(action('Stream Deck guide', btn('Open', () => invoke('about_open', { what: 'streamdeck' }).catch((e) => toast(errText(e))))));
  return group('Stream Deck and other controllers', rows, 'Aster doesn\'t review or list plugins for controllers. The guide is for people who make them.');
}
