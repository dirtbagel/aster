// What the per-fix checks share (check-fixes.mjs): the built app, the built phone page and Aster's
// own source files, opened in a real browser with fake-tauri.js standing in for Windows.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer as sourceServer } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = (dir) => new Promise((done) => {
  const s = createServer((req, res) => {
    const file = join(root, dir, new URL(req.url, 'http://x').pathname);
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  }).listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`));
});

export const app = await serve('dist');
export const phone = await serve('dist-phone');
const source = await sourceServer({ root, logLevel: 'silent', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } });
await source.listen();
const sourceUrl = `http://127.0.0.1:${source.httpServer.address().port}`;
export const browser = await chromium.launch(process.env.CHECK_BROWSER ? { executablePath: process.env.CHECK_BROWSER } : { channel: 'msedge' });
// Each check's windows are closed when it ends: left open they keep drawing, and slow the rest.
const opened = new AsyncLocalStorage();
export const newWindow = async (options) => {
  const ctx = await browser.newContext(options);
  opened.getStore()?.push(ctx);
  return ctx;
};

export const SONG = {
  sources: [{ id: 'Spotify.exe', name: 'Spotify' }], active: 'Spotify.exe', activeName: 'Spotify', following: true,
  title: 'A', artist: 'Som', album: '', playing: true, positionMs: 30000, durationMs: 240000,
  canPlayPause: true, canNext: true, canPrev: true, canSeek: true, canShuffle: true, canRepeat: true, shuffle: false, repeat: 'none', trackKey: 'a',
};

// In the page: notes every command sent to Windows (__of), answers some with what a check asks for
// (__over), plays a song (__media), and hides or shows the window (__hide).
const wrap = () => {
  window.__calls = [];
  window.__over ??= {};
  const real = window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    window.__calls.push([cmd, args]);
    return cmd in window.__over ? window.__over[cmd] : real(cmd, args);
  };
  window.__of = (cmd) => window.__calls.filter(([c]) => c === cmd).map(([, args]) => args);
  window.__media = (s) => window.__emit('media', { ...s, updatedAtMs: Date.now() });
  window.__hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => window.__hidden });
  Object.defineProperty(document, 'visibilityState', { get: () => (window.__hidden ? 'hidden' : 'visible') });
  window.__hide = (h) => { window.__hidden = h; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); };
  const A = window.AudioContext, osc = A.prototype.createOscillator;
  window.__osc = 0;
  A.prototype.createOscillator = function count() { window.__osc++; return osc.call(this); };
};

/**
 * Opens a window of Aster. `store`: saved settings; `clock`: the time it starts at, which then only
 * moves with p.clock.runFor; `over`: answers from Windows; `file`: which window; `src`: the source
 * files instead of the built app, so a check can import one of them; `zone`: null for the PC's own.
 */
export async function main({ store = {}, clock = null, over = {}, wait = 1200, size = [1100, 800], file = 'index.html', label = 'main', src = false, zone = 'America/Chicago' } = {}) {
  const ctx = await newWindow({ viewport: { width: size[0], height: size[1] }, ...(zone && { timezoneId: zone }), permissions: [] });
  const p = await ctx.newPage();
  p.errs = [];
  p.on('pageerror', (e) => p.errs.push(String(e)));
  if (clock) await p.clock.install({ time: new Date(clock) });
  await p.addInitScript(`window.__label=${JSON.stringify(label)};window.__over=${JSON.stringify(over)};if(!sessionStorage.seeded){sessionStorage.seeded=1;for(const [k,v] of Object.entries(${JSON.stringify(store)}))localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v));}`);
  await p.addInitScript({ path: join(root, 'scripts/fake-tauri.js') });
  await p.addInitScript(wrap);
  await p.goto(`${src ? sourceUrl : app}/${file}`, { timeout: 30000 });
  // With a made-up clock hours pass in moments: the stars stand still, or drawing them all would take as long.
  if (clock) { await p.evaluate(() => document.getElementById('app')?.classList.add('stars-held')); await p.clock.runFor(1500); }
  else await p.waitForTimeout(wait);
  return p;
}
export const goTo = (p, page) => p.evaluate((x) => document.querySelector(`#rail [data-page="${x}"]`).click(), page);

/** Opens Settings at a topic, such as "about/backup" (src/set-map.js). */
export async function setting(p, topic) {
  await p.evaluate((t) => window.dispatchEvent(new CustomEvent('aster:go', { detail: `settings:${t}` })), topic);
  await p.locator(`.set-pane[data-path="${topic}"]`).waitFor();
}

/** MET Norway's answer: 60 hours from `from`, each with `mm` of rain at `chance` percent. */
export const forecast = (mm, chance, from = Date.UTC(2026, 11, 22, 6)) => ({
  properties: {
    timeseries: Array.from({ length: 60 }, (_, i) => ({
      time: new Date(from + i * 3_600_000).toISOString(),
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

/**
 * Runs checks a few at a time and says how each went. One that fails gets a second go at the end, with
 * the computer to itself, since a slow one can miss a moment it waits for. True when all passed.
 */
export async function run(checks, only) {
  const jobs = Object.entries(checks).filter(([k]) => !only || k.includes(only));
  const again = [];
  const one = async ([name, check], last) => {
    let bad;
    const mine = [];
    try { bad = await opened.run(mine, check); } catch (e) { bad = [`stopped: ${e.message.split('\n').slice(0, 9).join('\n       ')}`]; }
    await Promise.all(mine.map((ctx) => ctx.close().catch(() => {}))); // some close their own
    const how = bad.length ? (last ? 'FAIL' : 'again') : 'ok  ';
    console.log(`${how} ${name}${last && !bad.length ? ' (at the second go)' : ''}${bad.slice(0, 6).map((x) => `\n       ${x}`).join('')}`);
    if (bad.length) again.push([name, check]);
  };
  await Promise.all(Array.from({ length: 4 }, async () => { for (let j; (j = jobs.shift());) await one(j, false); }));
  let failed = 0;
  for (const j of again.splice(0)) { await one(j, true); failed += again.splice(0).length; }
  await browser.close();
  await source.close();
  return !failed;
}
