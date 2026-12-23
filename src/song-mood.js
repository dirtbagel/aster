// Song mood (1.6, Settings › Music › Effects, off by default): Aster works out how lively
// each song is (calm 0 to lively 1) and how bright it sounds (dark 0 to bright 1), and lets
// that set the pace of the stars, the dust and the glow's breathing (sky-mood.js applies it).
// - With Spotify connected: the song's energy, valence and tempo from ReccoBeats, the same
//   numbers the song info card shows (one small request per song, track id only), once the song
//   has played for 5 seconds (song-details.js).
// - Otherwise: a rougher guess from what the visualizer already hears over the first
//   18 seconds of listening (how often the kick drum hits, how loud, how much treble).
//   Nothing extra is recorded: it reads the visualizer's levels, only while it's listening.
// The value eases over about 14 seconds when the song changes and holds still while paused.
// Results are kept per song on this PC (localStorage, the last 400 songs), so a song heard
// before sets its mood at once.
import { invoke } from '@tauri-apps/api/core';
import { extra, registerExtra } from './extras.js';
import { snap, spotify } from './state.js';
import { currentTrack, isSpotify } from './spotify.js';
import { settled } from './song-details.js';

registerExtra({ key: 'songMood', label: 'Song mood', def: false,
  hint: 'The stars, the dust and the glow’s breathing slow down for calm songs and quicken for lively ones. Without Spotify, this needs the visualizer on and the Music page open' });

const STORE = 'songMoods';
const KEEP = 400;
const NEUTRAL = { live: 0.5, bright: 0.5 };
const LISTEN_MS = 18_000;
const clamp = (v) => Math.min(1, Math.max(0, v));
const norm = (v, lo, hi) => clamp((v - lo) / (hi - lo));

