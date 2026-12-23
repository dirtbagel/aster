// Apple Music, videos in a browser, ignored apps and whose volume the slider sets (check-fixes.mjs).
import { main, setting, SONG } from './harness.mjs';

const T = {};
const FOX = { ...SONG, sources: [{ id: '308046B0AF4A39CB', name: 'Firefox' }], active: '308046B0AF4A39CB', activeName: 'Firefox', video: true, rate: 1 };
/** Shows a cover: `w` × `h`, `side` all over and `mid` in a box in the middle. */
const cover = (p, key, w, h, side, mid, box, inside = false) => p.evaluate(([k, cw, ch, s, m, [x, y, bw, bh], coverInside]) => {
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const c = cv.getContext('2d');
  c.fillStyle = s; c.fillRect(0, 0, cw, ch);
  c.fillStyle = m; c.fillRect(x, y, bw, bh);
  window.__emit('art', { trackKey: k, coverInside, dataUrl: cv.toDataURL('image/jpeg', 0.95) });
}, [key, w, h, side, mid, box, inside]);
const shown = (p) => p.evaluate(async () => {
  const n = document.getElementById('art-img'), i = new Image();
  i.src = n.src; await i.decode();
  const r = n.getBoundingClientRect(), a = document.getElementById('art').getBoundingClientRect();
  return { w: i.naturalWidth, h: i.naturalHeight, shape: r.width / r.height, inside: r.width <= a.width * 1.03 && r.height <= a.height * 1.03, wide: n.classList.contains('wide') };
});

