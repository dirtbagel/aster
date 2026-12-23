// What 2.1 must not lose or bring back (check-fixes.mjs).
import { goTo, main } from './harness.mjs';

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
export default T;
