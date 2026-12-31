// The bugs fixed in 2.3.1 (check-fixes.mjs).
import { main, newWindow, phone, setting, SONG } from './harness.mjs';

const T = {};
const PLACE = JSON.stringify({ name: 'Chicago', lat: 41.88, lon: -87.63 });

T['Removing a controller asks in words'] = async () => {
  const p = await main({ over: { control_state: { on: true, port: 39217, connected: 0 }, control_list: [{ id: 'a', name: 'My Stream Deck', pairedAt: 1 }] } });
  await setting(p, 'devices/controllers');
  await p.locator('[aria-label="Remove My Stream Deck"]').click();
  const said = await p.locator('.set-lab', { hasText: 'pairing again' }).count();
  return (said === 1 ? [] : ['the question does not show']).concat(p.errs);
};

T['A phone sees Up next as song and artist, and only while there is one'] = async () => {
  const bad = [];
  const item = (title, artist) => ({ title, artist, image: null, durationMs: 1000 });
  const p = await main({ over: {
    spotify_status: { connected: true, needsReconnect: false, clientId: 'x', redirectUri: '' },
    spotify_queue: { current: 'A', currentArtist: 'Som', items: [item('One', 'Ann'), item('Two', 'Ben')] },
    spotify_current: { id: '1', uri: 'spotify:track:1', title: 'A', artist: 'Som', liked: false },
  } });
  const ask = async () => {
    await p.evaluate(() => window.__emit('link-call', { req: 'q', kind: 'get', name: 'queue', args: {} }));
    await p.waitForTimeout(200);
    return p.evaluate(() => window.__of('link_reply').at(-1).result.data.join('|'));
  };
  await p.evaluate((s) => window.__media(s), SONG);
  await p.locator('#queue-list li').first().waitFor({ state: 'attached' });
  const got = await ask();
  if (got !== 'One · Ann|Two · Ben') bad.push(got);
  await p.evaluate((s) => window.__media({ ...s, active: 'chrome', activeName: 'Chrome', title: 'Video', trackKey: 'v' }), SONG);
  const other = await ask();
  if (other) bad.push(`with another app playing: ${other}`);
  return bad.concat(p.errs);
};

T['A plane\'s heading can only be a number'] = async () => {
  const bad = [];
  const plane = (track) => ({ hex: 'a', flight: 'AB1', lat: 41.9, lon: -87.6, alt_baro: 3000, gs: 300, track });
  const p = await main({ store: { page: 'world', worldView: 'overhead', wxPlace: PLACE }, over: { world_get: { ac: [plane('0)"><image class="bad" href="x"/><g x="'), plane(90)] } } });
  await p.locator('.wd-radar g[transform*="rotate(90)"]').waitFor({ state: 'attached' });
  if (await p.locator('.wd-radar .bad').count()) bad.push('the heading was read as part of the page');
  if (await p.locator('.wd-radar g[transform*="rotate(0)"]').count() !== 1) bad.push('the plane is missing');
  return bad.concat(p.errs);
};

T['The phone\'s volume follows the PC after it was touched'] = async () => {
  const ctx = await newWindow({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage(), errs = [];
  p.on('pageerror', (e) => errs.push(String(e)));
  let sock;
  const status = (level) => sock.send(JSON.stringify({ type: 'status', nowPlaying: { title: 'A', artist: 'Som', durationMs: 1000, positionMs: 0, volume: { available: true, level, muted: false } } }));
  await p.routeWebSocket(/\/link/, (ws) => { sock = ws; ws.onMessage((m) => { if (JSON.parse(m).type === 'hello') ws.send(JSON.stringify({ type: 'ready', name: 'Phone', version: '1' })); }); });
  await p.addInitScript(() => { localStorage.asterLinkKey = 'a'.repeat(64); });
  await p.goto(`${phone}/phone.html`);
  await p.locator('.mu-volr').waitFor();
  status(40);
  await p.locator('.mu-volr').focus();
  await p.keyboard.press('ArrowRight');
  status(10);
  await p.waitForTimeout(300);
  const during = await p.locator('.mu-volr').inputValue();
  await p.waitForTimeout(1600);
  status(70);
  await p.waitForTimeout(300);
  const after = await p.locator('.mu-volr').inputValue();
  const bad = [];
  if (during !== '41') bad.push(`moved under the finger: ${during}`);
  if (after !== '70') bad.push(`stayed at ${after}`);
  return bad.concat(errs);
};

export default T;