T['A video shows its whole picture, without black bars'] = async () => {
  const bad = [], p = await main({ store: { page: 'music' } });
  const go = async (key, ...a) => { await p.evaluate(([s, k]) => window.__media({ ...s, title: k, trackKey: k }), [FOX, key]); await cover(p, key, ...a); await p.waitForTimeout(1300); return shown(p); };
  let s = await go('wide', 1280, 720, '#a03030', '#30a0c0', [200, 200, 300, 200]);
  if (!s.wide || !s.inside || Math.abs(s.shape - 16 / 9) > 0.03) bad.push(`wide: ${JSON.stringify(s)}`);
  s = await go('bars', 480, 360, '#000000', '#c07020', [0, 45, 480, 270]);
  if (s.w !== 480 || s.h !== 270) bad.push(`black bars: ${JSON.stringify(s)}`);
  s = await go('dark', 480, 360, '#203040', '#c07020', [100, 100, 100, 100]);
  if (s.h !== 360) bad.push(`a 4:3 picture without bars was cut: ${JSON.stringify(s)}`);
  s = await go('topic', 1280, 720, '#404040', '#20a060', [280, 0, 720, 720], true);
  if (s.w !== 720 || s.h !== 720 || s.wide) bad.push(`a cover inside: ${JSON.stringify(s)}`);
  s = await go('square', 640, 640, '#404040', '#20a060', [0, 0, 200, 200]);
  if (s.wide || Math.abs(s.shape - 1) > 0.03) bad.push(`square: ${JSON.stringify(s)}`);
  if (await p.evaluate(() => window.__of('cover_art').some((a) => a.title !== 'topic' && a.title !== 'square'))) bad.push('a song’s cover was looked up for a video');
  return bad.concat(p.errs);
};
T['A video is only looked up when its card is turned, under its song’s own name'] = async () => {
  const bad = [], p = await main({ store: { page: 'music' }, over: { track_info: { features: null, credits: [] } } });
  await p.evaluate((s) => window.__media({ ...s, title: 'Rick Astley - Never Gonna Give You Up (Official Video) [4K]', artist: 'RickAstleyVEVO' }), FOX);
  await p.waitForTimeout(5600);
  if (await p.evaluate(() => window.__of('track_info').length)) bad.push('looked up without being asked');
  await p.evaluate(() => document.getElementById('art').click());
  await p.waitForTimeout(400);
  const [a] = await p.evaluate(() => window.__of('track_info'));
  if (a?.title !== 'Never Gonna Give You Up' || a?.artist !== 'Rick Astley') bad.push(JSON.stringify(a));
  return bad.concat(p.errs);
};
T['A video played faster keeps its time'] = async () => {
  const p = await main({ store: { page: 'music' } });
  await p.evaluate((s) => window.__emit('media', { ...s, rate: 2, positionMs: 60000, updatedAtMs: Date.now() - 10000 }), FOX);
  const at = await p.locator('#elapsed').textContent();
  return /^1:2[01]$/.test(at) ? p.errs : [`shows ${at}`];
};
T['Apps can be ignored in Settings, and stay so'] = async () => {
  const bad = [], p = await main();
  const sent = () => p.evaluate(() => window.__of('media_command').map((a) => a.cmd).filter((c) => c.type === 'ignore').at(-1)?.names);
  if (JSON.stringify(await sent()) !== '[]') bad.push('Windows’ side is not told at the start');
  await setting(p, 'music/ignored');
  await p.evaluate((s) => window.__media(s), FOX); // shows up while the page is open
  const row = p.locator('.set-pane[data-path="music/ignored"] .set-action', { hasText: 'Firefox' });
  await row.locator('button').click();
  if (JSON.stringify(await sent()) !== '["Firefox"]') bad.push(`sent ${JSON.stringify(await sent())}`);
  if (!/Ignored/.test(await row.textContent()) || !/Show again/.test(await row.textContent())) bad.push(await row.textContent());
  await p.evaluate((s) => window.__media({ ...s, sources: [], active: null, title: '', artist: '', ignored: ['Firefox'], playing: false }), FOX);
  await p.evaluate(() => document.getElementById('source').click());
  if (!/ignore.*Firefox/.test(await p.evaluate(() => document.getElementById('source-menu')?.textContent ?? document.querySelector('.source-wrap .menu').textContent))) bad.push('the source menu does not say why it is empty');
  await p.reload();
  await p.waitForTimeout(1200);
  const kept = await p.evaluate(() => window.__of('media_command').map((a) => a.cmd));
  const i = kept.findIndex((c) => c.type === 'ignore'), r = kept.findIndex((c) => c.type === 'refresh');
  if (kept[i]?.names?.[0] !== 'Firefox' || i > r) bad.push(`after a restart: ${JSON.stringify(kept)}`);
  return bad.concat(p.errs);
};
T['With no app to set, the volume slider is greyed out'] = async () => {
  const bad = [], p = await main({ store: { page: 'music' } });
  const look = () => p.evaluate(() => ({ off: document.getElementById('vol').disabled && document.getElementById('mute').disabled, seen: document.getElementById('volume').checkVisibility(), o: getComputedStyle(document.getElementById('vol')).opacity }));
  const none = { available: false, level: 0, muted: false, app: '' };
  for (const at of ['start', 'gone']) {
    const l = await look();
    if (!l.off || !l.seen || Number(l.o) > 0.5) bad.push(`${at}: ${JSON.stringify(l)}`);
    await p.evaluate((v) => window.__emit('volume', v), { available: true, level: 0.6, muted: false, app: 'Firefox' });
    const on = await look();
    if (on.off || Number(on.o) < 0.9) bad.push(`${at}, then an app: ${JSON.stringify(on)}`);
    await p.evaluate((v) => window.__emit('volume', v), none);
  }
  return bad.concat(p.errs);
};
T['The set-up page shows once after an update, and changes nothing by itself'] = async () => {
  const bad = [];
  const kept = { style: 'retro', theme: 'light', dull: '0', viz: '0', ignoredApps: ['Firefox'], playerApps: ['Firefox', 'Spotify'] };
  const p = await main({ store: { ...kept, setupFor: '2.1.1' }, wait: 1500 });
  await p.locator('.su-ov').waitFor({ timeout: 4000 });
  const said = await p.locator('.su-ov').textContent();
  for (const w of ['is installed', 'as you left it', 'Style', 'Dull mode', 'Ignore web browsers', 'Firefox', 'Open at login']) if (!said.includes(w)) bad.push(`no “${w}”`);
  const now = () => p.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), Object.keys(kept));
  const before = JSON.stringify(Object.values(kept).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))));
  if (JSON.stringify(await now()) !== before) bad.push(`opening changed ${JSON.stringify(await now())}`);
  await p.locator('.su-ov [role="switch"]', { hasText: 'Ignore web browsers' }).click();
  if (!(await p.locator('.su-ov .set-action', { hasText: 'Firefox' }).textContent()).includes('Ignored')) bad.push('the list does not follow the switch');
  if (!(await p.evaluate(() => JSON.parse(localStorage.getItem('ignoredApps')).includes('Edge')))) bad.push('browsers are not ignored');
  await p.locator('.su-ov [role="switch"]', { hasText: 'Ignore web browsers' }).click();
  await p.locator('.su-foot button', { hasText: 'Done' }).click();
  if (await p.locator('.su-ov').count()) bad.push('Done leaves it open');
  await p.reload();
  await p.waitForTimeout(1500);
  if (await p.locator('.su-ov').count()) bad.push('it shows again');
  return bad.concat(p.errs);
};
T['Settings can show the set-up page, and Esc closes it'] = async () => {
  const bad = [], p = await main();
  if (await p.locator('.su-ov').count()) bad.push('shown for a version already set up');
  await setting(p, 'general');
  await p.locator('.set-action', { hasText: 'Set-up page' }).locator('button').click();
  await p.locator('.su-ov').waitFor({ timeout: 3000 });
  await p.keyboard.press('Escape');
  if (await p.locator('.su-ov').count()) bad.push('Esc leaves it open');
  return bad.concat(p.errs);
};
export default T;
