// What 2.1 must not lose or bring back (check-fixes.mjs).
import { forecast, goTo, main, setting, SONG } from './harness.mjs';

const T = {};
const NOTES = JSON.stringify([
  null,
  { id: 'a', title: 'Shopping', text: 'For the week\n', items: [{ text: 'Milk', done: true }, { text: 'Bread' }, null], edited: 1 },
  { id: 'b', title: '', text: 'No name', items: [], edited: 2 },
  { id: 'c', title: 'Empty', text: '', items: [], edited: 3 },
]);
T['Old notes become files, and only then leave Aster'] = async () => {
  const bad = [];
  const left = (p) => p.evaluate(() => localStorage.notes ?? null);
  const said = (p) => p.locator('.al-card').allInnerTexts();
  let p = await main({ store: { notes: NOTES, noteOpen: 'a' }, over: { notes_save: { folder: 'x', count: 2 } } });
  const [sent] = await p.evaluate(() => window.__of('notes_save'));
  const want = [{ name: 'Shopping', text: 'For the week\r\n\r\n[x] Milk\r\n[ ] Bread' }, { name: 'Untitled', text: 'No name' }];
  if (JSON.stringify(sent?.files) !== JSON.stringify(want)) bad.push('sent ' + JSON.stringify(sent));
  if (await left(p)) bad.push('still in Aster after saving');
  if (!(await said(p)).join().includes('Aster notes')) bad.push('nothing said');
  for (const [why, answer] of [['one missing', { folder: 'x', count: 1 }], ['refused', null]]) {
    p = await main({ store: { notes: NOTES }, over: { notes_save: answer } });
    if ((await left(p)) !== NOTES) bad.push(`${why}: notes lost`);
    if ((await said(p)).join().includes('Aster notes')) bad.push(`${why}: said they were saved`);
  }
  p = await main({ store: { notes: '{cut' }, over: { notes_save: { folder: 'x', count: 1 } } });
  if (!(await p.evaluate(() => window.__of('notes_save')))[0]?.files[0].text.includes('{cut')) bad.push('damaged notes not kept');
  return bad.concat(p.errs);
};
T['News and Notes in saved settings become World'] = async () => {
  const bad = [];
  const cases = [
    [{ page: 'news' }, ['world', undefined, undefined]],
    [{ page: 'notes', railHidden: ['news', 'pc'] }, ['music', '["pc"]', undefined]],
    [{ railHidden: ['news', 'world', 'notes'] }, [undefined, '["world"]', undefined]],
    [{ railOrder: ['music', 'news', 'notes', 'pc', 'world', 'mine'] }, [undefined, undefined, '["music","world","pc","mine"]']],
  ];
  for (const [store, want] of cases) {
    const p = await main({ store });
    const s = await p.evaluate(() => [localStorage.page, localStorage.railHidden, localStorage.railOrder]);
    want.forEach((w, i) => { if (w !== undefined && s[i] !== w) bad.push(`${JSON.stringify(store)}: ${JSON.stringify(s)}`); });
    if (store.page === 'news' && !(await p.locator('.wd-news').isVisible())) bad.push('News not shown');
    bad.push(...p.errs);
  }
  return bad;
};
T['World opens on the view asked for'] = async () => {
  const bad = [];
  const p = await main();
  const shown = () => p.evaluate(() => [document.querySelector('.wd-seg .on')?.dataset.view, !document.querySelector('.wd-news').hidden, !!document.querySelector('.wd-body').offsetHeight]);
  await goTo(p, 'world');
  await p.waitForTimeout(400);
  for (const v of ['news', 'sky', 'launches', 'news']) {
    await p.locator(`.wd-seg [data-view="${v}"]`).click();
    await p.waitForTimeout(300);
    const [on, news, body] = await shown();
    if (on !== v || news !== (v === 'news') || body === (v === 'news')) bad.push(`${v}: ${JSON.stringify([on, news, body])}`);
  }
  await goTo(p, 'music');
  await goTo(p, 'world');
  await p.waitForTimeout(300);
  if ((await shown())[0] !== 'news') bad.push('forgot the view');
  return bad.concat(p.errs);
};
// The same buttons must still be there after a change, not new ones in their place, and the page must not move.
T['A changed setting leaves the others alone'] = async () => {
  const bad = [];
  const tries = [
    ['core', 'general', 'Keep on top'], ['core', 'general', 'Full screen'], ['core', 'general', 'Soft sounds'], ['core', 'look/style', 'Light'], ['core', 'look/style', 'Dull mode'],
    ['core', 'pages/sidebar', 'Weather'], ['core', 'clock/face', '24-hour'], ['core', 'gaming/ticker', 'Overlay ticker'],
    ['retro', 'look/colours', 'Reset'], ['retro', 'look/colours', '.rt-tile:nth-child(9)'], ['retro', 'look/style', 'Light'], ['retro', 'look/style', 'Vintage'],
  ];
  for (const [style, topic, press] of tries) {
    const p = await main({ store: { style, retroColours: '{"keys":"#3366cc"}' }, size: [420, 420] });
    await setting(p, topic);
    const b = press.startsWith('.') ? p.locator(press) : p.locator('.set-pane button', { hasText: press }).first();
    await b.scrollIntoViewIfNeeded();
    const before = await p.evaluate(() => {
      window.__rows = [...document.querySelectorAll('.set-pane .set-card > *')];
      return document.querySelector('.set-detail').scrollTop;
    });
    await b.evaluate((n) => n.click());
    await p.waitForTimeout(300);
    const [same, top] = await p.evaluate(() => {
      const now = [...document.querySelectorAll('.set-pane .set-card > *')];
      return [now.length === window.__rows.length && now.every((r, i) => r === window.__rows[i]), document.querySelector('.set-detail').scrollTop];
    });
    if (!same) bad.push(`${style} ${topic} ${press}: drawn again`);
    if (Math.abs(top - before) > 1) bad.push(`${style} ${topic} ${press}: moved from ${before} to ${top}`);
    bad.push(...p.errs);
    await p.context().close();
  }
  return bad;
};
T['Settings keeps up with changes made elsewhere'] = async () => {
  const bad = [];
  const p = await main();
  await setting(p, 'general');
  const on = (name) => p.locator('.set-pane button', { hasText: name }).first().getAttribute('aria-checked');
  const was = await on('Keep on top');
  await p.evaluate(() => document.getElementById('pin').click());
  if ((await on('Keep on top')) === was) bad.push('the pin');
  await setting(p, 'look/style');
  await p.keyboard.press('d');
  if ((await on('Dull mode')) !== 'true') bad.push('the D key');
  await p.locator('.set-pane button', { hasText: 'Retromorphism' }).click();
  if (await p.locator('.set-cat', { hasText: 'Background' }).isVisible()) bad.push('Background shows in Retromorphism');
  if (!(await p.locator('.set-pane', { hasText: 'Wear' }).isVisible())) bad.push('no Wear');
  return bad.concat(p.errs);
};
T['Settings search knows other words'] = async () => {
  const bad = [];
  const p = await main();
  await goTo(p, 'settings');
  for (const [say, where] of [['color', 'Colours'], ['backup', 'Back up and share'], ['startup', 'General'], ['pomodoro', 'Focus timer'], ['screensaver', 'Clock and idle screen']]) {
    await p.locator('.set-search input').fill(say);
    await p.waitForTimeout(100);
    const got = await p.locator('.set-hit:visible .set-path b').allTextContents();
    if (!got.includes(where)) bad.push(`${say}: ${got}`);
  }
  await p.locator('.set-search input').fill('open at login');
  const sw = p.locator('.set-hit:visible button[role="switch"]:visible');
  if ((await sw.count()) !== 1) bad.push(`open at login: ${await sw.allInnerTexts()}`);
  await p.locator('.set-search input').fill('zzzz');
  if (!(await p.locator('.set-none').isVisible())) bad.push('nothing said when nothing matches');
  await p.locator('.set-search input').press('Escape');
  if (!(await p.locator('.set-pane').count())) bad.push('Esc does not clear');
  return bad.concat(p.errs);
};
T['My page and search work the first time they are opened'] = async () => {
  const bad = [];
  const p = await main({ store: { page: 'mine', myCards: JSON.stringify(['pc-rings', 'wx-now', 'world-moon']) } });
  await p.locator('.mp-card').nth(2).waitFor();
  if (!(await p.evaluate(() => window.__of('sys_enable').at(-1)?.on))) bad.push('no PC readings for its cards');
  await p.locator('.mp-edit').click();
  await p.waitForTimeout(400);
  const order = () => p.locator('.mp-card').evaluateAll((all) => all.map((c) => c.dataset.card).join());
  const [a, b] = [await p.locator('.mp-card').first().boundingBox(), await p.locator('.mp-card').last().boundingBox()];
  await p.mouse.move(a.x + 60, a.y + 60);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await p.waitForTimeout(300);
  await p.mouse.up();
  await p.waitForTimeout(400);
  if ((await order()).startsWith('pc-rings')) bad.push('a card did not move');
  await p.locator('.mp-edit').click();
  await p.keyboard.press('Control+k');
  await p.keyboard.type('launch');
  await p.waitForTimeout(300);
  await p.keyboard.press('Enter');
  if ((await p.evaluate(() => localStorage.getItem('page'))) !== 'launcher') bad.push('search did not open the Launcher');
  return bad.concat(p.errs);
};
T['The dashboard keeps old panel choices and says when it is full'] = async () => {
  const bad = [];
  const p = await main({ file: 'dash.html', label: 'dash', size: [960, 230], store: { dashLayout: 'wide', dashPanels: ['note', 'hours', 'cool', 'weather', 'focus'] } });
  const shown = () => p.locator('.db-panel').evaluateAll((all) => all.map((n) => n.dataset.panel).join());
  if ((await shown()) !== 'today,pc,focus') bad.push(`old choices became ${await shown()}`);
  await p.keyboard.press('Tab');
  await p.evaluate(() => document.getElementById('db-edit').click());
  const row = (id) => p.locator(`.db-choose [data-id="${id}"]`);
  if (!(await row('play').isDisabled())) bad.push('a fourth panel can be picked');
  await row('focus').click();
  await p.evaluate(() => window.__emit('dash-config', {}));
  await p.waitForTimeout(200);
  if ((await shown()) !== 'today,pc') bad.push(`after one off: ${await shown()}`);
  if (await row('play').isDisabled()) bad.push('no room after one goes');
  await p.keyboard.press('Escape');
  if (!(await p.locator('.db-player').isVisible())) bad.push('Esc does not bring the song back');
  return bad.concat(p.errs);
};
T['Ten minutes of dashboard clock redraws nothing that has not changed'] = async () => {
  const p = await main({ file: 'dash.html', label: 'dash', size: [960, 440], clock: '2026-12-23T16:12:01-06:00' });
  await p.evaluate(() => {
    window.__made = 0;
    new MutationObserver((l) => { window.__made += l.length; }).observe(document.getElementById('db-side'), { childList: true, subtree: true, characterData: true });
  });
  await p.clock.runFor(10 * 60_000);
  const n = await p.evaluate(() => window.__made);
  return n >= 10 && n <= 12 ? p.errs : [`${n} changes in ten minutes`];
};
T['The Activity page adds up this week and this month'] = async () => {
  const bad = [], half = { game: { cpu: [800, 10], gpu: [900, 10], ram: [600, 10] }, rest: { cpu: [200, 10], gpu: [100, 10], ram: [400, 10] } };
  const p = await main({
    clock: '2026-12-23T16:12:01-06:00', size: [660, 800],
    store: { playLog: { d: { '2026-12-22': { a: 7200 }, '2026-12-15': { a: 3600 }, '2026-12-19': { a: 9000 }, '2026-12-02': { a: 3600 } }, n: { a: 'Test Game' }, l: {} } },
    over: { averages_get: { '2026-12-23': half, '2026-12-01': { rest: { cpu: [900, 10] } } } },
  });
  const text = () => p.locator('.pg-activity').innerText().then((t) => t.replace(/\s+/g, ' '));
  await goTo(p, 'activity');
  await p.locator('.av-pcs').waitFor();
  const week = await text();
  // Last week up to its Wednesday had one hour; its Saturday doesn't count yet.
  for (const want of ['2.0h', '1.0 h more than last week', 'Test Game', '80%', '20%']) if (!week.includes(want)) bad.push(`this week lacks “${want}”: ${week}`);
  await p.locator('.pg-activity [data-for="month"]').click();
  await p.waitForTimeout(200);
  const month = await text();
  for (const want of ['6.5h', '55%']) if (!month.includes(want)) bad.push(`this month lacks “${want}”: ${month}`);
  if (await p.locator('.pg-activity').evaluate((n) => n.scrollHeight > n.clientHeight + 1)) bad.push('it scrolls at 660 × 800');
  return bad.concat(p.errs);
};
T['The Shelf takes files in, hands them out and lets them go'] = async () => {
  const bad = [];
  const file = (name, more) => ({ path: `C:\\${name}`, name, kind: name.split('.').pop().toUpperCase(), folder: false, missing: false, size: 2048, count: 0, at: Date.now() - 60_000, ...more });
  const p = await main({ size: [660, 1000], over: { shelf_get: [file('a.pdf'), file('gone.txt', { missing: true })], shelf_downloads: [file('a.pdf'), file('b.zip')], shelf_remove: null, shelf_add: null, shelf_drag: true, shelf_open: null } });
  await p.evaluate(() => { window.__posted = []; window.chrome ??= {}; window.chrome.webview = { postMessageWithAdditionalObjects: (m, f) => window.__posted.push([m, f.length]) }; });
  const asked = (cmd) => p.evaluate((c) => window.__of(c), cmd);
  // Another app's file over the window: turned away on Music, and Shelf opens when it is held there.
  const drag = (type, on, names) => p.evaluate(([t, sel, n]) => {
    const d = new DataTransfer();
    for (const x of n) d.items.add(new File(['x'], x));
    const e = new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true });
    document.querySelector(sel).dispatchEvent(e);
    return e.defaultPrevented;
  }, [type, on, names]);
  if (!(await drag('drop', '#app', ['x.png']))) bad.push('a file dropped on Music would open in the window');
  if ((await p.evaluate(() => window.__posted.length))) bad.push('Music took a file');
  await drag('dragover', '.rail-item[data-page="shelf"]', ['x.png']);
  await p.locator('.sh-cell[data-i]').first().waitFor();
  await drag('dragover', '.pg-shelf', ['x.png', 'y.png']);
  if (!(await p.locator('.held').innerText()).includes('2 files')) bad.push('it does not say how many files are held');
  const edge = await p.locator('.sh-lip').evaluateAll((l) => new Set(l.map((n) => Math.round(n.getBoundingClientRect().top))).size);
  if (edge !== 1) bad.push('the edge of the shelf is broken');
  const hit = await p.locator('.held').evaluate((n) => { const r = n.getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + 60).closest('.sh-grid'); });
  if (hit) bad.push('a file is let go on a card that is about to be drawn anew');
  await drag('drop', '.pg-shelf', ['x.png', 'y.png']);
  const posted = await p.evaluate(() => JSON.stringify(window.__posted));
  if (posted !== '[["aster-shelf",2]]') bad.push(`dropped files went as ${posted}`);
  if (await p.locator('.held').count()) bad.push('still waiting after the drop');
  // A press opens, a pull drags and opens nothing.
  await p.locator('.sh-card').first().click();
  await p.locator('.sh-card').nth(1).click();
  await p.locator('.sh-card').first().hover();
  await p.mouse.down();
  await p.mouse.move(400, 500, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  if (JSON.stringify([await asked('shelf_open'), await asked('shelf_drag')]) !== '[[{"path":"C:\\\\a.pdf"}],[{"path":"C:\\\\a.pdf"}]]') bad.push(`opened ${JSON.stringify(await asked('shelf_open'))}, dragged ${JSON.stringify(await asked('shelf_drag'))}`);
  if (await p.locator('.sh-add').first().isEnabled()) bad.push('a file on the shelf can be added again');
  await p.locator('.sh-add').nth(1).click();
  if ((await asked('shelf_add'))[0]?.path !== 'C:\\b.zip') bad.push('Add to shelf did not');
  await p.locator('.sh-cell').first().hover();
  await p.locator('button.sh-x').first().click();
  await p.waitForTimeout(500);
  if ((await asked('shelf_remove'))[0]?.path !== 'C:\\a.pdf') bad.push('× did not take the file off');
  return bad.concat(p.errs);
};
T['A song is looked up after five seconds of play, and never while hidden or gaming'] = async () => {
  const bad = [];
  const p = await main({ clock: '2026-12-23T16:12:01-06:00', over: { track_info: { features: null, credits: [{ role: 'Producer', names: ['Kit Vale'] }], firstRelease: '2019-04-02', musicbrainz: null } } });
  const asked = () => p.evaluate(() => window.__of('track_info').map((a) => a.title).join());
  const song = (title, playing = true) => p.evaluate(([s, t, on]) => window.__media({ ...s, title: t, trackKey: t, playing: on, active: 'x.exe', activeName: 'X' }), [SONG, title, playing]);
  const want = async (list, when) => { const got = await asked(); if (got !== list) bad.push(`${when}: asked about “${got}”, not “${list}”`); };
  await song('Skipped');
  await p.clock.runFor(4000);
  await song('Paused');
  await p.clock.runFor(3000);
  await song('Paused', false);
  await p.clock.runFor(9000);
  await want('', 'skipped at 4 seconds, paused at 3');
  await song('Paused');
  await p.clock.runFor(2500);
  await want('Paused', 'five seconds in all');
  await p.evaluate(() => window.__hide(true));
  await song('Hidden');
  await p.clock.runFor(9000);
  await want('Paused', 'hidden');
  await p.evaluate(() => window.__hide(false));
  await p.clock.runFor(100);
  await want('Paused,Hidden', 'shown again');
  // Turned over: there already, with nothing asked again.
  await p.keyboard.press('i');
  await p.clock.runFor(300);
  const card = await p.locator('.info-title, .credits').allInnerTexts();
  if (!/Hidden/.test(card[0]) || !/Kit Vale/.test(card[1])) bad.push(`the card says ${card}`);
  await want('Paused,Hidden', 'cover turned');
  await p.keyboard.press('i');
  await p.evaluate(() => localStorage.setItem('extras', '{"songDetails":false}'));
  await p.reload();
  await p.clock.runFor(1500);
  await song('Off');
  await p.clock.runFor(9000);
  await want('', 'switched off');
  return bad.concat(p.errs);
};
T['Nothing is squashed or cut off in the smallest and the widest windows'] = async () => {
  const bad = [];
  const long = { ...SONG, title: 'Supercalifragilistic Nights of the Long Way Home (Extended Version)', artist: 'The Unreasonably Long Band Name & Friends', album: 'Salt and Signal' };
  for (const [size, page, store] of [
    [[320, 520], 'music', { layout: 'strip' }], [[420, 800], 'music', { layout: 'strip' }],
    [[1920, 520], 'music', { layout: 'room' }], [[2560, 600], 'music', { layout: 'room' }], [[1100, 540], 'shelf', {}],
  ]) {
    for (const style of ['core', 'retro']) {
      const p = await main({ size, store: { ...store, style, page }, over: { shelf_get: [], shelf_downloads: [] } });
      await p.evaluate((m) => window.__media(m), long);
      await p.waitForTimeout(500);
      const wrong = await p.evaluate(() => {
        const out = [], seen = (q) => [...document.querySelectorAll(q)].filter((n) => n.offsetWidth);
        for (const n of seen('.play, #prev, #next, .art, .rail-item, .panel h1')) {
          const r = n.getBoundingClientRect(), what = n.id || n.dataset.page || n.className || 'title';
          if (r.right > innerWidth + 1 || r.bottom > innerHeight + 1 || r.left < -1) out.push(`${what} is cut off`);
        }
        const play = document.querySelector('.play');
        if (document.documentElement.classList.contains('st-retro') ? play.offsetWidth < play.offsetHeight * 0.9 : Math.abs(play.offsetWidth - play.offsetHeight) > 1) out.push(`Play is ${play.offsetWidth} × ${play.offsetHeight}`);
        if (innerWidth >= 900) for (const n of seen('.rail-item')) if (!n.querySelector('span').offsetWidth) out.push(`${n.dataset.page} has no name`);
        return out;
      });
      bad.push(...wrong.map((w) => `${style} ${size.join(' × ')}: ${w}`));
      await p.context().close();
    }
  }
  return bad;
};
T['My page asks for the weather its cards show'] = async () => {
  const p = await main({ store: { page: 'mine' } });
  const asked = await p.evaluate(() => window.__of('weather_locate').length + window.__of('weather').length);
  const text = await p.evaluate(() => document.querySelector('.mp-card[data-card^="wx-"]')?.innerText ?? '');
  await p.context().close();
  return [asked ? '' : 'nothing asked for the forecast', /Getting the weather/.test(text) ? 'the card still says it is getting the weather' : ''].filter(Boolean);
};
T['Retromorphism draws nothing while paused, stars included'] = async () => {
  const bad = [];
  for (const playing of [false, true]) {
    const p = await main({ size: [660, 1080], store: { style: 'retro' } });
    await p.evaluate(([m, on]) => window.__media({ ...m, playing: on }), [SONG, playing]);
    await p.waitForTimeout(1500);
    const n = await p.evaluate(async () => {
      let drawn = 0;
      const real = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (...a) { drawn++; return real.apply(this, a); };
      await new Promise((r) => { setTimeout(r, 1000); });
      return drawn;
    });
    if (n) bad.push(`${n} star stamps drawn in a second while ${playing ? 'playing' : 'paused'}`);
  }
  return bad;
};
T['Every World view opens when its data has come, the space station included'] = async () => {
  const bad = [];
  const TLE = 'ISS (ZARYA)\n1 25544U 98067A   26356.50000000  .00016717  00000-0  10270-3 0  9005\n2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.49560000 10009';
  const place = { wxPlace: JSON.stringify({ name: 'Chicago', lat: 41.9, lon: -87.6 }) };
  for (const [view, data] of [['sky', TLE], ['earth', { features: [{ properties: { mag: 5.1, place: 'Off a coast', time: Date.now() }, geometry: { coordinates: [10, 10, 5] } }] }], ['launches', { results: [] }], ['overhead', { ac: [] }]]) {
    const p = await main({ store: { ...place, page: 'world', worldView: view }, over: { world_get: data }, clock: null });
    await p.locator(`.wd-seg [data-view="${view}"]`).click();
    await p.waitForTimeout(900);
    const text = await p.locator('.wd-body').innerText();
    if (/Something went wrong/.test(text)) bad.push(`${view} failed`);
    if (view === 'sky' && !/station/i.test(text)) bad.push('Sky says nothing of the space station');
    await p.context().close();
  }
  return bad;
};
T['A weather alert leaves the clock and the weather whole on every dashboard'] = async () => {
  const bad = [];
  const day = (event) => ({ now: { kind: 'rain', text: 'Heavy rain', temp: 52, hi: 58, lo: 41 }, hours: ['3 PM', '6 PM', '9 PM', '12 AM'].map((t) => ({ t, kind: 'rain', temp: 51 })), alert: { event, severity: 'Severe', ends: new Date(Date.now() + 7.2e6).toISOString() } });
  for (const [layout, size] of [['wide', [960, 230]], ['two', [960, 440]], ['compact', [720, 210]]]) {
    for (const style of ['core', 'retro']) {
      const p = await main({ file: 'dash.html', label: 'dash', size, wait: 700, store: { dashLayout: layout, dashPanels: ['today', 'pc'], style } });
      for (const event of ['Tornado Watch', 'Severe Thunderstorm Warning']) {
        await p.evaluate((d) => window.__emit('dash-day', d), day(event));
        await p.waitForTimeout(200);
        const cut = await p.evaluate(() => {
          const alert = document.querySelector('.t-alert'), box = alert.closest('.db-panel').getBoundingClientRect(), top = alert.getBoundingClientRect().top;
          return [...document.querySelectorAll('.t-time, .t-temp, .t-hours b, .t-alert')].filter((n) => {
            const r = n.getBoundingClientRect();
            return r.width && (r.top < box.top || r.bottom > (n === alert ? box.bottom : top) + 1);
          }).map((n) => n.className || 'an hour');
        });
        if (cut.length) bad.push(`${layout}, ${style}, ${event}: ${cut.join(', ')} cut off`);
      }
      await p.context().close();
    }
  }
  return bad;
};
T['Rain and snow fall in 60 pictures a second, never more, also beside the visualizer, and not unseen'] = async () => {
  const bad = [];
  for (const [wx, fast] of [['rain', false], ['snow', false], ['rain', true]]) {
    const p = await main({ size: [420, 600], store: { viz: '1', wxPlace: '{"name":"Chicago","lat":41.9,"lon":-87.6}', extras: '{"livingBg":true,"livingWx":true}' }, over: { weather: forecast(0, 0, Date.now() - 3_600_000) } });
    if (fast) { // a screen that offers about 170 pictures a second
      await p.addInitScript(() => {
        let queue = new Map(), id = 0;
        window.requestAnimationFrame = (fn) => { queue.set(++id, fn); return id; };
        window.cancelAnimationFrame = (n) => queue.delete(n);
        const chan = new MessageChannel();
        let next = performance.now();
        chan.port1.onmessage = () => {
          const now = performance.now();
          if (now >= next) { next = Math.max(next + 1000 / 170, now); const all = queue; queue = new Map(); for (const fn of all.values()) fn(now); }
          setTimeout(() => chan.port2.postMessage(0), 2);
        };
        chan.port2.postMessage(0);
      });
    }
    await p.evaluate((k) => { sessionStorage.setItem('debug', JSON.stringify({ wx: k, all: true })); }, wx);
    await p.reload();
    await p.waitForTimeout(1500);
    const moved = () => p.evaluate(async () => {
      let n = 0, offered = 0;
      const count = () => { offered++; if (offered) requestAnimationFrame(count); };
      requestAnimationFrame(count);
      const seen = new MutationObserver(() => { n++; });
      seen.observe(document.querySelector('.sky-fall'), { attributes: true, attributeFilter: ['style'] });
      const from = performance.now();
      await new Promise((r) => { setTimeout(r, 2000); });
      seen.disconnect();
      const secs = (performance.now() - from) / 1000, all = offered / secs;
      offered = -Infinity;
      return [Math.round(n / secs), Math.round(all)];
    });
    const name = `${wx}${fast ? ' on a fast screen' : ''}`;
    // A slow machine offers fewer than 60: rain must then take every one of them.
    const wrong = ([n, all]) => n > 62 || n < Math.min(60, all) * 0.9 || all < 25;
    let n = await moved();
    if (wrong(n)) bad.push(`${name} moved ${n[0]} times a second of ${n[1]} offered`);
    if (await p.evaluate(() => document.getAnimations().some((a) => a.playState === 'running'))) bad.push(`an animation redraws the window beside ${name}`);
    await p.evaluate((s) => { window.__media(s); setInterval(() => window.__emit('viz', Array.from({ length: 48 }, () => Math.random() * 255)), 33); }, SONG);
    await p.waitForTimeout(1500); // the song's colours have settled
    n = await moved();
    if (wrong(n)) bad.push(`${name} moved ${n[0]} times a second of ${n[1]} offered beside the visualizer`);
    if (process.env.SHOW) console.log(name, n);
    await p.evaluate(() => window.__emit('seen', false));
    n = await moved();
    if (n[0] > 0) bad.push(`${name} still falls unseen`);
    await p.context().close();
  }
  return bad;
};
T['Top story leaves no empty box when its picture is missing or blank'] = async () => {
  const bad = [];
  const news = { title: 'A paper', stories: [{ title: 'A story', link: 'https://a.example/1', summary: '', publishedMs: Date.now(), image: 'https://a.example/i.jpg' }] };
  const blank = 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  const real = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60">${'<rect width="80" height="60"/>'.repeat(12)}</svg>`)}`;
  for (const [pic, want] of [[null, false], [blank, false], [real, true]]) {
    const p = await main({ store: { page: 'mine', myCards: '["news-top"]' }, over: { news_fetch: news, news_image: pic } });
    await p.waitForTimeout(600);
    const [story, box, img] = await p.evaluate(() => ['.mp-story', '.mp-thumb', '.mp-thumb img'].map((q) => !!document.querySelector(q)));
    if (!story) bad.push('the story is missing');
    if (box !== want || img !== want) bad.push(want ? 'the picture is missing' : 'an empty box is left');
    await p.context().close();
  }
  return bad;
};
export default T;
