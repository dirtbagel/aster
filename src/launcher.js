// The Launcher page: the game you're playing or last played, your Steam and
// Epic games, and Apps (quick launch: the programs you pinned, and the picker
// that adds them). Aster itself checks what may be opened (src-tauri/src/pins.rs).

import { invoke } from '@tauri-apps/api/core';
import { ago } from './ago.js';
import { $, emptyState, loadingState, pixels, readJson, setAttr, setText, toast } from './util.js';
import { flip, leave } from './motion.js';
import { playedThisWeek, playSet, setPlayKey, sortControl, sortGames } from './playtime.js';

// ---------- Quick launch ----------
// Your games and programs, each with its own icon. + adds one (a program,
// shortcut or Steam/Epic link); right-click or Delete removes it.
let apps = readJson('launch');
if (!Array.isArray(apps)) apps = [];
const saveApps = () => localStorage.setItem('launch', JSON.stringify(apps));

async function iconUrl(path) {
  try {
    return pixels(await invoke('app_icon', { path })).toDataURL();
  } catch (e) {
    console.error('icon', e);
    return null;
  }
}

const iconRetried = new Set();
let box = null; // where the tiles go
function renderLauncher() {
  if (!box) return;
  const tiles = apps.map((a, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'app-tile';
    b.dataset.key = a.path;
    b.title = `Open ${a.name} · right-click to remove`;
    b.innerHTML = '<span class="tile"></span><span class="tile-name"></span>';
    const t = b.querySelector('.tile');
    if (a.icon) {
      const img = document.createElement('img');
      img.src = a.icon; img.alt = '';
      t.append(img);
    } else {
      t.textContent = a.name.slice(0, 1).toUpperCase();
      // No icon yet (it may have failed to load): try again once per run.
      const src = a.iconSrc ?? (a.path.includes('://') ? null : a.path);
      if (src && !iconRetried.has(src)) {
        iconRetried.add(src);
        iconUrl(src).then((url) => { if (url) { a.icon = url; saveApps(); renderLauncher(); } });
      }
    }
    b.querySelector('.tile-name').textContent = a.name;
    b.onclick = () => invoke('app_launch', { path: a.path }).then(() => toast(`Opening ${a.name}`)).catch((e) => toast(String(e)));
    const remove = () => {
      leave(b, () => {
        const at = apps.indexOf(a);
        if (at < 0) return;
        apps.splice(at, 1); saveApps(); flip(box, (el) => el.dataset.key, renderLauncher); toast(`Removed ${a.name}`);
      });
      invoke('app_unpin', { path: a.path }).catch(() => {});
    };
    b.oncontextmenu = (e) => { e.preventDefault(); remove(); };
    b.onkeydown = (e) => { if (e.key === 'Delete') remove(); };
    return b;
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'app-tile add';
  add.dataset.key = '+';
  add.title = 'Add a game or program';
  add.innerHTML = '<span class="tile"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span><span class="tile-name">Add</span>';
  add.onclick = () => (picker.box.hidden ? openPicker() : closePicker());
  box.replaceChildren(...tiles, add);
}

async function addApp() {
  try {
    // Aster opens the file picker itself and remembers what you chose (pins.rs).
    const path = await invoke('app_pin_browse');
    if (!path) return;
    const file = String(path).split(/[\\/]/).pop();
    const name = file.replace(/\.(exe|lnk|url)$/i, '');
    apps.push({ path: String(path), name, iconSrc: String(path), icon: await iconUrl(String(path)) });
    saveApps();
    renderLauncher();
  } catch (e) {
    toast(String(e));
  }
}

// ---------- Add to quick launch: search your programs and games ----------
const picker = {
  box: $('app-picker'), input: $('ap-search'), list: $('ap-list'), browse: $('ap-browse'), close: $('ap-close'),
  all: null, icons: new Map(),
};

async function openPicker() {
  picker.box.hidden = false;
  picker.input.value = '';
  picker.input.focus({ preventScroll: true });
  if (!picker.all) {
    picker.list.innerHTML = '<li class="pl-empty">Looking for your programs and games…</li>';
    try { picker.all = await invoke('app_list'); } catch { picker.list.innerHTML = '<li class="pl-empty">Couldn\'t load your programs. Close and reopen to try again.</li>'; }
  }
  renderPicker();
}
function closePicker() { picker.box.hidden = true; }

function renderPicker() {
  const q = picker.input.value.trim().toLowerCase();
  const have = new Set(apps.map((a) => a.path.toLowerCase()));
  let list = picker.all ?? [];
  if (q) {
    list = list.filter((a) => a.name.toLowerCase().includes(q));
    list.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)));
  } else {
    // Games first when nothing is typed
    list = [...list].sort((a, b) => Number(a.source !== 'Steam') - Number(b.source !== 'Steam'));
  }
  list = list.slice(0, 40);
  if (!list.length) {
    picker.list.innerHTML = `<li class="pl-empty">${q ? 'Nothing by that name. Try Browse.' : 'No programs found. Try Browse.'}</li>`;
    return;
  }
  picker.list.replaceChildren(...list.map((a) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pl-item';
    const added = have.has(a.path.toLowerCase());
    b.disabled = added;
    b.innerHTML = '<span class="ap-icon"></span><span class="pl-name"></span><span class="pl-count"></span>';
    b.querySelector('.pl-name').textContent = a.name;
    b.querySelector('.pl-count').textContent = added ? 'Added' : a.source;
    const slot = b.querySelector('.ap-icon');
    const show = (url) => { if (url) { const img = document.createElement('img'); img.src = url; img.alt = ''; slot.replaceChildren(img); } };
    if (a.icon) {
      if (picker.icons.has(a.icon)) show(picker.icons.get(a.icon));
      else iconUrl(a.icon).then((url) => { if (url) picker.icons.set(a.icon, url); show(url); });
    }
    b.onclick = async () => {
      try { await invoke('app_pin', { path: a.path }); } catch (e) { toast(String(e)); return; }
      const icon = a.icon ? (picker.icons.get(a.icon) ?? await iconUrl(a.icon)) : null;
      apps.push({ path: a.path, name: a.name, iconSrc: a.icon || undefined, icon });
      saveApps();
      renderLauncher();
      closePicker();
      toast(`Added ${a.name}`);
    };
    li.append(b);
    return li;
  }));
}
picker.input.addEventListener('input', renderPicker);
picker.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') picker.list.querySelector('button:not(:disabled)')?.click();
});
picker.box.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePicker(); });
picker.close.onclick = closePicker;
picker.browse.onclick = () => { closePicker(); addApp(); };
document.addEventListener('pointerdown', (e) => {
  if (!picker.box.hidden && !e.target.closest('#app-picker, .app-tile.add')) closePicker();
});

