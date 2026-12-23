// The phone link's bugs fixed in 2.0.4, on the phone's side (check-fixes.mjs).
import { browser, phone } from './harness.mjs';

/** The phone's page, already paired. `on(message, socket, nth)` plays the PC. */
async function open(on) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  p.errs = [];
  p.socks = [];
  p.on('pageerror', (e) => p.errs.push(String(e)));
  await p.clock.install();
  await p.routeWebSocket(/\/link/, (ws) => {
    const nth = p.socks.push(ws);
    ws.onMessage((m) => on(JSON.parse(m), ws, nth));
  });
  await p.addInitScript(() => { localStorage.asterLinkKey = 'a'.repeat(64); });
  await p.goto(`${phone}/phone.html`);
  await settle(p);
  return p;
}
// Time moves in steps, with a moment between for the socket's own messages.
async function settle(p, ms = 500) {
  for (let left = ms; left > 0; left -= 5000) { await p.clock.runFor(Math.min(left, 5000)); await new Promise((r) => { setTimeout(r, 40); }); }
}
const say = (ws, m) => ws.send(JSON.stringify(m));
const ready = (m, ws) => { if (m.type === 'hello') say(ws, { type: 'ready', name: 'Phone', version: '1' }); };

const T = {};
T['The phone comes back after a game, not after Off'] = async () => {
  const bad = [];
  for (const [reason, back] of [['pause', true], ['off', false]]) {
    const p = await open(ready);
    say(p.socks[0], { type: 'bye', reason });
    await p.socks[0].close();
    await settle(p, 10_000);
    if (p.socks.length > 1 !== back) bad.push(`${reason}: ${p.socks.length} connections`);
    bad.push(...p.errs);
  }
  return bad;
};

T['The phone notices a dead connection'] = async () => {
  const bad = [];
  for (const alive of [true, false]) {
    const p = await open((m, ws) => { ready(m, ws); if (m.type === 'ping' && alive) say(ws, { type: 'pong' }); });
    await settle(p, 70_000);
    if (p.socks.length > 1 === alive) bad.push(`${alive ? 'answering' : 'silent'}: ${p.socks.length} connections`);
    bad.push(...p.errs);
  }
  return bad;
};

export default T;
