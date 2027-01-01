// The phone link's answers (1.7): what a paired phone may ask the PC to do and to show, answered
// from what Aster already has. The lists of names are checked twice before anything gets here
// (src-tauri/link/src/proto.rs and src-tauri/src/link_events.rs); this file only runs them.
// Phones never fetch anything themselves: when a phone shows PC stats, the PC reads its sensors
// for it, and the World views come from the PC's own (cached) sources.
// The small notices a phone shows (the sleep timer ended, a hot PC) are pushed from here too.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { nowPlaying, runCommand } from './commands.js';
import { send } from './player.js';
import { snap } from './state.js';
import { el } from './dom.js';
import { weatherNow } from './weather.js';
import { newsEnsure, newsState } from './news-data.js';
import { worldBrief } from './world-brief.js';
import { ensureLibrary, gameLibrary, isGaming, launch } from './launcher.js';
import { sysAlsoWhen, sysUpdate } from './pcstats.js';

const fail = (reason) => ({ ok: false, reason });
// Paths never leave the PC: a phone names a game by a short id made from its path.
const gameId = (path) => { let h = 5381; for (const c of path) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return h.toString(36); };

// ---------- PC stats for a phone ----------
// The phone asks every couple of seconds while its PC stats page is open; the PC keeps its
// sensors running for a few seconds after each ask, then stops by itself.
let lastSys = null;
let phoneSysUntil = 0;
let sysOff = 0;
sysAlsoWhen(() => Date.now() < phoneSysUntil);
function phoneWantsSys() {
  const was = Date.now() < phoneSysUntil;
  phoneSysUntil = Date.now() + 6000;
  clearTimeout(sysOff);
  sysOff = setTimeout(sysUpdate, 6500);
  if (!was) sysUpdate();
}

// A phone page left open since before 2.1 can still ask for Notes.
const NO_NOTES = 'Notes has gone from Aster. What you wrote is on your PC, in Documents › Aster notes. Reload this page.';

const ACTIONS = {
  seek: (a) => {
    if (!snap?.active || !snap.canSeek) return fail('This player can’t jump within the song.');
    const ms = Math.round(Number(a.ms));
    if (!Number.isFinite(ms) || ms < 0) return fail('The position must be a number of milliseconds.');
    send({ type: 'seek', ms: Math.min(ms, snap.durationMs || ms) });
    return { ok: true };
  },
  'launch-game': (a) => {
    const g = (gameLibrary() ?? []).find((x) => gameId(x.path) === a.id);
    if (!g) return fail('That game isn’t on the PC any more.');
    launch(g);
    return { ok: true };
  },
  'note-save': () => fail(NO_NOTES),
};

const GETS = {
  status: () => nowPlaying(),
  // What Up next shows now. The list keeps its last songs while hidden (another app is playing).
  queue: () => (el.queueList.hidden ? [] : [...el.queueList.children].map((li) => [li.querySelector('.q-title'), li.querySelector('.q-artist')].map((x) => x?.textContent.trim()).filter(Boolean).join(' · '))),
  weather: () => { const w = weatherNow(); return { wx: w.wx, place: w.place?.name ?? null, at: w.at, kind: w.kind }; },
  // Headlines and summaries only: pictures and links would make the phone reach the internet.
  // Asking keeps the PC's own list fresh, the way opening its News view does.
  news: () => { newsEnsure(); return newsState().stories.slice(0, 40).map((s) => ({ title: s.title, source: s.source, topic: s.topic, publishedMs: s.publishedMs, summary: s.summary })); },
  world: async (a) => {
    try { return await worldBrief(['sky', 'earth', 'launches', 'overhead'].includes(a.kind) ? a.kind : 'sky'); } catch { return null; }
  },
  pcstats: () => { phoneWantsSys(); return lastSys; },
  launcher: () => { ensureLibrary(); return (gameLibrary() ?? []).map((g) => ({ id: gameId(g.path), name: g.name, source: g.source })); },
};
// While a game runs, a phone gets the song and the controls only.
const WHILE_GAMING = new Set(['status', 'queue', 'look']);

/** Answers one call from Aster Link. `look` answers the look question (link.js owns it). */
export async function answer({ req, kind, name, args }, look) {
  let result;
  try {
    if (kind === 'get') {
      if (name === 'look') result = { ok: true, data: look() };
      else if (isGaming() && !WHILE_GAMING.has(name)) result = fail('Aster is keeping quiet while you play. This comes back when the game ends.');
      else result = GETS[name] ? { ok: true, data: (await GETS[name](args ?? {})) ?? null } : fail(name === 'notes' ? NO_NOTES : 'Aster doesn’t have that.');
    } else if (ACTIONS[name]) result = await ACTIONS[name](args ?? {});
    else result = await runCommand(name, args ?? {});
  } catch (e) {
    console.error('Phone link', e);
    result = fail('That didn’t work just now.');
  }
  invoke('link_reply', { req, result }).catch(() => {});
}

// ---------- Notices ----------
// Sent only to phones that asked for them; each kind at most once in a while.
const HOT = 90; // °C, where the dashboard marks a part as hot
const HOT_GAP = 15 * 60_000;
let hotAt = 0;
const notice = (kind, title, lines = []) => invoke('link_push', { topic: 'notice', msg: { type: 'notice', kind, title, lines } }).catch(() => {});

function checkHot(cpu, gpu) {
  const hot = [['CPU', cpu], ['GPU', gpu]].filter(([, t]) => typeof t === 'number' && t >= HOT);
  if (!hot.length || Date.now() - hotAt < HOT_GAP) return;
  hotAt = Date.now();
  notice('hot', 'Your PC is running hot', hot.map(([k, t]) => `${k} ${Math.round(t)}°C`));
}

/** Called once at start (link.js). */
export async function initLinkCalls() {
  await listen('sys', (e) => { lastSys = e.payload; checkHot(e.payload?.sensors?.cpuTemp, e.payload?.sensors?.gpuTemp); });
  // Temperatures are also read during a game (gaming.js turns that on while the link is on).
  await listen('temps', (e) => checkHot(e.payload?.cpu, e.payload?.gpu));
  window.addEventListener('aster:sleep-done', () => notice('sleep', 'Sleep timer finished', ['The music is paused. Good night.']));
}