let cache = {};
try { cache = JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch { cache = {}; }
function remember(key, m, src) {
  // A guess from the audio never replaces ReccoBeats' numbers for the same song.
  if (src === 'audio' && cache[key]?.[2] === 'recco') return;
  cache[key] = [Math.round(m.live * 100) / 100, Math.round(m.bright * 100) / 100, src, Date.now()];
  const keys = Object.keys(cache);
  if (keys.length > KEEP) {
    keys.sort((a, b) => cache[a][3] - cache[b][3]);
    for (const k of keys.slice(0, keys.length - KEEP)) delete cache[k];
  }
  try { localStorage.setItem(STORE, JSON.stringify(cache)); } catch { /* storage full: keep in memory */ }
}

/** Forgets every song's mood (Settings › Music › Listening history › Clear). */
export function moodForget() {
  cache = {};
  localStorage.removeItem(STORE);
}

let target = { ...NEUTRAL };
let cur = { ...NEUTRAL };
let key = null;
const onNow = () => Boolean(extra('songMood'));
const songKey = () => (snap?.active && snap.title ? `${snap.title}|${snap.artist ?? ''}`.toLowerCase() : null);

/** The mood as it stands now, eased: { on, live, bright }. Neutral (0.5) while off. */
export function moodNow() {
  return onNow() ? { on: true, live: cur.live, bright: cur.bright } : { on: false, ...NEUTRAL };
}

// ---------- Easing ----------
// About 14 seconds to settle (three time constants of 4.5 s), stepped four times a second and
// only while it still has a way to go and the music is playing.
let stepTimer = 0;
let stepAt = 0;
const listeners = new Set();
/** Called with the new mood each time it moves (sky-mood.js). */
export function onMood(fn) { listeners.add(fn); }
function tell() { for (const fn of listeners) fn(moodNow()); }
function step() {
  stepTimer = 0;
  const now = performance.now();
  const dt = Math.min(1000, now - stepAt);
  stepAt = now;
  if (!snap?.playing || document.hidden) return; // held still while paused; picked up again by 'aster:media'
  const k = 1 - Math.exp(-dt / 4500);
  cur = { live: cur.live + (target.live - cur.live) * k, bright: cur.bright + (target.bright - cur.bright) * k };
  const left = Math.abs(target.live - cur.live) + Math.abs(target.bright - cur.bright);
  if (left < 0.004) cur = { ...target };
  tell();
  if (left >= 0.004) stepTimer = setTimeout(step, 250);
}
function ease() {
  if (stepTimer || !onNow()) return;
  stepAt = performance.now();
  stepTimer = setTimeout(step, 250);
}
function aim(m) { target = { live: clamp(m.live), bright: clamp(m.bright) }; ease(); }

// ---------- A new song ----------
let asked = ''; // the song key ReccoBeats was asked about
let retryAt = 0; // after a failed request, when it may be asked again
let heard = null; // the audio guess being gathered: { key, ms, ... }
function songChanged() {
  if (!onNow()) return;
  const k = songKey();
  if (k && k !== key) {
    key = k;
    heard = null;
    const known = cache[k];
    if (known) {
      aim({ live: known[0], bright: known[1] });
      known[3] = Date.now();
    } else {
      // Unknown: drift toward the middle while Aster finds out.
      aim(NEUTRAL);
      heard = { key: k, ms: 0, loud: 0, treble: 0, kicks: 0, kickAvg: 0, kickLast: 0, lastKick: 0 };
    }
  }
  askRecco();
  if (snap?.playing) ease();
}

// ReccoBeats knows the song by its Spotify id, which Aster has once Spotify's view of the song
// matches the one Windows reports.
async function askRecco() {
  if (!onNow() || !key || !settled() || asked === key || cache[key]?.[2] === 'recco') return;
  if (!spotify.connected || !isSpotify()) return;
  const t = currentTrack();
  if (!t?.id) return;
  if (Date.now() < retryAt) return;
  const k = key;
  asked = k;
  try {
    const m = await invoke('track_mood', { spotifyId: t.id, title: snap.title, artist: snap.artist ?? '' });
    if (!m) return;
    const mood = { live: clamp(0.65 * m.energy + 0.35 * norm(m.tempo, 70, 160)), bright: clamp(m.valence) };
    remember(k, mood, 'recco');
    if (key === k) { heard = null; aim(mood); }
  } catch { asked = ''; retryAt = Date.now() + 60_000; /* try again with an update a minute from now */ }
}

// ---------- Listening (no Spotify) ----------
// Called with each set of visualizer levels (0 to 255, bass first), about 30 times a second.
let lastFrame = 0;
export function moodListen(levels) {
  if (!heard || !onNow() || !snap?.playing || heard.key !== key) return;
  const now = performance.now();
  const dt = Math.min(100, now - (lastFrame || now));
  lastFrame = now;
  if (!dt || levels.length < 12) return;
  const n = levels.length;
  let all = 0, top = 0;
  for (let i = 0; i < n; i++) { all += levels[i]; if (i >= n / 2) top += levels[i]; }
  all /= n * 255;
  top /= (n - Math.ceil(n / 2)) * 255;
  // The kick drum: the deep bass jumping well above its recent average (as the Rings style does).
  const kick = (levels[0] + levels[1] + levels[2] / 3) / (7 / 3) / 255;
  const h = heard;
  h.kickAvg += (kick - h.kickAvg) * Math.min(1, dt / 500);
  if (kick > 0.3 && kick > h.kickAvg * 1.15 + 0.04 && kick - h.kickLast > 0.08 && now - h.lastKick > 240) { h.kicks++; h.lastKick = now; }
  h.kickLast = kick;
  if (all < 0.02) return; // silence at the start of a song doesn't count
  h.ms += dt;
  h.loud += all * dt;
  h.treble += (all > 0 ? top / all : 0) * dt;
  if (h.ms < LISTEN_MS) return;
  const rate = h.kicks / (h.ms / 1000); // kicks a second: about 2 for a dance track
  const loud = h.loud / h.ms, treble = h.treble / h.ms;
  const mood = { live: clamp(0.5 * norm(rate, 0.3, 2.2) + 0.5 * norm(loud, 0.12, 0.45)), bright: norm(treble, 0.35, 1) };
  heard = null;
  remember(key, mood, 'audio');
  aim(mood);
}

window.addEventListener('aster:media', songChanged);
window.addEventListener('aster:settled', () => askRecco());
window.addEventListener('aster:spotify-current', () => askRecco());
document.addEventListener('visibilitychange', () => { if (!document.hidden && snap?.playing) ease(); });
window.addEventListener('aster:extras', (e) => {
  if (e.detail?.key !== 'songMood') return;
  if (onNow()) { key = null; songChanged(); }
  tell();
});
