// The player: now playing, the seek bar, album art and its colours, Windows volume,
// the source picker and the transport controls.
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_PALETTE, coverParts } from './color.js';
import { colourEase } from './colour-ease.js';
import { extra } from './extras.js';
import { moodPalette } from './gaming.js';
import { toast } from './util.js';
import { isGaming } from './launcher.js';
import { onThemeChange, setAlbumColours, themePalette, themeWantsAlbum } from './themes.js';
import { onAccentChange, withAccent } from './theme-editor.js';
import { listenNote } from './listening.js';
import { appName, dull, seen, setSnapState, snap, spotify } from './state.js';
import { el } from './dom.js';
import { currentTrack, lastQueueKey, loadQueue, queueTimer, renderLinks, renderQueue, renderTrackActions, setLastQueueKeyState, setQueueTimerState } from './spotify.js';
import { infoTrackChanged } from './songinfo.js';
import { vizUpdate } from './visualizer.js';
import { coverMoving } from './cover-motion.js';
import { fitTitle } from './style.js';

export const send = (cmd) => invoke('media_command', { cmd }).catch((e) => console.error(e));

let seeking = false;
let seekLetGo = false; // the song being dragged ended: the rest of that drag does nothing
let artKey = null;

// ---------- Now playing ----------

let lastTrackKey = '';
let lastPlaying = null;
let lastSong = '';
let keySeek = 0; // arrow keys on the seek bar: where to, sent once they rest
export function render(s) {
  setSnapState(s);
  window.dispatchEvent(new Event('aster:media')); // the command layer (commands.js) listens
  listenNote(s);
  const has = Boolean(s.active);
  const song = JSON.stringify([s.active, s.title, s.artist]);
  if (song !== lastSong) { lastSong = song; if (seeking) { seeking = false; seekLetGo = true; } clearTimeout(keySeek); }
  el.source.classList.toggle('idle', !has);
  el.art.classList.toggle('no-art', !has); // nothing to turn over (no song info hint)
  el.sourceName.textContent = has ? s.activeName : (s.sources ?? []).length ? 'Choose a source' : 'Nothing playing';

  const title = has && s.title ? s.title : 'Nothing playing';
  const artist = has ? s.artist || s.activeName : 'Play something in any app';
  const album = has && s.album && s.album !== s.title ? s.album : '';
  if (el.title.textContent !== title) {
    // Re-trigger the small fade-up on track change.
    el.meta.classList.remove('swap');
    void el.meta.offsetWidth;
    el.meta.classList.add('swap');
  }
  el.title.textContent = title;
  fitTitle(el.title, title, 20);
  el.title.title = title;
  el.artist.textContent = artist;
  el.artist.classList.toggle('mq-never', !has); // a hint, not a name: it needn't scroll
  el.album.textContent = album;
  el.album.hidden = !album;
  el.app.classList.toggle('is-playing', Boolean(has && s.playing));
  if (Boolean(has && s.playing) !== lastPlaying) { lastPlaying = Boolean(has && s.playing); choosePalette(); }
  document.title = has && s.title ? (s.artist ? `${s.title} · ${s.artist}` : s.title) : appName;

  el.play.classList.toggle('playing', s.playing);
  el.play.setAttribute('aria-label', s.playing ? 'Pause' : 'Play');
  el.play.disabled = !s.canPlayPause;
  el.prev.disabled = !s.canPrev;
  el.next.disabled = !s.canNext;
  el.seek.disabled = !s.canSeek || s.durationMs <= 0;

  el.shuffle.disabled = !s.canShuffle;
  el.shuffle.classList.toggle('on', s.shuffle);
  el.shuffle.setAttribute('aria-pressed', String(s.shuffle));
  el.repeat.disabled = !s.canRepeat;
  el.repeat.classList.toggle('on', s.repeat !== 'none');
  el.repeat.classList.toggle('track', s.repeat === 'track');
  el.repeat.setAttribute('aria-pressed', String(s.repeat !== 'none'));
  el.repeat.setAttribute('aria-label', `Repeat: ${{ none: 'off', list: 'all', track: 'one' }[s.repeat] ?? 'off'}`);

  if (s.trackKey !== lastQueueKey) {
    setLastQueueKeyState(s.trackKey);
    // Spotify's API lags Windows by a moment after a skip.
    clearTimeout(queueTimer);
    setQueueTimerState(setTimeout(loadQueue, 900));
  }
  // The queue, track buttons, info and links only change with the song
  // (most updates are just play/pause or a new position).
  const trackKey = JSON.stringify([s.trackKey, s.active, s.title, s.artist, s.album]);
  if (trackKey !== lastTrackKey) {
    lastTrackKey = trackKey;
    renderQueue();
    renderTrackActions();
    infoTrackChanged();
    renderLinks();
  }
  vizUpdate();

  // Rebuild the source menu and Settings only when what they show changed:
  // rebuilding loses focus and anything being typed.
  const menuKey = JSON.stringify([s.following, s.active, (s.sources ?? []).map((x) => x.id), s.ignored]);
  if (!el.menu.hidden && menuKey !== lastMenuKey) { const f = document.activeElement?.dataset?.src; renderMenu(); if (f !== undefined) el.menu.querySelector(`[data-src="${CSS.escape(f)}"]`)?.focus(); }
  lastMenuKey = menuKey;
  tick();
}

