// The phone's side of the link: one WebSocket to Aster Link on the PC (the same address that
// served this page), signing in with the pairing key or a code, and the messages described in
// src-tauri/link/src/proto.rs. The phone keeps only its pairing key (localStorage); everything
// else comes from the PC each time. Nothing here reaches the internet.
import { ph, tell } from './state.js';

const KEY = 'asterLinkKey';
// The visualizer's levels only while a visualizer is on screen, so the PC listens only then.
let vizWanted = false;
const topics = () => ['status', 'look', 'notice', ...(vizWanted ? ['viz'] : [])];
let ws = null;
let tries = 0;
let nextId = 1;
let retry = 0;
let byHand = true; // the first connection, or one a person asked for
let unanswered = false; // a ping is out and nothing has come back since
let turnedOff = false; // the PC turned the link off: wait for Try again (or the page coming back)
let pairWhy = ''; // why this phone has to pair again, kept until the next connection
const waiting = new Map(); // call id → { resolve, timer }

// A code from the QR code's link (#pair=123456) is used once, then taken out of the address.
let fromQr = new URLSearchParams(location.hash.slice(1)).get('pair');
if (fromQr) history.replaceState(null, '', location.pathname);

const send = (m) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; };
export const hasKey = () => Boolean(localStorage.getItem(KEY));

function phoneName() {
  const ua = navigator.userAgent;
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  return 'Phone';
}

/** Asks for the visualizer's levels, or stops them. */
export function wantViz(on) {
  if (on === vizWanted) return;
  vizWanted = on;
  if (ph.signedIn) send({ type: 'subscribe', topics: topics() });
}

/** Pairs with the six-digit code Aster shows. The answer arrives as a 'link' change. */
export function pair(code) {
  const c = String(code).replace(/\D/g, '');
  if (c.length !== 6) { tell('link', { state: 'pair', reason: 'The code has six numbers.' }); return; }
  if (!send({ type: 'pair', code: c, name: phoneName() })) { fromQr = c; connect(true); }
}

/** Asks the PC for something it already has ('weather', 'news'…). Resolves to the data, or throws a plain reason. */
export function get(what, args) {
  return call({ type: 'get', what, args });
}
/** Runs one of the allowed commands on the PC. Resolves when done, or throws a plain reason. */
export function command(name, args) {
  return call({ type: 'command', name, args });
}
// The PC never answered, so what was asked may be worth asking again (e.away).
const noLink = (text) => Object.assign(new Error(text), { away: true });
function call(m) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    if (!ph.signedIn || !send({ ...m, id })) { reject(noLink('The phone isn’t connected to Aster right now.')); return; }
    const timer = setTimeout(() => { waiting.delete(id); reject(noLink('Aster didn’t answer in time.')); }, 10_000);
    waiting.set(id, { resolve, reject, timer });
  });
}

function signedIn(m) {
  if (m.key) localStorage.setItem(KEY, m.key);
  ph.signedIn = true;
  ph.version = m.version ?? '';
  tries = 0;
  send({ type: 'subscribe', topics: topics() });
  tell('link', { state: 'in', name: m.name });
}

function dropKey() {
  localStorage.removeItem(KEY);
  ph.signedIn = false;
}

function onText(m) {
  switch (m.type) {
    case 'paired': case 'ready': signedIn(m); break;
    case 'status':
      ph.status = m.nowPlaying ?? null;
      ph.statusAt = Date.now();
      tell('status', ph.status);
      break;
    case 'cover': ph.cover = typeof m.dataUrl === 'string' && m.dataUrl.startsWith('data:image/') ? m.dataUrl : ''; tell('cover', ph.cover); break;
    case 'look': ph.look = m; tell('look', m); break;
    case 'gaming': ph.gaming = Boolean(m.on); tell('gaming', ph.gaming); break;
    case 'notice': tell('notice', m); break;
    case 'result': case 'data': {
      const w = waiting.get(m.id);
      if (!w) break;
      waiting.delete(m.id);
      clearTimeout(w.timer);
      if (m.ok) w.resolve(m.data ?? null);
      else w.reject(new Error(m.reason || 'That didn’t work just now.'));
      break;
    }
    case 'error':
      if (m.code === 'unknown-key') dropKey();
      if (m.code === 'unknown-key') pairWhy = m.reason || '';
      if (['wrong-code', 'no-code', 'blocked', 'unknown-key'].includes(m.code)) tell('link', { state: 'pair', reason: m.reason });
      else if (m.code === 'not-signed-in') tell('link', { state: 'pair', reason: '' });
      break;
    case 'bye':
      if (m.reason === 'forgotten' || m.reason === 'reset') dropKey();
      turnedOff = m.reason === 'off';
      ph.signedIn = false;
      // Aster closed, or a game is running: it will be back, so keep trying (onclose does).
      if (m.reason === 'pause') { tell('link', { state: 'lost' }); break; }
      if (!turnedOff) pairWhy = 'This phone was disconnected on the PC. Pair it again with a new code.';
      tell('link', turnedOff ? { state: 'off', reason: 'Aster turned the phone link off.' } : { state: 'pair', reason: pairWhy });
      break;
    default: break;
  }
}

