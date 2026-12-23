// How much work Aster's page makes: processor time of the whole browser and pictures drawn a
// second, in a few everyday states. For comparing one build with another on the same machine;
// the figures on a real PC, with a graphics card, are different.
//   npm run build && npm run measure [-- name ...]
import { execSync } from 'node:child_process';
import { browser, goTo, main, SONG } from './checks/harness.mjs';

const SECONDS = Number(process.env.SECONDS ?? 6);
const STATES = {
  'core-playing': { style: 'core', playing: true },
  'core-visualizer': { style: 'core', playing: true, levels: true },
  'core-paused': { style: 'core', playing: false },
  'core-weather-page': { style: 'core', playing: true, page: 'weather' },
  'core-unseen': { style: 'core', playing: true, unseen: true },
  'retro-playing': { style: 'retro', playing: true },
  'retro-visualizer': { style: 'retro', playing: true, levels: true },
  'retro-paused': { style: 'retro', playing: false },
};
const only = process.argv.slice(2);
const cdp = await browser.newBrowserCDPSession();

/** Processor seconds used so far by the browser and everything it started. */
async function used() {
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  return processInfo.reduce((sum, p) => sum + p.cpuTime, 0);
}

/** Pictures drawn while `run` goes on, from the browser's own record. */
async function drawn(run) {
  const events = [];
  const add = (e) => events.push(...e.value);
  cdp.on('Tracing.dataCollected', add);
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['viz', 'cc', 'benchmark'] } });
  await run();
  const done = new Promise((r) => { cdp.once('Tracing.tracingComplete', r); });
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', add);
  return events.filter((e) => e.name === 'Display::DrawAndSwap' && e.ph !== 'E' && e.ph !== 'e').length;
}

const wait = (s) => new Promise((r) => { setTimeout(r, s * 1000); });
console.log(`${execSync('nproc').toString().trim()} cores, ${SECONDS} s each`);
for (const [name, s] of Object.entries(STATES)) {
  if (only.length && !only.includes(name)) continue;
  const p = await main({ size: [660, 1080], store: { style: s.style } });
  await p.evaluate((m) => window.__media(m), { ...SONG, title: 'Glass Harbour', artist: 'Northern Lines', playing: s.playing });
  if (s.page) await goTo(p, s.page);
  if (s.unseen) await p.evaluate(() => window.__emit('seen', false));
  // Made-up levels, as they come from Windows while music plays: a beat and a slow swell.
  if (s.levels) await p.evaluate(() => { let t = 0; setInterval(() => { t++; window.__emit('viz', Array.from({ length: 40 }, (_, i) => Math.round(255 * Math.max(0, (i < 6 && t % 15 < 4 ? 0.9 : 0.35) + 0.25 * Math.sin(t / 9 + i / 3))))); }, 33); });
  await wait(2);
  const t0 = await used();
  await wait(SECONDS);
  const cpu = ((await used()) - t0) / SECONDS * 100;
  const frames = await drawn(() => wait(3));
  console.log(`${name.padEnd(20)} ${cpu.toFixed(1).padStart(6)}% of a core   ${(frames / 3).toFixed(1).padStart(5)} pictures/s   ${await p.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)} animations`);
  await p.context().close();
}
process.exit(0);