// Windows only reports position when something changes, so extrapolate.
export function currentPosition() {
  if (!snap || snap.durationMs <= 0) return 0;
  let pos = snap.positionMs;
  if (snap.playing && snap.updatedAtMs > 0) pos += (Date.now() - snap.updatedAtMs) * (snap.rate ?? 1); // a video can be set to play faster
  return Math.min(Math.max(pos, 0), snap.durationMs);
}

export const fmt = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

// Only touch the page when something visible changed, so a paused or
// steady player costs nothing between ticks.
const shown = { p: null, e: null, r: null };
export function tick() {
  if (!snap) return;
  const dur = snap.durationMs;
  const pos = seeking ? (Number(el.seek.value) / 1000) * dur : currentPosition();
  // The bar moves once a second, with the time readout, rather than at every tick.
  const at = seeking ? pos : Math.floor(pos / 1000) * 1000;
  const v = dur > 0 ? Math.round((at / dur) * 1000) : 0;
  if (!seeking && Number(el.seek.value) !== v) el.seek.value = v;
  const p = `${dur > 0 ? Math.round((at / dur) * 10000) / 100 : 0}%`;
  if (p !== shown.p) el.seek.style.setProperty('--p', (shown.p = p));
  const e = fmt(pos), rem = dur > 0 ? `-${fmt(dur - pos)}` : '-0:00';
  if (e !== shown.e) el.elapsed.textContent = shown.e = e;
  if (rem !== shown.r) el.remaining.textContent = shown.r = rem;
  // Next, as the song reaches its next whole second. No timer at all while nothing
  // plays, the bar is dragged (dragging draws it) or nobody can see it.
  clearTimeout(tickTimer);
  if (snap.playing && !seeking && seen && !document.hidden && pos < dur) tickTimer = setTimeout(tick, (1000 - (pos % 1000)) / (snap.rate ?? 1) + 15);
}
let tickTimer = 0;

// ---------- Album art and ambient colours ----------

const paintColours = colourEase(el.app);
export let basePalette = DEFAULT_PALETTE; // the album's own colours, before a game's mood
export function applyPalette(p) {
  basePalette = p;
  p = withAccent(moodPalette(p));
  const { bg, c1, c2, c3, accent } = p;
  paintColours({ bg, c1, c2, c3, accent, 'on-accent': p.onAccent }, dull || isGaming() || !seen);
  el.app.style.setProperty('--dim', String(p.dim ?? 0));
  window.dispatchEvent(new CustomEvent('aster:palette', { detail: p })); // the dashboard paints itself to match (gaming.js)
}

