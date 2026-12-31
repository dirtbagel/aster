// What counts as listening, this week's play time on the Launcher, My page's layout and the sky's
// top edge (check-fixes.mjs).
import { goTo, main, SONG } from './harness.mjs';

const T = {};
const NOW = '2026-12-30T18:00:00Z'; // a Wednesday, noon in Chicago
const PLACE = { name: 'Chicago', lat: 41.88, lon: -87.63 };
const GAMES = ['Hades', 'Celeste', 'Doom'].map((name, i) => ({ name, path: `steam://rungameid/${i}`, icon: null, source: 'Steam', steamId: null, folder: name }));

T['Only music apps count as listening'] = async () => {
  const bad = [], p = await main({ clock: NOW });
  const play = async (name, title) => {
    await p.evaluate(([s, n, t]) => window.__media({ ...s, activeName: n, active: n, title: t, trackKey: t }), [SONG, name, title]);
    await p.clock.runFor(120_000);
  };
  for (const [n, t] of [['Firefox', 'Video'], ['Chrome app', 'Page'], ['Discord', 'Call'], ['VLC', 'Film'], ['Spotify', 'One'], ['TIDAL', 'Two'], ['Apple Music', 'Three'], ['Edge', 'Clip']]) await play(n, t);
  await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  const { songs, sec, first } = await p.evaluate(() => {
    const log = JSON.parse(localStorage.getItem('listenLog'));
    return { songs: JSON.parse(localStorage.getItem('listenSongs')).s.map((s) => s[0]), sec: Object.values(log.days).flat().reduce((a, b) => a + b, 0), first: log.first?.title };
  });
  if (songs.join() !== 'One,Two,Three') bad.push(`counted ${songs}`);
  if (Math.abs(sec - 360) > 5) bad.push(`${sec} seconds, not 360`);
  if (first !== 'One') bad.push(`first song ${first}`);
  return bad.concat(p.errs);
};
T['Each game says how long it was played this week'] = async () => {
  const bad = [];
  const playLog = { d: { '2026-12-27': { 'steam://rungameid/2': 6000 }, '2026-12-28': { 'steam://rungameid/0': 1500, '~hades': 60 }, '2026-12-30': { 'steam://rungameid/0': 960, 'steam://rungameid/1': 60 } }, n: {}, l: {} };
  const p = await main({ clock: NOW, store: { page: 'launcher', playLog }, over: { game_library: GAMES } });
  const said = () => p.evaluate(() => [...document.querySelectorAll('.lg-tile')].map((b) => { const n = b.querySelector('.lg-week'); return n.checkVisibility() ? n.textContent : ''; }));
  const got = await said();
  if (got.join('|') !== 'Played 42 minutes this week|Played 1 minute this week|') bad.push(got.join('|'));
  const at = await p.evaluate(() => { const c = document.querySelector('.lg-cover').getBoundingClientRect(), n = document.querySelector('.lg-week').getBoundingClientRect(); return [c.right - n.right, c.bottom - n.bottom]; });
  if (at.some((x) => x < 0 || x > 10)) bad.push(`not in the corner: ${at}`);
  return bad.concat(p.errs);
};
T['My page: the player can be resized and moved, and stays so'] = async () => {
  const bad = [], p = await main({ store: { page: 'mine' }, size: [1400, 900] });
  await p.evaluate((s) => window.__media(s), SONG);
  const look = () => p.evaluate(() => ({ cover: document.querySelector('.mp-player .np-thumb').getBoundingClientRect().width, above: document.querySelector('.mp-player').getBoundingClientRect().top < document.querySelector('.mp-grid').getBoundingClientRect().top, wide: document.querySelector('.pg-mine').getBoundingClientRect().width }));
  const was = await look();
  if (await p.locator('.mp-opts').isVisible()) bad.push('the choices show while not editing');
  await p.locator('.mp-edit').click();
  const pick = (key, v) => p.locator(`.mp-opt[data-key="${key}"] [data-v="${v}"]`).click();
  await pick('myPlayerSize', 'small');
  const small = await look();
  await pick('myPlayerSize', 'large');
  await pick('myPlayerPlace', 'bottom');
  await pick('myPageWidth', 'wide');
  const large = await look();
  if (!(small.cover < was.cover && was.cover < large.cover)) bad.push(`covers ${small.cover}, ${was.cover}, ${large.cover}`);
  if (!was.above || large.above) bad.push('the player did not move below the cards');
  if (large.wide <= was.wide) bad.push('the page did not get wider');
  await p.reload();
  await p.waitForTimeout(1200);
  const again = await look();
  if (JSON.stringify(again) !== JSON.stringify(large)) bad.push(`after a restart: ${JSON.stringify(again)}`);
  await p.locator('.mp-edit').click();
  await p.locator('.mp-reset').click();
  if ((await look()).above) bad.push('reset without asking');
  await p.locator('.mp-reset').click();
  await p.waitForTimeout(400);
  const back = await look();
  if (JSON.stringify(back.cover) !== JSON.stringify(was.cover) || !back.above) bad.push(`after reset: ${JSON.stringify(back)}`);
  return bad.concat(p.errs);
};
T['My page: no player size runs past the page'] = async () => {
  const bad = [];
  for (const style of ['core', 'retro']) {
    const p = await main({ store: { page: 'mine', style } });
    await p.evaluate((s) => { window.__media(s); document.querySelector('.mp-edit').click(); }, SONG);
    for (const w of [320, 420, 700, 1100]) {
      await p.setViewportSize({ width: w, height: 900 });
      for (const size of ['small', 'medium', 'large']) {
        await p.locator(`.mp-opt [data-v="${size}"]`).click();
        await p.waitForTimeout(150);
        const over = await p.evaluate(() => {
          const r = document.querySelector('.pg-mine').getBoundingClientRect().right;
          return [...document.querySelectorAll('.mp-player button, .mp-player input, .mp-opts button')].filter((b) => b.checkVisibility() && b.getBoundingClientRect().right > r + 1).map((b) => b.id || b.textContent);
        });
        if (over.length) bad.push(`${style} ${size} at ${w}: ${over}`);
      }
    }
    bad.push(...p.errs);
  }
  return bad;
};
T['World › Sky has no pale line along its top'] = async () => {
  const p = await main({ clock: NOW, store: { page: 'world', worldView: 'sky', wxPlace: PLACE } });
  await goTo(p, 'world');
  await p.clock.runFor(1000);
  const b = await p.evaluate(() => { const s = getComputedStyle(document.querySelector('.wd-sky')); return parseFloat(s.borderTopWidth); });
  return b ? [`a ${b}px border, which the sky's gradient starts again under`] : p.errs;
};

export default T;
