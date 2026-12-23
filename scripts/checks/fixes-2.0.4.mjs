// The bugs fixed in 2.0.4, in the main window and the dashboard (check-fixes.mjs). The phone's are
// in fixes-2.0.4-phone.mjs, and Aster Link's own in src-tauri/link/src/hub.rs.
import { goTo, main, setting, SONG } from './harness.mjs';

const T = {};
const CHICAGO = '{"name":"Chicago","lat":41.9,"lon":-87.6}';
const media = (p, s = {}) => p.evaluate((x) => window.__media(x), { ...SONG, ...s });
const sent = (p, type) => p.evaluate((t) => window.__of('media_command').map((a) => a.cmd).filter((c) => c.type === t), type);
const world = async (p, view) => { await goTo(p, 'world'); await p.locator(`.wd-seg [data-view="${view}"]`).click(); };

T['Credits are readable in a narrow window'] = async () => {
  const bad = [];
  for (const style of ['core', 'retro']) {
    const p = await main({ size: [420, 800], store: { style } });
    await setting(p, 'about/sources');
    const links = p.locator('.about-credits .about-link');
    if (!(await links.count())) bad.push(`${style}: no credits`);
    for (const h of await links.evaluateAll((all) => all.map((a) => a.getBoundingClientRect().height))) if (!h || h > 60) bad.push(`${style}: a link is ${Math.round(h)} px tall`);
    bad.push(...p.errs);
  }
  return bad;
};

T['Next full moon on the day itself'] = async () => {
  const bad = [];
  for (const [now, want] of [['2026-12-23T09:00:00-06:00', /Dec(ember)? 23|23 Dec/], ['2026-12-24T09:00:00-06:00', /Jan(uary)? 22|22 Jan/]]) {
    const p = await main({ clock: now, store: { wxPlace: CHICAGO } });
    await p.evaluate(() => window.dispatchEvent(new CustomEvent('aster:go', { detail: 'world:sky' })));
    await p.locator('.wd-tile').first().waitFor({ state: 'attached' });
    await p.clock.runFor(2000);
    const t = await p.locator('.wd-tile', { hasText: 'Next full moon' }).innerText();
    if (!want.test(t)) bad.push(`${now}: ${t.replace(/\n/g, ' ')}`);
  }
  return bad;
};

T['Arrow keys move the seek bar'] = async () => {
  const p = await main();
  await media(p, { playing: false });
  await p.locator('#seek').focus();
  await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(300);
  await media(p, { playing: false });
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(300);
  const ms = (await sent(p, 'seek')).map((c) => c.ms);
  return ms.join() === '35000,25000' ? p.errs : [`sent ${ms.join()}`];
};

T['A drag that outlives its song leaves the next one alone'] = async () => {
  const bad = [];
  const p = await main();
  await media(p);
  const b = await p.locator('#seek').boundingBox(), y = b.y + b.height / 2;
  await p.mouse.move(b.x + b.width * 0.5, y);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width * 0.8, y, { steps: 3 });
  await media(p, { title: 'B', trackKey: 'b', positionMs: 0 });
  await p.mouse.move(b.x + b.width * 0.85, y);
  await p.mouse.up();
  await p.waitForTimeout(200);
  if ((await sent(p, 'seek')).length) bad.push('the next song jumped');
  await p.mouse.move(b.x + b.width * 0.5, y);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width * 0.6, y);
  await p.mouse.up();
  await p.waitForTimeout(200);
  if ((await sent(p, 'seek')).length !== 1) bad.push('a new drag does nothing');
  return bad.concat(p.errs);
};

T['Two songs with the same title'] = async () => {
  const bad = [];
  const track = (artist) => ({ id: 'x1', uri: 'spotify:track:x1', title: 'A', artist, liked: false, image: null, explicit: true });
  for (const [artist, same] of [['Somebody Else', false], ['Som, Guest', true]]) {
    const p = await main({ over: { spotify_status: { connected: true, needsReconnect: false, clientId: 'c', redirectUri: '' }, spotify_queue: { current: 'A', currentArtist: artist, items: [] }, spotify_current: track(artist) } });
    await media(p);
    await p.waitForTimeout(1300);
    const like = await p.evaluate(() => { const b = document.getElementById('like'); return Boolean(b?.offsetParent) && !b.disabled; });
    if (like !== same) bad.push(`Spotify says ${artist}: Like ${like ? 'works' : 'is off'}`);
    bad.push(...p.errs);
  }
  return bad;
};