// The colours come from the album, or from a game cover or today's space photo
// (Settings › Look › Colours), which can take over only while nothing plays.
let albumPalette = null; // the current cover's palette, or null
setAlbumColours(() => albumPalette); // for saving the album's colours as a preset
let paletteSeq = 0;
export async function choosePalette() {
  const seq = ++paletteSeq;
  const playing = Boolean(snap?.active && snap.playing);
  if (!themeWantsAlbum(playing)) {
    const t = await themePalette().catch(() => null);
    if (seq !== paletteSeq) return;
    if (t) return applyPalette(t);
  }
  applyPalette(albumPalette ?? DEFAULT_PALETTE);
}
onThemeChange(choosePalette);
onAccentChange(() => applyPalette(basePalette));

// ---------- Sharper art ----------
// Windows hands over a small thumbnail (often 300px or less). Its colours are
// used at once; then the picture is swapped for a sharper one: Spotify's
// largest cover while Spotify plays and is connected, otherwise the Cover Art
// Archive's. A cover that is still small is never blown up past 1.5x: it shows
// at that size on a blurred, darkened fill of itself (fitArt).
let artFinal = false;     // the picture on screen is the one this track keeps (for fitArt)
let artUpgraded = false;  // a sharper picture was found for this track
let artTried = null;
let spCurrent = null;
window.addEventListener('aster:spotify-current', (e) => { spCurrent = e.detail; upgradeArt(); });
async function upgradeArt() {
  const key = artKey;
  // A late answer from Spotify still upgrades the picture, even after Aster settled on the thumbnail.
  if (!key || artUpgraded || !snap?.title || !el.artImg.getAttribute('src')) return;
  if (snap.video) { artFinal = true; return fitArt(); } // a video's own picture is the right one: a song's cover would be a guess
  let url = null, from = '';
  if (snap.activeName === 'Spotify' && spotify.connected && !spotify.needsReconnect) {
    if (!spCurrent || !currentTrack()) return; // Spotify hasn't caught up yet; it calls again
    url = spCurrent.image ?? null;
    if (!url) el.art.dataset.coverNote = 'Spotify sent no picture';
    from = 'Spotify';
  }
  if (!url) {
    if (artTried === key) return;
    artTried = key;
    const big = el.art.clientWidth * devicePixelRatio > 600;
    url = await invoke('cover_art', { artist: snap.artist ?? '', album: snap.album ?? '', title: snap.title, big })
      .catch((e) => { el.art.dataset.coverNote = String(e); return null; });
    from = 'the Cover Art Archive';
  }
  if (artKey !== key || artUpgraded) return;
  if (!url) { artFinal = true; return fitArt(); }
  artUpgraded = true;
  const img = new Image();
  img.onload = () => {
    if (artKey !== key) return;
    artFinal = true;
    el.art.dataset.coverFrom = `${from}, ${img.naturalWidth}px`;
    el.artImg.onload = () => { el.artImg.classList.add('shown'); fitArt(); };
    el.artImg.classList.remove('wide');
    el.art.classList.remove('art-wide');
    el.artImg.src = url;
    // My page and the small layouts show the cover through their own image
    el.thumb.src = url;
  };
  img.onerror = () => { artUpgraded = false; artFinal = true; el.art.dataset.coverNote = `couldn't load the picture from ${from}`; fitArt(); };
  img.src = url;
}
function fitArt() {
  const img = el.artImg, w = el.art.clientWidth;
  const small = artFinal && img.naturalWidth > 0 && w * devicePixelRatio > img.naturalWidth * 1.5;
  el.art.classList.toggle('art-small', small);
  el.art.style.setProperty('--art-max', small ? `${Math.round((img.naturalWidth * 1.5) / devicePixelRatio)}px` : '');
}
new ResizeObserver(() => { if (artFinal) fitArt(); }).observe(el.art);

