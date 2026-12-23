// What 2.1.1 made lighter (check-fixes.mjs).
import { main, SONG } from './harness.mjs';

const T = {};
/** Plays a made-up song whose cover is `w` × `h` pixels, mostly of `colour`. */
const play = (p, name, colour, w = 640, h = 640) => p.evaluate(([s, key, c, cw, ch]) => {
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const x = cv.getContext('2d');
  x.fillStyle = c; x.fillRect(0, 0, cw, ch);
  x.fillStyle = '#d8b040'; x.fillRect(0, 0, cw / 4, ch / 4);
  window.__media({ ...s, title: key, trackKey: key, playing: true });
  window.__emit('art', { trackKey: key, dataUrl: cv.toDataURL('image/jpeg') });
}, [SONG, name, colour, w, h]);

T['A new song eases the colours in a few steps, not at every refresh'] = async () => {
  const bad = [];
  for (const [file, root] of [['index.html', 'app'], ['dash.html', 'dash']]) {
    const p = await main({ file, label: file === 'index.html' ? 'main' : 'dash' });
    await play(p, 'one', '#b02020');
    await p.waitForTimeout(1800);
    await p.evaluate((id) => {
      const n = document.getElementById(id);
      window.__c = [n.style.getPropertyValue('--c1')];
      new MutationObserver(() => { const c = n.style.getPropertyValue('--c1'); if (c !== window.__c.at(-1)) window.__c.push(c); }).observe(n, { attributes: true, attributeFilter: ['style'] });
    }, root);
    await play(p, 'two', '#2040c0');
    await p.waitForTimeout(500);
    const fades = await p.evaluate(() => document.getAnimations().filter((a) => a.transitionProperty?.startsWith('--')).length);
    if (fades) bad.push(`${file}: ${fades} colours change at every refresh`);
    await p.waitForTimeout(1600);
    const seen = await p.evaluate(() => window.__c);
    if (seen.length < 8 || seen.length > 22) bad.push(`${file}: ${seen.length} steps`);
    const [r, , b] = seen.at(-1).slice(1).match(/../g).map((v) => parseInt(v, 16));
    if (b < r) bad.push(`${file}: ended on ${seen.at(-1)}, not the new song's blue`);
    if (await p.locator('.tinting').count()) bad.push(`${file}: still easing`);
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.evaluate(() => { window.__c = [window.__c.at(-1)]; });
    await play(p, 'three', '#20a040');
    await p.waitForTimeout(700);
    if ((await p.evaluate(() => window.__c.length)) !== 2) bad.push(`${file}: with animations off the colours still ease`);
    bad.push(...p.errs);
    await p.context().close();
  }
  return bad;
};
T['A large cover is made smaller once, and its blurred backs use a small copy'] = async () => {
  const p = await main();
  await play(p, 'wide', '#308060', 1920, 800);
  await p.waitForTimeout(900);
  const [shown, thumb, back, from] = await p.evaluate(async () => {
    const wide = async (src) => { const i = new Image(); i.src = src; await i.decode(); return i.naturalWidth; };
    const url = (n, k) => n.style.getPropertyValue(k).slice(5, -2);
    const art = document.querySelector('.art');
    return [await wide(document.getElementById('art-img').src), await wide(document.getElementById('np-thumb-img').src), await wide(url(art, '--art-fill')), art.dataset.coverFrom];
  });
  return shown === 1200 && thumb === 1200 && back === 160 && from === 'Windows, 1920px' ? p.errs : [JSON.stringify([shown, thumb, back, from])];
};
T['Endless animations keep to 60 a second, and rest unseen'] = async () => {
  const bad = [];
  const p = await main({ size: [420, 800], store: { extras: '{"coverMotion":true}' } });
  await p.evaluate((s) => window.__media({ ...s, artist: 'An artist with a name that is far too long for any window it could ever be shown in', playing: true }), SONG);
  await play(p, 'moving', '#804020');
  await p.waitForTimeout(2000);
  const moved = () => p.evaluate(async () => {
    const loops = document.getAnimations().filter((a) => a.effect.getTiming().iterations === Infinity);
    const n = new Map(loops.map((a) => [a, { at: a.currentTime, times: 0 }]));
    const until = performance.now() + 1000;
    while (performance.now() < until) {
      await new Promise((r) => { setTimeout(r, 2); });
      for (const [a, m] of n) if (a.currentTime !== m.at) { m.at = a.currentTime; m.times++; }
    }
    return [...n].map(([a, m]) => [a.animationName, a.playState, m.times]);
  });
  const on = await moved();
  if (!on.some(([name]) => name === 'cover-drift')) bad.push(`the cover does not drift: ${JSON.stringify(on)}`);
  for (const [name, state, times] of on) if (state !== 'paused' || times > 62 || times < 10) bad.push(`${name} is ${state} and moved ${times} times in a second`);
  await p.evaluate(() => window.__emit('seen', false));
  await p.waitForTimeout(200);
  for (const [name, , times] of await moved()) if (times > 1) bad.push(`${name} moves unseen`);
  return bad.concat(p.errs);
};
T['Each star drifts at a speed of its own'] = async () => {
  const p = await main({ store: { page: 'music' } });
  const speeds = await p.evaluate(async () => {
    const at = new Map(); // a star keeps its place across → where it was down the page, and when
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function note(pic, x, y, ...more) {
      if (this.canvas.closest('.music-stars')) at.set(x, [...(at.get(x) ?? []), [performance.now(), y]]);
      return draw.call(this, pic, x, y, ...more);
    };
    await new Promise((r) => { setTimeout(r, 2500); });
    CanvasRenderingContext2D.prototype.drawImage = draw;
    return [...at.values()].filter((s) => s.length > 20 && s.at(-1)[1] > s[0][1]).map((s) => ((s.at(-1)[1] - s[0][1]) / (s.at(-1)[0] - s[0][0])) * 1000);
  });
  speeds.sort((a, b) => a - b);
  const slow = speeds[Math.floor(speeds.length * 0.1)], quick = speeds[Math.floor(speeds.length * 0.9)];
  return speeds.length > 20 && quick > slow * 1.5 ? p.errs : [`${speeds.length} stars, most between ${slow?.toFixed(1)} and ${quick?.toFixed(1)} pixels a second`];
};
export default T;