T['The visualizer settles when listening fails'] = async () => {
  const p = await main({ store: { viz: '1' } });
  await media(p);
  const ink = () => p.evaluate(() => [...document.querySelectorAll('#viz canvas')].reduce((n, c) => {
    if (!c.width || !c.height) return n;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) n += d[i];
    return n;
  }, 0));
  for (let i = 0; i < 20; i++) { await p.evaluate(() => window.__emit('viz', Array(48).fill(220))); await p.waitForTimeout(33); }
  const loud = await ink();
  await p.waitForTimeout(3000);
  const after = await ink();
  return loud > 0 && after < loud * 0.7 ? p.errs : [`drawn ${loud}, then ${after}`];
};

T['Listening time when the PC clock is put back'] = async () => {
  const p = await main({ clock: '2026-12-22T15:00:00-06:00', store: { listenLog: { days: { '2026-12-20': Array(24).fill(-50) }, first: null } } });
  await media(p);
  await p.clock.runFor(130_000);
  await p.clock.setSystemTime(new Date('2026-12-22T13:00:00-06:00'));
  await media(p);
  await p.clock.runFor(130_000);
  await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const days = await p.evaluate(() => JSON.parse(localStorage.listenLog).days);
  const all = Object.values(days).flat();
  return all.every((v) => v >= 0) && all.some((v) => v > 0) ? p.errs : [JSON.stringify(days).slice(0, 200)];
};