export async function showArt({ trackKey, dataUrl, coverInside }) {
  artKey = trackKey;
  artFinal = false;
  artUpgraded = false;
  artTried = null;
  delete el.art.dataset.coverNote;
  el.art.classList.remove('art-small');
  if (!dataUrl) {
    el.artImg.classList.remove('shown', 'wide');
    el.art.classList.remove('art-wide');
    el.thumb.removeAttribute('src');
    el.art.style.removeProperty('--art-fill'); // the last song's cover, blurred around this one's
    albumPalette = null;
    choosePalette();
    return;
  }
  try {
    const { palette, picture, back, width, wide } = await coverParts(dataUrl, coverInside);
    if (artKey !== trackKey) return; // a newer track arrived meanwhile
    // Cover motion always cross-fades, even with Smooth song changes off.
    const moving = coverMoving();
    const smooth = (extra('smoothChange') || moving) && !dull && el.artImg.classList.contains('shown') && el.artImg.src;
    if (smooth) {
      // The old cover stays on top and fades out once the new one is ready underneath
      const prev = el.artImg.cloneNode();
      prev.removeAttribute('id');
      prev.className = `art-prev${prev.classList.contains('wide') ? ' wide' : ''}`;
      // Keep it where the drift had taken it, so the fade doesn't start with a jump.
      if (moving) prev.style.transform = getComputedStyle(el.artImg).transform;
      el.artImg.after(prev);
      el.artImg.onload = () => { el.artImg.classList.add('shown'); prev.classList.add('out'); setTimeout(() => prev.remove(), moving ? 1500 : 800); };
      el.artImg.classList.add('swap');
    } else {
      el.artImg.classList.remove('shown');
      el.artImg.onload = () => el.artImg.classList.add('shown');
    }
    el.art.querySelectorAll('.art-prev:not(:last-of-type)').forEach((x) => x.remove());
    el.artImg.src = picture;
    el.artImg.classList.toggle('wide', wide);
    el.art.classList.toggle('art-wide', wide);
    el.thumb.src = picture;
    if (!artUpgraded) el.art.dataset.coverFrom = `Windows, ${width}px`;
    el.info.style.setProperty('--cover', `url("${back}")`);
    el.art.style.setProperty('--art-fill', `url("${back}")`);
    albumPalette = palette;
    choosePalette();
    upgradeArt();
    // Nothing sharper within a few seconds (Spotify slow to answer): settle on what's there.
    setTimeout(() => { if (artKey === trackKey && !artFinal && artTried !== trackKey) { artFinal = true; fitArt(); } }, 8000);
  } catch (e) {
    console.error('Could not read cover', e);
    if (artKey === trackKey) showArt({ trackKey, dataUrl: null }); // a damaged cover is no cover, rather than the last song's
  }
}

// ---------- Windows volume ----------
export let vol = { available: false, level: 0, muted: false };
// Always one app's own volume, never the whole PC's. With no app to set, the slider rests, greyed out.
let volDragging = false;
let volSendAt = 0;
let volPending = null;
let volLetGo = false; // the volume being dragged went away: the rest of that drag does nothing