// ---------- Games: your library ----------
let library = null; // [{ name, path, icon, source, steamId, folder }]
let libraryAt = 0;
const covers = new Map(); // steamId or icon path -> image URL (or null)
const grid = document.querySelector('.lp-grid');
let order = ''; // the paths in the order last drawn
grid?.parentElement.querySelector('.lp-head')?.append(sortControl(() => renderLibrary()));
// Play time changed: redraw only if the order it gives is different, else just the tiles' minutes.
window.addEventListener('aster:playtime', () => {
  if (library?.length && sortGames(library).map((g) => g.path).join('\n') !== order) renderLibrary(); else renderPlayed();
});
window.addEventListener('aster:extras', (e) => { if (e.detail?.key === 'playOn') renderPlayed(); });

const tiles = new Map(); // game -> its label in the grid
function renderPlayed() {
  for (const [g, text] of playedThisWeek([...tiles.keys()])) {
    const n = tiles.get(g);
    setText(n, text);
    n.hidden = !text;
  }
}

async function loadLibrary() {
  libraryAt = Date.now();
  library = await invoke('game_library').catch(() => { libraryAt = 0; return []; });
  renderLibrary();
  renderGame();
}

// Steam games use their cover from Steam's own picture cache; anything else
// (or a Steam game with no cover yet) shows its program's icon.
function coverFor(g) {
  const xbox = g.source === 'Xbox';
  const k = xbox ? g.path : g.steamId ?? g.icon;
  if (!k) return Promise.resolve(null);
  if (covers.has(k)) return covers.get(k);
  const fetched = xbox ? invoke('xbox_cover', { id: g.path })
    : g.steamId ? invoke('game_cover', { steamId: g.steamId }) : Promise.resolve(null);
  const p = fetched.catch(() => null)
    .then((url) => (url ? { url, cover: true } : g.icon ? iconUrl(g.icon).then((u) => (u ? { url: u, cover: false } : null)) : null));
  covers.set(k, p);
  return p;
}
// No cover, only the program's icon: show it large over a blurred, tinted copy of
// itself, so the tile still reads as a cover instead of a small icon on a blank card.
function iconCover(el, url) {
  const bk = document.createElement('img');
  bk.className = 'ic-bk'; bk.alt = ''; bk.src = url; bk.decoding = 'async';
  const fg = document.createElement('img');
  fg.className = 'ic-fg'; fg.alt = ''; fg.src = url; fg.decoding = 'async';
  el.classList.add('is-icon');
  el.replaceChildren(bk, fg);
}
const hueOf = (name) => { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
function paint(slot, g) {
  slot.textContent = g.name.slice(0, 1).toUpperCase();
  // Until (or unless) there's a cover: a colour of its own, picked from the name
  slot.style.setProperty('--h', hueOf(g.name));
  slot.classList.add('no-cover');
  coverFor(g).then((c) => {
    if (!c) return;
    if (!c.cover) { iconCover(slot, c.url); return; }
    const img = document.createElement('img');
    img.decoding = 'async'; img.loading = 'lazy'; // big libraries: decode covers as they scroll into view
    img.src = c.url; img.alt = '';
    slot.classList.toggle('is-cover', c.cover);
    if (c.cover) slot.classList.remove('no-cover');
    slot.replaceChildren(img);
    // Only a wide header or capsule picture? Centre it on a blurred copy so every tile matches.
    if (c.cover) img.addEventListener('load', () => {
      if (img.naturalWidth <= img.naturalHeight * 1.1) return;
      const bk = img.cloneNode();
      bk.className = 'wide-bk';
      img.classList.add('wide-fg');
      slot.classList.add('is-wide');
      slot.prepend(bk);
    }, { once: true });
  });
}

export function launch(g) {
  invoke('app_launch', { path: g.path }).then(() => toast(`Opening ${g.name}`)).catch((e) => toast(String(e)));
}

function renderLibrary() {
  if (!grid) return;
  const list = sortGames(library ?? []);
  order = list.map((g) => g.path).join('\n');
  const stores = [...new Set(list.map((g) => g.source))];
  const storeList = stores.length > 1 ? `${stores.slice(0, -1).join(', ')} and ${stores.at(-1)}` : stores[0];
  setText(grid.parentElement.querySelector('.lp-stores'), list.length ? `${list.length} from ${storeList}` : '');
  tiles.clear();
  if (!list.length) {
    grid.innerHTML = library ? emptyState('game', 'No games found on this PC', 'Aster looks in the Steam, Epic, GOG, EA, Ubisoft, Riot and Xbox game folders.') : loadingState('tiles', 'Looking for your games…');
    return;
  }
  grid.replaceChildren(...list.map((g) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lg-tile';
    b.title = `Play ${g.name}`;
    b.innerHTML = '<span class="lg-pic"><span class="lg-cover"></span><span class="lg-week" hidden></span></span><span class="lg-name"></span>';
    tiles.set(g, b.querySelector('.lg-week'));
    b.querySelector('.lg-name').textContent = g.name;
    paint(b.querySelector('.lg-cover'), g);
    b.onclick = () => launch(g);
    return b;
  }));
  renderPlayed();
}

