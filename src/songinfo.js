// Song info: the album art turns over to show BPM, key, credits and more.
import { invoke } from '@tauri-apps/api/core';
import './spotify.js'; // runs before this module (load order: see main.js)
import { flipped, setFlippedState, snap, spotify } from './state.js';
import { el } from './dom.js';
import { fmt } from './player.js';
import { currentTrack, isSpotify, lookForInfo } from './spotify.js';
import { extra } from './extras.js';
import { settled } from './song-details.js';

// ---------- Song info (flip the album art) ----------
// Click the art and it turns over: BPM, key, release, credits and more.
// Facts come from Spotify (when connected), ReccoBeats and MusicBrainz, looked up
// once a song has played for a moment (song-details.js) or when the card turns over.

const infoCache = new Map(); // song key -> { info, album, error }
let infoKey = null;

const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
function keyName(k, mode) {
  if (k == null || k < 0 || k > 11) return null;
  // Camelot wheel, the DJ shorthand for keys that mix well together
  const major = (p) => (((p * 7) % 12) + 7) % 12 + 1;
  const camelot = mode === 1 ? `${major(k)}B` : `${major((k + 3) % 12)}A`;
  return { name: `${KEYS[k]} ${mode === 1 ? 'major' : 'minor'}`, camelot };
}

let turnTimer = 0;
export function setFlipped(on) {
  if (on && !snap?.active) return;
  setFlippedState(on);
  // The 3D turn is set up only while the art is turned or turning; flat, the page needs no 3D layers.
  clearTimeout(turnTimer);
  if (on) {
    el.app.classList.add('turn');
    void el.info.offsetWidth; // let the card take its turned-away place before it turns
  } else {
    turnTimer = setTimeout(() => { if (!flipped) el.app.classList.remove('turn'); }, 900);
  }
  el.app.classList.toggle('flipped', on);
  el.info.setAttribute('aria-hidden', String(!on));
  el.info.inert = !on;
  el.art.setAttribute('aria-label', on ? 'Album art' : 'Album art. Show song info');
  if (on) {
    infoKey = null;
    infoTrackChanged();
    setTimeout(() => el.infoClose.focus({ preventScroll: true }), 50);
  }
}
el.art.addEventListener('click', () => setFlipped(!flipped));
el.art.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setFlipped(true); }
});
el.infoClose.onclick = () => { setFlipped(false); el.art.focus({ preventScroll: true }); };
// A click on the card itself (not a control or text being selected) turns it back.
el.info.addEventListener('click', (e) => {
  if (e.target.closest('button, a') || String(getSelection())) return;
  setFlipped(false);
});

const songKey = () => (snap?.active && snap.title ? `${snap.title}|${snap.artist}` : null);

// Spotify's track, once it matches the song Windows reports.
const infoTrack = () => (spotify.connected && isSpotify() ? currentTrack() : null);

export function infoTrackChanged() {
  // A video is looked up only when its card is turned over: what someone watches is not for sending out.
  if (!flipped && !(extra('songDetails') && settled() && !snap?.video)) return;
  const song = songKey();
  if (!song) { infoKey = null; return renderInfo(); }
  const t = infoTrack();
  // Wait briefly for Spotify's details if they're on their way.
  const waiting = spotify.connected && isSpotify() && !t && !spotify.needsReconnect;
  const key = `${song}|${t?.id ?? ''}`;
  if (key === infoKey) return needAlbum(key, t);
  infoKey = key;
  renderInfo();
  if (waiting) {
    lookForInfo();
    // No match from Spotify (an ad, DJ voice-over): go ahead without it.
    setTimeout(() => { if (infoKey === key && !infoCache.has(key)) fetchInfo(key, null); }, 3000);
    return;
  }
  if (!infoCache.has(key)) fetchInfo(key, t);
  needAlbum(key, t);
}
window.addEventListener('aster:settled', infoTrackChanged);
window.addEventListener('aster:details-clear', () => { infoCache.clear(); });

// The label and copyright line, from Spotify: only for a card that is turned over.
function needAlbum(key, t) {
  const entry = infoCache.get(key);
  if (!flipped || !t?.albumId || !entry || entry.askedAlbum) return;
  entry.askedAlbum = true;
  invoke('spotify_album', { id: t.albumId }).then((r) => { entry.album = r; if (infoKey === key) renderInfo(); }, () => {});
}

/** The song and artist to look up. A video's title often has both, and words such as "(Official Video)". */
export function lookUpAs(s) {
  if (!s.video) return { title: s.title, artist: s.artist ?? '' };
  const title = s.title.replace(/\s*[([][^)\]]*\b(official|video|audio|lyrics?|visuali[sz]er|hd|hq|4k|mv)\b[^)\]]*[)\]]/gi, '').trim();
  const [, by, song] = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title) ?? [];
  return song ? { title: song, artist: by } : { title, artist: (s.artist ?? '').replace(/\s*VEVO$/, '') };
}

async function fetchInfo(key, t) {
  const s = snap, as = lookUpAs(s);
  const entry = { info: null, album: null, error: null, loading: true };
  infoCache.set(key, entry);
  // Song info can stay open for days of listening: keep the last 100 songs, not every one.
  while (infoCache.size > 100) infoCache.delete(infoCache.keys().next().value);
  try {
    // A film or a stream names nobody: there is nothing to ask for.
    entry.info = s.video && !as.artist ? { features: null, credits: [] } : await invoke('track_info', {
      spotifyId: t?.id ?? null, isrc: t?.isrc ?? null,
      ...as, durationMs: Math.max(0, s.durationMs | 0),
    });
  } catch (e) { entry.error = String(e); }
  entry.loading = false;
  if (!entry.info) infoCache.delete(key); // try again next time
  if (infoKey === key) renderInfo();
}