function renderVol() {
  window.dispatchEvent(new Event('aster:volume'));
  el.volume.classList.toggle('none', !vol.available);
  el.vol.disabled = el.mute.disabled = !vol.available;
  const pct = vol.available ? Math.round(vol.level * 100) : 0;
  if (!volDragging) el.vol.value = pct;
  const shown = volDragging ? Number(el.vol.value) : pct;
  el.vol.style.setProperty('--p', `${shown}%`);
  el.volume.classList.toggle('muted', vol.muted);
  el.volume.dataset.level = shown === 0 ? '0' : shown < 50 ? '1' : '2';
  el.volPct.textContent = !vol.available ? '–' : vol.muted ? 'off' : String(shown);
  el.vol.setAttribute('aria-valuetext', vol.muted ? 'Muted' : `${shown}%`);
  el.mute.setAttribute('aria-pressed', String(vol.muted));
  el.mute.setAttribute('aria-label', vol.muted ? 'Unmute' : 'Mute');
  const who = vol.available ? `${vol.app} volume` : 'Volume';
  el.vol.setAttribute('aria-label', who);
  el.volume.title = vol.available ? who : snap?.active ? `${snap.activeName} isn’t making any sound yet` : 'Nothing is playing';
  el.mute.title = el.mute.getAttribute('aria-label');
}
// Send at most every 40ms while dragging, and always the final value.
let adjustTimer = null;
export function setVolume(pct) {
  if (!vol.available) return;
  el.volume.classList.add('adjusting');
  clearTimeout(adjustTimer);
  adjustTimer = setTimeout(() => el.volume.classList.remove('adjusting'), 900);
  const level = Math.min(100, Math.max(0, pct)) / 100;
  vol.level = level;
  if (level > 0) vol.muted = false;
  clearTimeout(volPending);
  const wait = 40 - (Date.now() - volSendAt);
  // Says whose volume it is meant for: Windows' side leaves it alone if that has changed since.
  const { app } = vol;
  const go = () => { volSendAt = Date.now(); invoke('volume_set', { level, app }).catch(console.error); };
  if (wait <= 0) go(); else volPending = setTimeout(go, wait);
  renderVol();
}
el.vol.addEventListener('input', () => { if (volLetGo) { renderVol(); return; } volDragging = true; setVolume(Number(el.vol.value)); });
el.vol.addEventListener('change', () => { if (volLetGo) { renderVol(); return; } volDragging = false; setVolume(Number(el.vol.value)); });
el.vol.addEventListener('pointerdown', () => { volLetGo = false; });
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => { if (volLetGo) setTimeout(() => { volLetGo = false; renderVol(); }); });
/** The volume as Windows has it now. While you move the slider yours wins, but only for the
 *  same app: when the player closes, a level meant for it must never reach the next one. */
export function volumeIs(v) {
  const same = vol.available === v.available && vol.app === v.app;
  const mine = volDragging || Date.now() - volSendAt < 300;
  vol = v;
  if (same && mine) vol.level = Number(el.vol.value) / 100;
  if (!same) {
    clearTimeout(volPending);
    volSendAt = 0;
    if (volDragging) { volDragging = false; volLetGo = true; }
  }
  renderVol();
}
export function setMuted(on) {
  if (!vol.available) return;
  vol.muted = on;
  renderVol();
  invoke('volume_set', { muted: vol.muted, app: vol.app }).catch(console.error);
}
el.mute.onclick = () => setMuted(!vol.muted);
el.volume.addEventListener('wheel', (e) => {
  e.preventDefault();
  e.stopPropagation();
  setVolume(Math.round(vol.level * 100) + (e.deltaY < 0 ? 2 : -2));
}, { passive: false });
// Scroll anywhere on the player (or the cover) to change the volume (Settings › Music › Playback).
export let wheelVol = localStorage.getItem('wheelVol') !== '0';
export function setWheelVolState(v) { wheelVol = v; }
function playerWheel(e) {
  if (!wheelVol || !vol.available || e.ctrlKey || !e.deltaY) return;
  if (e.target.closest('#playlists, .info, input[type="search"]')) return;
  e.preventDefault();
  setVolume(Math.round(vol.level * 100) + (e.deltaY < 0 ? 2 : -2));
}
el.panel.addEventListener('wheel', playerWheel, { passive: false });
el.art.addEventListener('wheel', playerWheel, { passive: false });

// ---------- Source picker ----------