/** The Launcher page opened: find games again if the list is over 5 minutes old. */
export function launcherShown() {
  if (Date.now() - libraryAt > 5 * 60_000) loadLibrary();
  renderPlayed(); // a new week may have begun
}

// ---------- The game you're playing, or played last ----------
let game = null; // { name, startedMs } while one is running
let last = readJson('lastGame'); // { name, startedMs, endedMs }
// Older versions could record Windows' Snipping Tool as a game; forget that once.
if (/snipping tool|screen ?clipping/i.test(last?.name ?? '')) { last = null; localStorage.removeItem('lastGame'); }
// Right-click the card to say what the tracker found isn't a game.
let notGames = readJson('notGames');
if (!Array.isArray(notGames)) notGames = [];
invoke('game_ignore', { names: notGames }).catch(console.error);
/** Apps you said aren't games (Settings › Gaming lists them). */
export const notGamesList = () => [...notGames];
export function forgetNotGame(name) {
  notGames = notGames.filter((n) => n !== name);
  localStorage.setItem('notGames', JSON.stringify(notGames));
  invoke('game_ignore', { names: notGames }).catch(console.error);
}
const hero = document.querySelector('.lp-hero');
hero.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!game) return;
  notGames = [...new Set([...notGames, game.name])];
  localStorage.setItem('notGames', JSON.stringify(notGames));
  invoke('game_ignore', { names: notGames }).catch(console.error);
  toast(`${game.name} won't count as a game`);
  if (last?.name === game.name) { last = null; localStorage.removeItem('lastGame'); }
  game = null;
  playing = null;
  playSet(null);
  renderGame();
});
hero.querySelector('.lp-play').onclick = () => { const g = match(last?.name); if (g) launch(g); };

