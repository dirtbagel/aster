// Opens the built app in a real browser and walks through it, so a mistake that stops Aster
// from starting (or a page from opening) fails the build instead of reaching anyone:
//   npm run build && npm run check
// Windows itself is stood in for by fake-tauri.js. It uses Edge, the browser inside WebView2,
// or the one in CHECK_BROWSER.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = (dir) => new Promise((done) => {
  const s = createServer((req, res) => {
    const file = join(root, dir, new URL(req.url, 'http://x').pathname);
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  }).listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() }));
});

const problems = [];
const expect = (ok, what) => { if (!ok) problems.push(what); };
const browser = await chromium.launch(process.env.CHECK_BROWSER ? { executablePath: process.env.CHECK_BROWSER } : { channel: 'msedge' });
const app = await serve('dist'), phone = await serve('dist-phone');

async function open(name, url, label, size = { width: 1100, height: 800 }, saved = {}) {
  const context = await browser.newContext({ viewport: size });
  await context.addInitScript(`window.__label = ${JSON.stringify(label)}; for (const [k, v] of Object.entries(${JSON.stringify(saved)})) localStorage.setItem(k, v);`);
  if (label) await context.addInitScript({ path: join(root, 'scripts/fake-tauri.js') });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.stack ?? e}`));
  // The browser's very first page can take a while on a busy build machine.
  await page.goto(url, { timeout: 30000 });
  await page.waitForTimeout(1500);
  return page;
}

const SONG = {
  sources: [{ id: 'Spotify.exe', name: 'Spotify' }], active: 'Spotify.exe', activeName: 'Spotify', following: true,
  title: 'A Test Song', artist: 'Somebody', album: 'An Album', playing: true, positionMs: 30000, durationMs: 240000,
  canPlayPause: true, canNext: true, canPrev: true, canSeek: true, canShuffle: true, canRepeat: true, shuffle: false, repeat: 'none', trackKey: 'a',
};

async function walkMain(name, saved = {}) {
  const main = await open(name, `${app.url}/index.html`, 'main', undefined, saved);
  await main.evaluate((s) => window.__emit('media', { ...s, updatedAtMs: Date.now() }), SONG);
  expect(await main.locator('#title').textContent() === SONG.title, 'The song playing does not show');
  const pages = await main.locator('#rail [data-page]').evaluateAll((all) => all.map((b) => b.dataset.page));
  expect(pages.length === 9, `The sidebar has ${pages.length} pages, not 9`);
  for (const p of pages) {
    await main.evaluate((id) => document.querySelector(`#rail [data-page="${id}"]`).click(), p);
    await main.waitForTimeout(250);
    expect(await main.evaluate((id) => document.getElementById('app').classList.contains(`page-${id}`), p), `The ${p} page does not open`);
  }
  // Every Settings topic, then search, which builds them all
  const cats = main.locator('.set-cat:visible');
  for (let c = 0; c < await cats.count(); c++) {
    await cats.nth(c).click();
    for (let t = 0, n = await main.locator('.set-sub:visible').count(); t < Math.max(1, n); t++) {
      if (n) await main.locator('.set-sub:visible').nth(t).click();
      const name = await main.locator('.set-dt').textContent();
      expect(await main.locator('.set-pane .set-card > :not([hidden])').count() > 0, `Settings › ${name} is empty`);
      expect(await main.locator('.set-pane').count() === 1, `Settings › ${name} built other topics too`);
    }
  }
  await main.locator('.set-search input').fill('rain');
  expect(await main.locator('.set-hit:not([hidden]) .set-card > :not(.set-miss):not([hidden])').count() > 0, 'Searching Settings for "rain" finds nothing');
  expect(!(await main.locator('.set-gt').allTextContents()).includes('More'), 'A setting has no place in set-panes.js and landed under General › More');
  // A narrow window after a search: a topic still has its way back, and it stays put while you scroll
  await main.setViewportSize({ width: 637, height: 700 });
  await main.locator('.rail-mark').click();
  await main.locator('.set-detail').evaluate((d) => d.scrollTo(0, 9999));
  await main.locator('.set-back').click();
  await main.locator('.set-back').click();
  expect(await main.locator('.set-cats').isVisible(), 'Settings has no way back to its list in a narrow window');
}

async function walk() {
  await walkMain('Main window');
  await walkMain('Main window, Retromorphism', { style: 'retro' });

  // ---------- The other windows, and the phone ----------
  const dash = await open('Dashboard', `${app.url}/dash.html`, 'dash', { width: 900, height: 260 });
  await dash.evaluate((s) => window.__emit('media', { ...s, updatedAtMs: Date.now() }), SONG);
  await dash.waitForTimeout(400);
  expect((await dash.locator('body').innerText()).includes(SONG.title), 'The dashboard does not show the song');
  await open('Overlay ticker', `${app.url}/ticker.html`, 'ticker', { width: 600, height: 60 });
  const mobile = await open('Phone page', `${phone.url}/phone.html`, '', { width: 390, height: 844 });
  expect((await mobile.locator('body').innerText()).trim().length > 0, 'The phone page is blank');
}
// A page that never started leaves nothing to click; what went wrong is already in the list.
await walk().catch((e) => problems.push(`Stopped: ${e.message.split('\n')[0]}`));

await browser.close();
app.close();
phone.close();
if (problems.length) {
  console.error(`Aster has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log('Aster starts, and every page and Settings topic opens.');