let lastMenuKey = '';
function renderMenu() {
  const items = [];
  const follow = document.createElement('button');
  follow.type = 'button';
  follow.setAttribute('role', 'option');
  follow.setAttribute('aria-selected', String(snap?.following ?? true));
  follow.innerHTML = '<span>Follow what\'s playing</span>';
  follow.onclick = () => pickSource(null);
  follow.dataset.src = '';
  items.push(follow);

  const sep = document.createElement('div');
  sep.className = 'sep';
  items.push(sep);

  const sources = snap?.sources ?? [];
  if (!sources.length) {
    const none = document.createElement('div');
    none.className = 'hint';
    none.style.padding = '8px 12px';
    none.textContent = snap?.ignored?.length ? `Only apps you ignore are open: ${snap.ignored.join(', ')}` : 'No apps are playing right now';
    items.push(none);
  }
  for (const s of sources) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(!snap.following && snap.active === s.id));
    b.textContent = s.name;
    b.title = s.id;
    b.dataset.src = s.id;
    b.onclick = () => pickSource(s.id);
    items.push(b);
  }

  el.menu.replaceChildren(...items);
}

function pickSource(id) {
  send({ type: 'select', id });
  closeMenu();
}
function openMenu() {
  renderMenu();
  el.menu.hidden = false;
  el.source.setAttribute('aria-expanded', 'true');
  el.menu.querySelector('button')?.focus();
}
export function closeMenu() {
  el.menu.hidden = true;
  el.source.setAttribute('aria-expanded', 'false');
}
el.source.onclick = () => (el.menu.hidden ? openMenu() : closeMenu());
document.addEventListener('pointerdown', (e) => {
  if (!el.menu.hidden && !e.target.closest('.source-wrap')) closeMenu();
});
el.menu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenu(); el.source.focus(); }
});

// ---------- Controls ----------

export function playPause() {
  // Optimistic flip, so the button and the glow answer at once; the next update
  // confirms it, and a failed command puts it back.
  const flip = (playing) => {
    if (!snap) return;
    snap.positionMs = currentPosition();
    snap.updatedAtMs = Date.now();
    snap.playing = playing;
    el.play.classList.toggle('playing', playing);
    el.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    el.app.classList.toggle('is-playing', playing);
    vizUpdate();
    choosePalette();
  };
  const was = snap?.playing;
  if (snap) flip(!was);
  invoke('media_command', { cmd: { type: 'playPause' } }).catch((e) => {
    console.error(e);
    if (snap) flip(was);
    toast("Couldn't reach the player");
  });
}
el.play.onclick = playPause;
el.next.onclick = () => send({ type: 'next' });
el.prev.onclick = () => send({ type: 'previous' });
el.shuffle.onclick = () => send({ type: 'shuffle' });
el.repeat.onclick = () => send({ type: 'repeat' });

function seekTo(ms) {
  snap.positionMs = ms;
  snap.updatedAtMs = Date.now();
  seeking = false;
  tick();
}
el.seek.addEventListener('pointerdown', () => { seekLetGo = false; });
el.seek.addEventListener('input', () => { if (!seekLetGo) seeking = true; tick(); });
el.seek.addEventListener('change', () => {
  if (!snap) return;
  if (seekLetGo) { seekLetGo = false; tick(); return; }
  const ms = Math.round((Number(el.seek.value) / 1000) * snap.durationMs);
  seekTo(ms);
  send({ type: 'seek', ms });
});
// The arrow keys move five seconds. (A step of the bar itself is a thousandth of the song, less
// than the second it is drawn to, so it went nowhere.)
el.seek.addEventListener('keydown', (e) => {
  const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
  if (!way || !snap || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  seekLetGo = false;
  const ms = Math.round(Math.min(Math.max(currentPosition() + way * 5000, 0), snap.durationMs));
  seekTo(ms);
  clearTimeout(keySeek);
  keySeek = setTimeout(() => send({ type: 'seek', ms }), 150); // held down, only the last one is sent
});