/** The game card's facts, for My page. */
export function gameNow() {
  const shown = game ?? last;
  let dur = '', since = '';
  if (game) { dur = span(Date.now() - game.startedMs); since = `since ${clock(game.startedMs)}`; }
  else if (last?.endedMs) { dur = span(last.endedMs - last.startedMs); since = ago(last.endedMs); }
  return { live: Boolean(game), name: shown?.name ?? null, dur, since, g: match(shown?.name) };
}
export { coverFor };
/** The games found on this PC (null until the first look), for search. */
export const gameLibrary = () => library;
/** Find the games if nobody has looked yet. */
export function ensureLibrary() { if (!library && Date.now() - libraryAt > 60_000) loadLibrary(); }

// The tracker names a game by its Steam name or its folder.
function match(name) {
  if (!name || !library) return null;
  const n = name.toLowerCase();
  return library.find((g) => g.name.toLowerCase() === n || g.folder.toLowerCase() === n) ?? null;
}
// Play time is kept under the game's path in the Launcher, or its name if it isn't there.
setPlayKey((name) => match(name)?.path ?? `~${name.toLowerCase()}`);

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const span = (ms) => {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  const hrs = Math.floor(mins / 60);
  return hrs ? `${hrs}h ${String(mins % 60).padStart(2, '0')}m` : `${mins}m`;
};

let artFor = null;
let gameKey = '';
export function renderGame() {
  // Tell My page only when what its card shows changed.
  const gk = JSON.stringify(gameNow());
  if (gk !== gameKey) { gameKey = gk; window.dispatchEvent(new Event('aster:game')); }
  const shown = game ?? last;
  if (hero.classList.contains('none') !== !shown) hero.classList.toggle('none', !shown);
  hero.classList.toggle('live', Boolean(game));
  setAttr(hero, 'title', game ? 'Right-click if this is not a game' : '');
  setText(hero.querySelector('.g-label'), game ? 'Playing now' : 'Last played');
  setText(hero.querySelector('.g-name'), shown ? shown.name : 'No game played yet');
  let dur = '', since = '';
  if (game) { dur = span(Date.now() - game.startedMs); since = `since ${clock(game.startedMs)}`; }
  else if (last) { if (last.endedMs) { dur = span(last.endedMs - last.startedMs); since = ago(last.endedMs); } }
  setText(hero.querySelector('.g-dur'), dur);
  setText(hero.querySelector('.g-since'), since);
  const g = match(shown?.name);
  const play = hero.querySelector('.lp-play');
  const canPlay = Boolean(g && !game);
  if (play.hidden === canPlay) play.hidden = !canPlay;
  // The game's cover fills the card.
  const key = g ? g.path : null;
  if (key !== artFor) {
    artFor = key;
    const art = hero.querySelector('.lp-art');
    art.replaceChildren();
    art.classList.remove('is-icon');
    if (g) art.style.setProperty('--h', hueOf(g.name));
    if (g) coverFor(g).then((c) => {
      if (artFor !== key || !c) return;
      art.classList.remove('is-cover');
      if (!c.cover) { iconCover(art, c.url); return; }
      const img = document.createElement('img');
      img.src = c.url; img.alt = '';
      art.classList.toggle('is-cover', c.cover);
      art.replaceChildren(img);
    });
  }
}

/** Whether the game tracker sees a game running. */
export const isGaming = () => Boolean(game);

let playing = null; // the name play time is counting
/** What the game tracker (sys.rs) sees running; null when nothing is. */
export function setGame(g) {
  if (g) {
    game = g;
    last = { name: g.name, startedMs: g.startedMs };
  } else if (game) {
    last = { name: game.name, startedMs: game.startedMs, endedMs: Date.now() };
    game = null;
  }
  if (last) localStorage.setItem('lastGame', JSON.stringify(last));
  const name = g?.name ?? null; // undefined and null both mean nothing runs
  if (name !== playing) { playing = name; playSet(playing); }
  renderGame();
}

export function initLauncher(container) {
  box = container;
  renderLibrary();
  loadLibrary();
  // Hand over the list kept before quick launch moved its safety check into
  // Aster itself; this only works the first time the new version runs.
  invoke('app_pins_import', { paths: apps.map((a) => a.path) }).catch(() => {});
  renderLauncher();
}
