// The twelve bugs fixed in 1.9.1 (check-fixes.mjs).
import { browser, main, phone, SONG } from './harness.mjs';

const booted = (p) => p.evaluate(() => document.querySelectorAll('.rail-item.on').length > 0 && document.getElementById('app').className.includes('page-'));
const T = {};
const RUB = ['{}', '[null]', '5', '"x"', 'null', '[{}]', '{"a":null}', 'true', '[[1]]', '[{"id":3,"items":[null]}]', '{cut', ''];
T['Damaged saved lists never stop Aster'] = async () => {
  const bad = [];
  const keys = ['newsSources', 'railHidden', 'railOrder', 'myCards', 'myCardSizes', 'extras', 'launch', 'notes', 'moods', 'themeMine', 'focus', 'wxPlace'];
  const jobs = keys.flatMap((k) => RUB.map((r) => [k, r]));
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let j; (j = jobs.pop());) {
        const p = await main({ store: { [j[0]]: j[1] }, wait: 700 });
        for (const pg of ['launcher', 'notes', 'news', 'mine', 'settings'])
          await p.evaluate((x) => document.querySelector(`#rail [data-page="${x}"]`).click(), pg);
        if (!(await p.evaluate(() => document.getElementById('app').classList.contains('page-settings'))) || p.errs.length)
          bad.push(`${j[0]}=${j[1]}: ${p.errs[0] ?? 'dead'}`);
        await p.context().close();
      }
    }),
  );
  return bad;
};
T['The good parts of a damaged list survive'] = async () => {
  const p = await main({
    store: {
      notes: JSON.stringify([null, { id: 'n1', title: 'Keep', text: 'me', items: [null, { text: 'x', done: true }], edited: 5 }]),
      railHidden: '["news",null]',
    },
  });
  const s = await p.evaluate(() => [localStorage.notes, localStorage.railHidden]);
  return s[0].includes('Keep') && s[0].includes('"x"') && s[1] === '["news"]' ? [] : [JSON.stringify(s)];
};
const crcCode = async (p, s) =>
  p.evaluate(async (s2) => {
    const b = new TextEncoder().encode(JSON.stringify({ v: 1, app: '1.9.0', s: s2 }));
    const z = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const t = btoa(String.fromCharCode(...z))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    let c = 0xffffffff;
    for (const ch of t) {
      c ^= ch.charCodeAt(0);
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return `ASTER1-${t}-${((c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')}`;
  }, s);
const applyCode = async (p, code) => {
  await p.evaluate(() => document.querySelector('#rail [data-page="settings"]').click());
  await p.locator('.set-cat', { hasText: 'About' }).first().click();
  await p.locator('.sc-input').fill(code);
  await p.getByText('Check code').click();
  await p.waitForTimeout(300);
  const said = await p.locator('.sc-out').innerText();
  const go = p.locator('.sc-go');
  if (await go.count()) {
    await go.click();
    await p.waitForTimeout(1800);
  }
  return said;
};
T['A settings code with rubbish in it'] = async () => {
  const p = await main({ store: { theme: 'dark' } });
  const said = await applyCode(p, await crcCode(p, { theme: 'light', newsSources: '{}', railHidden: '{}', myCards: '[null]', extras: '5' }));
  const ok = await booted(p);
  const th = await p.evaluate(() => [localStorage.theme, localStorage.settingsTrial]);
  return ok && th[0] === 'light' && !th[1] && !p.errs.length ? [] : [JSON.stringify([ok, th, p.errs])];
};
T['A failed start puts the old settings back'] = async () => {
  // a crash saved.js can't foresee: a start that throws while the theme is light
  const p = await main({ store: { theme: 'dark' } });
  await p.addInitScript(() => {
    if (localStorage.theme === 'light') {
      const q = Document.prototype.querySelector;
      Document.prototype.querySelector = function (s) {
        if (s === '.pg-notes') throw new TypeError('boom');
        return q.call(this, s);
      };
    }
  });
  await applyCode(p, await crcCode(p, { theme: 'light' }));
  await p.waitForTimeout(1500);
  const s = await p.evaluate(() => [
    localStorage.theme,
    localStorage.settingsTrial ?? null,
    localStorage.settingsUndo ?? null,
    document.getElementById('toast').textContent,
  ]);
  return (await booted(p)) && s[0] === 'dark' && s[1] === null && s[2] === null && /old settings are back/.test(s[3]) ? [] : [JSON.stringify(s)];
};
const toKeys = async (p) => {
  await p.evaluate(() => document.querySelector('#rail [data-page="settings"]').click());
  await p.locator('.set-cat', { hasText: 'Keyboard' }).first().click();
};
const row = (p, t) => p.locator('.choice-row', { hasText: t }).locator('button').first();
T['Setting shortcuts'] = async () => {
  const bad = [];
  const p = await main();
  await toKeys(p);
  const keys = () => p.evaluate(() => localStorage.globalKeys ?? '{}');
  await row(p, 'Next song').click();
  await p.evaluate(() => document.querySelector('#rail [data-page="notes"]').click());
  await p.keyboard.press('Control+c');
  if ((await keys()) !== '{}') bad.push('page change: ' + (await keys()));
  await p.evaluate(() => {
    localStorage.globalKeys = '{}';
  });
  await toKeys(p);
  await row(p, 'Next song').click();
  await row(p, 'Previous song').click();
  await p.keyboard.press('Control+Alt+p');
  await p.waitForTimeout(100);
  await p.keyboard.press('Control+Alt+o');
  await p.waitForTimeout(100);
  if ((await keys()) !== '{"previous":"CommandOrControl+Alt+P"}') bad.push('second row: ' + (await keys()));
  for (const k of ['Shift+A', 'Control+c', 'Alt+F4']) {
    await row(p, 'Mute').click();
    await p.keyboard.press(k);
    await p.waitForTimeout(80);
    if ((await keys()).includes('mute')) bad.push('accepted ' + k);
  }
  await row(p, 'Mute').click();
  await p.locator('.set-cat', { hasText: 'About' }).first().click();
  await p.waitForTimeout(100);
  if (!(await p.locator('.sc-input').count())) bad.push('click on another category was swallowed');
  await p.keyboard.press('Control+Alt+m');
  await p.waitForTimeout(80);
  if ((await keys()).includes('mute')) bad.push('after category change');
  await toKeys(p);
  await row(p, 'Mute').click();
  await p.keyboard.press('Shift+F5');
  await p.waitForTimeout(80);
  if (!(await keys()).includes('Shift+F5')) bad.push('Shift+F5 refused: ' + (await keys()));
  await row(p, 'Like song').click();
  await p.keyboard.press('Escape');
  await p.keyboard.press('Control+Alt+l');
  if ((await keys()).includes('like')) bad.push('Esc');
  return bad.concat(p.errs);
};
T['Volume when the player goes away'] = async () => {
  const bad = [];
  const p = await main();
  await p.evaluate((s) => window.__media(s), SONG);
  const app80 = { available: true, level: 0.8, muted: false, scope: 'app', app: 'Spotify' },
    sys = { available: true, level: 0.15, muted: false, scope: 'system', app: '' };
  const sent = () => p.evaluate(() => window.__of('volume_set').filter((a) => a.level != null));
  await p.evaluate((v) => window.__emit('volume', v), app80);
  const wheel = () =>
    p.evaluate(() => document.getElementById('vol').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })));
  await wheel();
  await p.evaluate((v) => window.__emit('volume', v), sys);
  await p.waitForTimeout(100);
  await wheel();
  await p.waitForTimeout(100);
  let s = await sent();
  if (s.at(-1).level > 0.2) bad.push('wheel sent ' + s.at(-1).level);
  await p.evaluate((v) => window.__emit('volume', v), app80);
  await p.waitForTimeout(400);
  const b = await p.locator('#vol').boundingBox();
  const y = b.y + b.height / 2;
  await p.mouse.move(b.x + b.width * 0.7, y);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width * 0.75, y);
  await p.waitForTimeout(100);
  const n = (await sent()).length;
  await p.evaluate((v) => window.__emit('volume', v), sys);
  await p.mouse.move(b.x + b.width * 0.85, y, { steps: 4 });
  await p.mouse.up();
  await p.waitForTimeout(200);
  s = (await sent()).slice(n);
  if (s.length) bad.push('drag sent ' + JSON.stringify(s));
  const val = await p.locator('#vol').inputValue();
  if (val !== '15') bad.push('slider shows ' + val);
  await p.mouse.move(b.x + b.width * 0.2, y);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width * 0.3, y);
  await p.mouse.up();
  await p.waitForTimeout(100);
  if ((await sent()).length <= n) bad.push('a new drag does nothing');
  return bad.concat(p.errs);
};
T['A very long note'] = async () => {
  const bad = [];
  const notes = [
    { id: 'a', title: 'Small', text: 'one', items: [], edited: 1 },
    { id: 'b', title: 'Big', text: 'two', items: [], edited: 1 },
  ];
  const p = await main({ store: { notes: JSON.stringify(notes), noteOpen: 'b', page: 'notes' } });
  await p.evaluate(() => {
    const t = document.querySelector('.nt-text');
    t.value = 'x'.repeat(5_300_000);
    t.dispatchEvent(new Event('input'));
  });
  await p.waitForTimeout(700);
  await p.locator('.nt-tab', { hasText: 'Small' }).click();
  await p.locator('.nt-text').fill('changed');
  await p.waitForTimeout(800);
  const s = JSON.parse(await p.evaluate(() => localStorage.notes));
  if (s[0].text !== 'changed') bad.push('small note not saved');
  if (s[1]?.text !== 'two') bad.push('big note lost its last saved text');
  if (s[0].text === 'changed') {
    await p.locator('.nt-tab', { hasText: 'Big' }).click();
    await p.evaluate(() => {
      const t = document.querySelector('.nt-text');
      t.value = 'short';
      t.dispatchEvent(new Event('input'));
    });
    await p.waitForTimeout(700);
    if (JSON.parse(await p.evaluate(() => localStorage.notes))[1].text !== 'short') bad.push('not saved after shortening');
  }
  await p.locator('.nt-text').fill('');
  await p.locator('.nt-text').focus();
  await p.evaluate(() => document.execCommand('insertText', false, 'y'.repeat(120000)));
  const len = (await p.locator('.nt-text').inputValue()).length;
  if (len !== 100000) bad.push('paste kept ' + len);
  return bad.concat(p.errs);
};
T['Sleep at the end of the song'] = async () => {
  const bad = [];
  const run = async (steps, name, stops, ms = 300) => {
    const p = await main();
    await p.evaluate((s) => window.__media(s), SONG);
    await p.evaluate(() => window.__emit('volume', { available: true, level: 0.5, muted: false, scope: 'app', app: 'Spotify' }));
    await p.locator('.sleep-wrap > button').click();
    await p.locator('.sleep-wrap button', { hasText: 'End of this song' }).first().click();
    for (const s of steps) {
      await p.evaluate((x) => window.__media(x), { ...SONG, ...s });
      await p.waitForTimeout(150);
    }
    await p.waitForTimeout(ms);
    const did = await p.evaluate(() => window.__of('media_command').some((a) => /play/i.test(a.cmd.type)));
    if (did !== stops) bad.push(`${name}: paused=${did}`);
    bad.push(...p.errs);
  };
  await Promise.all([
    run([{ album: 'Late', trackKey: 'a2' }], 'late album', false),
    run([{ artist: '' }, {}], 'artist gone and back', false),
    run([{ title: '', trackKey: 'z' }, {}], 'one blank title', false, 3500),
    run([{ title: '', trackKey: 'z' }], 'stays blank', true, 3400),
    run([{ title: 'B', trackKey: 'b' }], 'next song', true),
    run([{ artist: 'Other', trackKey: 'c' }], 'same title, other artist', true),
  ]);
  return bad;
};
T['Focus timer while minimised'] = async () => {
  const p = await main({ clock: '2026-12-22T09:00:00-06:00' });
  await p.locator('.fc-btn-top').click();
  await p.locator('.fc-pre', { hasText: '25' }).click();
  await p.evaluate(() => window.__hide(true));
  await p.clock.runFor(24 * 60_000);
  const early = await p.evaluate(() => window.__osc);
  await p.clock.runFor(90_000);
  const s = await p.evaluate(() => [window.__osc, localStorage.focus ?? null]);
  await p.evaluate(() => window.__hide(false));
  await p.clock.runFor(100);
  const t = await p.evaluate(() => [document.getElementById('toast').textContent, document.getElementById('toast').classList.contains('show')]);
  return s[0] > early && s[1] === null && t[0] === 'Focus time is up' && t[1] ? p.errs : [JSON.stringify([early, s, t])];
};
T['Wake-up'] = async () => {
  const bad = [];
  const day = (days) => JSON.stringify({ on: true, time: '09:00', days });
  const p = await main({ clock: '2026-12-22T07:02:00-06:00', store: { wake: day([0, 1, 2, 3, 4, 5, 6]) } });
  const plays = () => p.evaluate(() => window.__of('media_command').filter((a) => /play/i.test(a.cmd.type)).length);
  await p.evaluate((s) => window.__media(s), { ...SONG, playing: false });
  await p.evaluate(() => document.querySelector('#rail [data-page="settings"]').click());
  await p.locator('.set-cat', { hasText: 'Today' }).first().click();
  const set = (v) =>
    p.evaluate((x) => {
      const i = document.querySelector('.wake-input');
      i.value = x;
      i.dispatchEvent(new Event('change'));
    }, v);
  await set('07:00');
  await p.clock.runFor(4 * 60_000);
  if (await plays()) bad.push('woke for a time just passed');
  await set('07:30');
  await p.clock.runFor(27 * 60_000);
  if ((await plays()) !== 1) bad.push('7:30 played ' + (await plays()));
  await p.evaluate((s) => window.__media(s), { ...SONG, playing: false });
  await p.clock.runFor(10 * 60_000);
  if ((await plays()) !== 1) bad.push('woke twice');
  await set('08:00');
  await p.clock.runFor(30 * 60_000);
  if ((await plays()) !== 2) bad.push('second time that day: ' + (await plays()));
  return bad.concat(p.errs);
};
const forecast = (mm, chance) => ({
  properties: {
    timeseries: Array.from({ length: 60 }, (_, i) => ({
      time: new Date(Date.UTC(2026, 11, 22, 6 + i)).toISOString(),
      data: {
        instant: { details: { air_temperature: 8, relative_humidity: 90, wind_speed: 3 } },
        next_1_hours: {
          summary: { symbol_code: 'heavyrain' },
          details: { precipitation_amount: mm, ...(chance == null ? {} : { probability_of_precipitation: chance }) },
        },
      },
    })),
  },
});
T['Rain in the forecast'] = async () => {
  const bad = [];
  for (const [mm, ch, want] of [
    [2, null, /1\.9 in of rain/],
    [0, null, /no rain/],
    [2, 64, /64% rain/],
  ]) {
    const p = await main({
      clock: '2026-12-22T00:10:00-06:00',
      over: { weather: forecast(mm, ch) },
      store: { wxPlace: '{"name":"Chicago","lat":41.9,"lon":-87.6}', myCards: '["day-today"]' },
    });
    await p.evaluate(() => document.querySelector('#rail [data-page="mine"]').click());
    await p.clock.runFor(3000);
    const t = await p.locator('.mp-card').innerText();
    if (!want.test(t)) bad.push(t.replace(/\n/g, ' '));
    bad.push(...p.errs);
  }
  return bad;
};
T['Updates found while hidden or offline'] = async () => {
  const bad = [];
  const u = { available: true, version: '9.9.9', notes: '', canInstall: true };
  const n = (p, c) => p.evaluate((x) => window.__of(x).length, c);
  let p = await main({ clock: '2026-12-22T09:00:00-06:00', over: { update_check: u } });
  await p.evaluate(() => window.__hide(true));
  await p.clock.runFor(3_600_000);
  if (await n(p, 'update_check')) bad.push('checked while hidden');
  await p.evaluate(() => window.__hide(false));
  await p.clock.runFor(5000);
  if ((await n(p, 'update_install')) !== 1) bad.push('hidden start: installs=' + (await n(p, 'update_install')));
  p = await main({ clock: '2026-12-22T09:00:00-06:00', over: { update_check: u } });
  await p.evaluate(() => window.__hide(true));
  await p.clock.runFor(3_600_000);
  await p.evaluate((s) => {
    window.__media(s);
    window.__hide(false);
  }, SONG);
  await p.clock.runFor(5000);
  if ((await n(p, 'update_install')) !== 0 || !(await p.locator('.al-card').count())) bad.push('playing: should only tell');
  p = await main({ clock: '2026-12-22T09:00:00-06:00' });
  await p.clock.runFor(60_000);
  await p.evaluate((x) => {
    window.__over.update_check = x;
  }, u);
  await p.clock.runFor(150_000);
  if ((await n(p, 'update_install')) !== 1) bad.push('offline start: installs=' + (await n(p, 'update_install')));
  p = await main({ clock: '2026-12-22T09:00:00-06:00', over: { update_check: u } });
  await p.clock.runFor(25_000);
  if ((await n(p, 'update_install')) !== 1) bad.push('normal start');
  return bad;
};
T['A note typed on the phone as it locks'] = async () => {
  const bad = [];
  for (const mode of ['ok', 'dead']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => bad.push(String(e)));
    const saves = [];
    let answer = true,
      socks = 0,
      closed = 0;
    let noteText = 'old';
    await p.routeWebSocket(/\/link/, (ws) => {
      socks++;
      ws.onClose(() => {
        closed++;
      });
      ws.onMessage((m) => {
        const d = JSON.parse(m);
        if (d.type === 'hello') ws.send(JSON.stringify({ type: 'ready', name: 'Phone', version: '1' }));
        if (d.type === 'get')
          ws.send(
            JSON.stringify({
              type: 'data',
              id: d.id,
              ok: true,
              data: d.what === 'notes' ? [{ id: 'n1', title: 'List', text: noteText, items: [], edited: 1 }] : null,
            }),
          );
        if (d.type === 'command' && answer) {
          saves.push(d.args.text);
          noteText = d.args.text;
          ws.send(JSON.stringify({ type: 'result', id: d.id, ok: true }));
        }
      });
    });
    await p.addInitScript(() => {
      localStorage.asterLinkKey = 'a'.repeat(64);
      window.__hidden = false;
      Object.defineProperty(document, 'hidden', { get: () => window.__hidden });
      window.__hide = (h) => {
        window.__hidden = h;
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
    await p.goto(`${phone}/phone.html`);
    await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelector('[data-go="notes"]').click());
    await p.waitForTimeout(300);
    await p.locator('[data-note]').click();
    await p.locator('.nt-text').fill('typed on the phone');
    if (mode === 'dead') answer = false;
    await p.evaluate(() => window.__hide(true));
    await p.waitForTimeout(mode === 'dead' ? 4600 : 500);
    if (!closed) bad.push(mode + ': link stayed open');
    answer = true;
    await p.evaluate(() => window.__hide(false));
    await p.waitForTimeout(700);
    if (saves.at(-1) !== 'typed on the phone' || saves.length !== 1) bad.push(`${mode}: saves ${JSON.stringify(saves)}`);
    if (!(await p.locator('.pg-notes').innerText()).includes(mode === 'ok' ? 'typed on the phone' : ''))
      bad.push(mode + ': page ' + (await p.locator('.pg-notes').innerText()));
    if (mode === 'dead' && !(await p.locator('.nt-text').count())) bad.push('dead: editor gone');
  }
  // back within a moment, before the link closes: the page still works
  return bad;
};

export default T;