// The link closed: nothing asked on it will be answered now.
function dropCalls() {
  for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(noLink('The link closed.')); }
  waiting.clear();
}

/** Opens the link. `manual` is true when a person asked (not a reconnect by itself). */
export function connect(manual = false) {
  clearTimeout(retry);
  if (ws && ws.readyState <= 1) return;
  byHand = manual || byHand;
  turnedOff = false;
  pairWhy = '';
  tell('link', { state: 'connecting' });
  ws = new WebSocket(`ws://${location.host}/link`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    const key = localStorage.getItem(KEY);
    if (key) send({ type: 'hello', key, auto: !byHand });
    else if (fromQr) { const c = fromQr; fromQr = null; send({ type: 'pair', code: c, name: phoneName() }); }
    else tell('link', { state: 'pair', reason: '' });
    byHand = false;
  };
  unanswered = false;
  ws.onmessage = (e) => {
    unanswered = false;
    if (typeof e.data === 'string') {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      onText(m);
    } else {
      const b = new Uint8Array(e.data);
      if (b[0] === 1) tell('viz', b.subarray(1));
    }
  };
  ws.onclose = closed;
}

function closed() {
  const was = ph.signedIn;
  ph.signedIn = false;
  dropCalls();
  if (turnedOff) return;
  if (was || hasKey()) tell('link', { state: 'lost' });
  // Back by itself while the page is open: soon at first, then less often. Not while hidden.
  if (!document.hidden && hasKey()) retry = setTimeout(() => connect(false), Math.min(30_000, 1000 * 2 ** tries++));
  else if (!hasKey()) tell('link', { state: 'pair', reason: pairWhy });
}

/** Lets go while the page is hidden (screen off, another app), so the phone's radio can rest. */
export function rest() {
  clearTimeout(retry);
  if (ws && ws.readyState <= 1) { ph.signedIn = false; ws.onclose = null; ws.close(); ws = null; dropCalls(); }
}

// Something still on its way to the PC when the page hides (a note being saved): the link waits for
// it, though not for long, as the phone may stop the page at any moment.
const LAST_WORDS_MS = 4000;
const lastWords = new Set();
/** `fn` runs as the page hides, while the link is still open. It may return a promise to wait for. */
export function beforeRest(fn) { lastWords.add(fn); }

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    // Back before the link was let go: the page on screen starts again all the same.
    if (ph.signedIn && ws?.readyState === 1) tell('link', { state: 'in' }); else connect(false);
    return;
  }
  const left = [...lastWords].map((fn) => fn()).filter(Boolean);
  if (!left.length) { rest(); return; }
  clearTimeout(retry);
  Promise.race([Promise.allSettled(left), new Promise((done) => { setTimeout(done, LAST_WORDS_MS); })])
    .then(() => { if (document.hidden) rest(); });
});
// A connection can die without closing (Wi-Fi gone, the PC asleep). A ping with no answer by the
// next one means it has, and a new one is tried.
setInterval(() => {
  if (document.hidden || ws?.readyState !== 1) return;
  if (!unanswered) { unanswered = send({ type: 'ping' }); return; }
  unanswered = false;
  const dead = ws;
  ws = null;
  dead.onclose = dead.onmessage = null;
  dead.close();
  closed();
}, 20_000);