T['The clock follows a new time zone'] = async () => {
  const p = await main({ zone: null });
  const hour = () => p.locator('#clock .ck-time').innerText();
  const was = await hour();
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Kolkata' });
  await p.evaluate(() => { window.__hide(true); window.__hide(false); });
  await p.waitForTimeout(300);
  const now = await hour(), want = await p.evaluate(() => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  const digits = (s) => s.replace(/\D/g, '');
  return was !== now && digits(want).endsWith(digits(now).slice(-2)) ? p.errs : [`${was}, then ${now}; it is ${want}`];
};

T['Unreadable storm data is not "no storms"'] = async () => {
  const bad = [];
  for (const [answer, none] of [['<html>Sign in</html>', false], [{ activeStorms: [], features: [] }, true]]) {
    const p = await main({ over: { world_get: answer }, store: { wxPlace: CHICAGO } });
    await world(p, 'earth');
    await p.waitForTimeout(400);
    const says = /No active storms/.test(await p.locator('.pg-world').innerText());
    if (says !== none) bad.push(`${JSON.stringify(answer)}: ${says ? 'says' : 'does not say'} there are none`);
    bad.push(...p.errs);
  }
  return bad;
};

T['An old aurora reading is let go'] = async () => {
  const bad = [];
  const now = Date.parse('2026-12-22T23:00:00-06:00');
  for (const [hours, want] of [[1, 8], [7, null]]) {
    const p = await main({ src: true, clock: now, store: { kpNow: { at: now - 10 * 60_000, kp: 8, read: now - hours * 3_600_000 } } });
    const kp = await p.evaluate(async () => (await import('/src/sky-events.js')).kpNow());
    if (kp !== want) bad.push(`${hours} h old: ${kp}`);
  }
  return bad;
};

T['A meteor shower is tonight only on its night'] = async () => {
  const p = await main({ src: true });
  const nights = await p.evaluate(async () => {
    const { comingShower, nightsTo } = await import('/src/sky-events.js');
    return ['2026-12-13T21:00', '2026-12-14T03:00', '2026-12-14T21:00', '2026-12-15T03:00'].map((t) => {
      const at = new Date(t), s = comingShower(41.9, at);
      return `${s.name} ${nightsTo(s, at)}`;
    });
  });
  return nights.join() === 'Geminids 1,Geminids 1,Geminids 0,Geminids 0' ? p.errs : [nights.join(', ')];
};

T['A long title keeps Play in the window'] = async () => {
  const bad = [];
  for (const style of ['core', 'retro']) {
    const p = await main({ size: [320, 520], store: { style } });
    await media(p, { title: 'Supercalifragilisticexpialidocious (From "Mary Poppins" / Soundtrack Version) '.repeat(4), artist: 'Julie Andrews, Dick Van Dyke, The Pearlie Chorus' });
    await p.waitForTimeout(700);
    const b = await p.locator('#play').boundingBox();
    if (!b || b.y + b.height > 520) bad.push(`${style}: Play ends at ${b && Math.round(b.y + b.height)} of 520`);
    bad.push(...p.errs);
  }
  return bad;
};

T['Space in the dashboard chooser picks, never plays'] = async () => {
  const p = await main({ file: 'dash.html', label: 'dash', size: [900, 400] });
  await media(p);
  await p.evaluate(() => document.getElementById('db-edit').click());
  const chip = p.locator('.db-choose [data-id]').first();
  await chip.focus();
  for (let i = 0; i < 2; i++) {
    await p.keyboard.press('Space');
    await p.evaluate(() => window.__emit('dash-config', {})); // which reaches every window, this one too
    await p.waitForTimeout(150);
  }
  const cmds = await p.evaluate(() => window.__of('media_command').length);
  const on = await p.evaluate(() => document.querySelector('.db-choose').contains(document.activeElement));
  return !cmds && on ? p.errs : [`${cmds} sent to the player; still in the chooser: ${on}`];
};

T['Sky view faces north south of the equator'] = async () => {
  const bad = [];
  for (const [lat, want] of [[-33.9, 'W N E'], [41.9, 'E S W']]) {
    const p = await main({ store: { wxPlace: JSON.stringify({ name: 'Here', lat, lon: 18.4 }) } });
    await world(p, 'sky').catch(() => {});
    await p.waitForTimeout(400);
    const got = await p.evaluate(() => [...document.querySelectorAll('.wd-sky svg > text')].map((t) => t.textContent).filter((t) => t.length === 1).join(' '));
    if (got !== want) bad.push(`${lat}: ${got}`);
    bad.push(...p.errs);
  }
  return bad;
};

T['Few map pictures near the poles'] = async () => {
  const bad = [];
  for (const [lat, most] of [[41.9, 30], [78.2, 30], [84.9, 30], [89, 0]]) {
    const p = await main({ over: { world_get: { ac: [] } }, store: { wxPlace: JSON.stringify({ name: 'Here', lat, lon: 15.6 }) } });
    await world(p, 'overhead');
    const asked = () => window.__of('news_image').filter((a) => a.url.includes('tile.openstreetmap')).length;
    if (most) await p.waitForFunction(asked, null, { timeout: 8000 }).catch(() => {});
    await p.waitForTimeout(400);
    const n = await p.evaluate(asked);
    if (n > most || (most && !n)) bad.push(`${lat}°: ${n} pictures`);
    bad.push(...p.errs);
  }
  return bad;
};

T['A song without a cover clears the last one'] = async () => {
  const p = await main();
  const PIC = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8); return c.toDataURL(); });
  await media(p);
  await p.evaluate(() => { window.__emit('link-want', { status: 1 }); window.__emit('control-subscribers', { count: 1 }); });
  for (const dataUrl of [PIC, null]) { await p.evaluate((d) => window.__emit('art', { trackKey: 'a', dataUrl: d }), dataUrl); await p.waitForTimeout(400); }
  const [phone, deck] = await p.evaluate(() => [window.__of('link_push').filter((a) => a.msg.type === 'cover').map((a) => a.msg.dataUrl.length > 0), window.__of('control_cover').map((a) => a.dataUrl.length > 0)]);
  const ok = (l) => l.includes(true) && l.at(-1) === false;
  return ok(phone) && ok(deck) ? p.errs : [`phone ${phone}, Stream Deck ${deck}`];
};

export default T;