function h(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function fmtDate(d) {
  if (!d) return null;
  const [y, m, day] = d.split('-').map(Number);
  if (!m) return { year: String(y), full: null };
  const dt = new Date(y, m - 1, day || 1);
  return {
    year: String(y),
    full: dt.toLocaleDateString([], day ? { month: 'long', day: 'numeric', year: 'numeric' } : { month: 'long', year: 'numeric' }),
  };
}

function renderInfo() {
  if (!flipped) return;
  const body = el.infoBody;
  if (!snap?.active || !snap.title) {
    body.replaceChildren(h('p', 'info-empty', 'Play something to see its details.'));
    return;
  }
  const t = infoTrack();
  const entry = infoCache.get(infoKey) ?? { loading: true };
  const info = entry.info, album = entry.album, f = info?.features;
  const pending = entry.loading;

  // Title block
  const head = h('div', 'info-title');
  const title = h('h2', null, snap.title);
  if (t?.explicit) title.append(h('span', 'explicit', 'E'));
  head.append(title, h('p', null, [snap.artist, snap.album].filter(Boolean).join(' · ')));

  // Headline numbers
  const stat = (label, value, sub, cls = '') => {
    const d = h('div', `stat ${cls}`);
    d.append(h('span', 'stat-label', label), h('span', 'stat-value', value ?? (pending ? '…' : '—')));
    if (sub) d.append(h('span', 'stat-sub', sub));
    return d;
  };
  const key = f ? keyName(f.key, f.mode) : null;
  // Prefer the earliest date we know: compilations and remasters carry later ones.
  const dates = [t?.releaseDate, album?.releaseDate, info?.firstRelease].filter(Boolean).sort();
  const rel = fmtDate(dates[0]);
  const trackOf = t?.trackNumber ? `Track ${t.trackNumber}${t.totalTracks ? ` of ${t.totalTracks}` : ''}` : null;
  const stats = h('div', 'stats');
  stats.append(
    stat('BPM', f ? String(Math.round(f.tempo)) : null, f ? (f.tempo < 90 ? 'Slow' : f.tempo < 120 ? 'Mid-tempo' : f.tempo < 150 ? 'Upbeat' : 'Fast') : null, 'num'),
    stat('Key', key?.name ?? null, key ? `Camelot ${key.camelot}` : null),
    stat('Released', rel?.year ?? null, rel?.full ?? null, 'num'),
    stat('Length', snap.durationMs > 0 ? fmt(snap.durationMs) : '—', trackOf, 'num'),
  );
  const parts = [head, stats];

  // Feel
  if (f) {
    const meters = h('div', 'meters');
    const meter = (label, v, lo, hi) => {
      const m = h('div', 'meter');
      const bar = h('span', 'meter-bar');
      bar.style.setProperty('--v', `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`);
      const ends = h('span', 'meter-ends');
      ends.append(h('span', null, lo), h('span', null, hi));
      m.append(h('span', 'meter-label', label), bar, ends);
      m.title = `${label}: ${Math.round(v * 100)} / 100`;
      return m;
    };
    meters.append(
      meter('Energy', f.energy, 'Calm', 'Intense'),
      meter('Danceability', f.danceability, 'Low', 'High'),
      meter('Mood', f.valence, 'Dark', 'Bright'),
      meter('Acoustic', f.acousticness, 'Electronic', 'Acoustic'),
    );
    parts.push(meters);
  }

  // Credits
  const credits = info?.credits ?? [];
  const cr = h('div', 'credits');
  cr.append(h('h3', 'label', 'Credits'));
  if (credits.length) {
    const dl = h('dl');
    for (const c of credits) {
      const row = h('div', 'credit');
      row.append(h('dt', null, c.role), h('dd', null, c.names.join(', ')));
      dl.append(row);
    }
    cr.append(dl);
  } else {
    cr.append(h('p', 'info-note', pending ? 'Looking up credits…'
      : snap.video && !info?.credits?.length && !entry.error ? 'No credits found for this video.'
      : entry.error && !info ? entry.error : 'No credits listed for this song yet.'));
  }
  parts.push(cr);

  // Small print
  const foot = h('div', 'info-foot');
  const line = [album?.copyright, album?.label && !album.copyright?.includes(album.label) ? album.label : null].filter(Boolean).join(' · ');
  if (line) foot.append(h('p', null, line.startsWith('℗') || line.startsWith('©') ? line : `℗ ${line}`));
  if (t?.popularity != null) foot.append(h('p', null, `Spotify popularity ${t.popularity} / 100`));
  const src = [f && 'BPM and key from ReccoBeats', credits.length && 'credits from MusicBrainz'].filter(Boolean);
  if (src.length) foot.append(h('p', 'info-src', src.join(' · ').replace(/^./, (c) => c.toUpperCase())));
  if (!t && isSpotify() && !spotify.connected) foot.append(h('p', 'info-src', 'Connect Spotify for BPM, key and the label.'));
  if (!isSpotify()) foot.append(h('p', 'info-src', 'BPM and key need Spotify. Credits work for any app.'));
  // Where the picture came from, and how big it is (Windows' own is often small)
  const art = document.getElementById('art');
  if (art?.dataset.coverFrom) foot.append(h('p', 'info-src', `Cover from ${art.dataset.coverFrom}${art.dataset.coverNote ? ` (${art.dataset.coverNote})` : ''}`));
  if (foot.childElementCount) parts.push(foot);

  body.replaceChildren(...parts);
}

