// Settings › About › Test tools › Window size (2.4): each way of setting the size asks Windows for the right one.
import { main, setting } from './harness.mjs';

const T = {};
// A 1920 × 1080 screen at 100%, 22 inches or so (100 pixels to the inch), with a 40 px taskbar.
const over = (more = {}) => ({
  'plugin:window|current_monitor': { name: 'A', scaleFactor: 1, position: { x: 0, y: 0 }, size: { width: 1920, height: 1080 }, workArea: { position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } } },
  'plugin:window|inner_size': { width: 600, height: 800 }, 'plugin:window|inner_position': { x: 1000, y: 0 }, 'plugin:window|outer_position': { x: 992, y: 0 },
  screen_ppi: 100, ...more,
});
const open = async (more, store = {}) => { const p = await main({ over: over(more), store }); await setting(p, 'about/test'); return p; };
const by = (p, name) => p.getByRole('radio', { name, exact: true }).click();
async function resize(p, [aName, a], [bName, b]) {
  await p.getByLabel(aName, { exact: true }).fill(String(a));
  await p.getByLabel(bName, { exact: true }).fill(String(b));
  await p.getByLabel(bName, { exact: true }).press('Enter');
  await p.waitForTimeout(200);
  return sizeAsked(p);
}
// What Windows was last asked for, as it would receive it.
const asked = (p, cmd) => p.evaluate((c) => { const a = window.__of(c).at(-1); return a ? JSON.parse(JSON.stringify(a.value)).Physical : null; }, `plugin:window|${cmd}`);
const sizeAsked = async (p) => { const s = await asked(p, 'set_size'); return s ? `${s.width}x${s.height}` : 'nothing'; };
const same = (bad, what, got, want) => { if (got !== want) bad.push(`${what}: ${got}, not ${want}`); };

T['Window size in pixels, kept on the screen'] = async () => {
  const bad = [], p = await open();
  const px = (w, h) => resize(p, ['Width in pixels', w], ['Height in pixels', h]);
  same(bad, '640 × 1000', await px(640, 1000), '640x1000');
  same(bad, 'moved though it fits', await p.evaluate(() => window.__of('plugin:window|set_position').length), 0);
  same(bad, 'wide', await px(1280, 760), '1280x760');
  same(bad, 'slides back to', (await asked(p, 'set_position'))?.x, 632);
  same(bad, 'too small', await px(10, 10), '320x520');
  same(bad, 'too big', await px(9000, 9000), '1920x1040');
  return bad.concat(p.errs);
};

T['Window size in inches, with the screen’s size corrected'] = async () => {
  const bad = [], p = await open();
  await by(p, 'Inches');
  const size = ['Width in inches', 6.4], tall = ['Height in inches', 9];
  await p.waitForTimeout(200);
  same(bad, 'screen', await p.getByLabel('Screen size in inches').inputValue(), '22.03');
  same(bad, 'inches', await resize(p, size, tall), '640x900');
  await p.getByLabel('Screen size in inches').fill('44.06');
  await p.getByLabel('Screen size in inches').press('Tab');
  await p.waitForTimeout(200);
  same(bad, 'on a screen twice as big', await resize(p, ['Width in inches', 12.8], ['Height in inches', 18]), '640x900');
  const q = await open({ screen_ppi: null });
  await by(q, 'Inches');
  await q.waitForTimeout(200);
  same(bad, 'on a screen of unknown size', await resize(q, size, tall), 'nothing');
  return bad.concat(p.errs, q.errs);
};

T['Window size by aspect ratio'] = async () => {
  const bad = [], p = await open();
  await by(p, 'Aspect ratio');
  const shape = (w, h) => resize(p, ['Ratio, width', w], ['Ratio, height', h]);
  same(bad, '3:4 keeping the width', await shape(3, 4), '600x800');
  same(bad, '16:9 too short, so bigger', await shape(16, 9), '924x520');
  same(bad, '9:16 too tall, so smaller', await shape(9, 16), '585x1040');
  await by(p, 'Height');
  await by(p, '1:1');
  await p.getByRole('button', { name: 'Resize' }).click();
  await p.waitForTimeout(200);
  same(bad, '1:1 keeping the height', await sizeAsked(p), '800x800');
  return bad.concat(p.errs);
};

T['A locked window keeps its size'] = async () => {
  const bad = [], p = await open({}, { locked: '1' });
  same(bad, 'locked', await resize(p, ['Width in pixels', 700], ['Height in pixels', 700]), 'nothing');
  return bad.concat(p.errs);
};

export default T;
