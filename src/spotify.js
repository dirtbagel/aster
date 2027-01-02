// Spotify: Up next, jumping ahead in it, links that open in Spotify, Like and
// Add to playlist, and the Connect screen.
import { invoke } from '@tauri-apps/api/core';
import { redrawSettings, toast, trapTab } from './util.js';
import './player.js'; // runs before this module (load order: see main.js)
import { seen, setSpotifyState, snap, spotify } from './state.js';
import { el } from './dom.js';
import { fmt, send } from './player.js';
import { infoTrackChanged } from './songinfo.js';

// ---------- Up next ----------
// Windows doesn't expose queues. For Spotify, a connected account fills it in.

let queue = null; // { current, items } from Spotify, or null
// Two songs can share a title, so the artist has to match too. Windows and Spotify may write the
// artists differently (one name, or all of them), so a shared name is enough, and one that still
// differs after a few looks is taken to be the same song written another way.
let artistMiss = 0;
let behind = 0; // looks in a row at which Spotify still had another song than Windows
const names = (s) => String(s ?? '').toLowerCase().split(/\s*(?:,|;|&| feat\.? | x )\s*/).filter(Boolean);
function sameSong(title, artist) {
  if (title !== snap?.title) return false;
  const a = names(artist), b = names(snap.artist);
  return !a.length || !b.length || artistMiss >= 3 || a.some((n) => b.includes(n));
}
let current = null; // { id, uri, title, liked } of Spotify's current track
let queueError = null;
export let lastQueueKey = null;
export function setLastQueueKeyState(v) { lastQueueKey = v; artistMiss = 0; behind = 0; }
let queueTimer = null;

export const isSpotify = () => snap?.activeName === 'Spotify';

// A failed Spotify call, as a short message. "not_connected" means the account was
// disconnected (here or on Spotify's side): show the Connect button again.
function spotifyFailed(e) {
  const why = String(e);
  if (why !== 'not_connected') return toast(why);
  setSpotifyState({ ...spotify, connected: false, needsReconnect: false });
  queue = null;
  forgetAccount();
  renderQueue();
  renderTrackActions();
  redrawSettings();
  toast('Spotify was disconnected. Connect it again to use Up next.');
}

// Spotify counts every request towards a quota, and refuses likes and playlists once it's used up.
// So: once a minute while music plays, every 5 minutes while it's paused, and sooner only when
// something is off, backing off each time: 4 s, 8 s, 16 s... up to 5 minutes.
const LOOK = 60_000, LOOK_PAUSED = 300_000;
const backOff = (times) => Math.min(LOOK_PAUSED, 4_000 * 2 ** (times - 1));
let queueFails = 0;
let looks = 0; // which look is the newest: only that one counts, and decides when the next is

function lookIn(ms) {
  looks++;
  clearTimeout(queueTimer);
  queueTimer = setTimeout(loadQueue, ms);
}

// A new song: look once Spotify has had a moment to catch up. While someone skips through songs,
// only the first is looked up at once; the next look waits until they've stayed on one.
const SKIPPING = 5_000, STAYED = 2_500;
let songAt = -Infinity;
export function lookAtSong() {
  const now = performance.now();
  lookIn(now - songAt < SKIPPING ? STAYED : 900);
  songAt = now;
}
/** The song card is waiting for Spotify's details: look now, unless the new song's look is on its way. */
export function lookForInfo() { if (performance.now() - songAt > STAYED) loadQueue(); }

export async function loadQueue() {
  clearTimeout(queueTimer);
  const mine = ++looks;
  // Nobody is looking (hidden, covered, or a game is up): check back later.
  if (document.hidden || !seen) { queueTimer = setTimeout(loadQueue, 30_000); return; }
  if (spotify.connected && isSpotify()) {
    let soon;
    const [qr] = await Promise.allSettled([invoke('spotify_queue', { withSong: !spotify.needsReconnect })]);
    if (mine !== looks) return; // the song changed meanwhile, or a newer look is under way
    if (qr.status === 'fulfilled') {
      const q = qr.value ?? { items: [] };
      // Spotify's API catches up a beat after Windows does. If it still
      // reports the previous song, ask again shortly. (An empty queue is
      // real: DJ mode and some radio stations don't expose one.)
      soon = Boolean(q.current && snap?.title && !sameSong(q.current, q.currentArtist));
      queue = q;
      queueError = null;
      queueFails = 0;
    } else {
      queueFails++;
      queueError = String(qr.reason);
      if (queueError === 'not_connected') { setSpotifyState({ ...spotify, connected: false, needsReconnect: false }); queue = null; forgetAccount(); }
      soon = true;
    }
    if (qr.status === 'fulfilled') {
      current = qr.value?.song ?? null;
      if (current && current.title === snap?.title && !sameSong(current.title, current.artist)) artistMiss++;
      window.dispatchEvent(new CustomEvent('aster:spotify-current', { detail: current })); // the player's sharper art
      if (current && snap?.title && !currentTrack()) soon = true;
    }
    renderQueue();
    renderTrackActions();
    // Spotify can stay on another song for hours: playing on a phone while this PC is paused, say.
    behind = soon && !queueFails ? behind + 1 : 0;
    queueTimer = setTimeout(loadQueue, soon ? backOff(queueFails || behind) : snap?.playing ? LOOK : LOOK_PAUSED);
    return;
  }
  queueTimer = setTimeout(loadQueue, 30_000);
}

export function renderQueue() {
  const show = (list, msg, connect) => {
    // Only show the Up next card when there's an actual queue to show.
    el.queue.hidden = !list;
    el.queueList.hidden = !list;
    el.queueMsg.hidden = !msg;
    el.queueConnect.hidden = !connect;
  };
  if (!snap?.active) {
    el.queueNote.textContent = '';
    el.queueMsg.textContent = 'Your queue shows here when the app shares it.';
    return show(false, true, false);
  }
  if (!isSpotify()) {
    el.queueNote.textContent = 'Not available';
    el.queueMsg.textContent = `${snap.activeName} doesn't share its queue with Windows. Playback controls still work.`;
    return show(false, true, false);
  }
  if (!spotify.connected) {
    el.queueNote.textContent = '';
    el.queueMsg.textContent = 'Connect your Spotify account to see what\'s coming up.';
    return show(false, true, true);
  }
  if (queueError) {
    el.queueNote.textContent = 'Not available';
    el.queueMsg.textContent = `Couldn't load your queue. ${queueError}`;
    return show(false, true, false);
  }
  if (!queue) {
    el.queueNote.textContent = '';
    el.queueMsg.textContent = 'Loading your queue…';
    return show(false, true, false);
  }
  if (!queue.items.length) {
    el.queueNote.textContent = '';
    el.queueMsg.textContent = 'Spotify isn\'t sharing a queue for this. DJ mode and radio pick as they go.';
    return show(false, true, false);
  }
  el.queueNote.textContent = `${queue.items.length} in queue`;
  el.queueList.replaceChildren(...queue.items.slice(0, 3).map((item, i) => queueRow(item, i)));
  show(true, false, false);
}

function queueRow(item, i) {
  const li = document.createElement('li');
  if (snap?.canNext) {
    li.className = 'playable';
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.onclick = () => skipTo(item, i + 1);
    li.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); } };
  }
  const img = document.createElement('img');
  img.className = 'q-thumb';
  img.alt = '';
  img.loading = 'lazy';
  if (item.image) img.src = item.image;
  const text = document.createElement('span');
  text.className = 'q-text';
  const t = document.createElement('span');
  t.className = 'q-title';
  t.textContent = item.title;
  const a = document.createElement('span');
  a.className = 'q-artist';
  a.textContent = item.artist;
  text.append(t, a);
  li.title = `${snap?.canNext ? 'Play ' : ''}${item.title} · ${item.artist}${item.durationMs ? ` · ${fmt(item.durationMs)}` : ''}`;
  li.append(img, text);
  return li;
}

// ---------- Jump ahead in Up next ----------
// Spotify's API can't play a queued song directly, so skip forward to it.
let skipping = false;
async function skipTo(item, count) {
  if (skipping) return;
  skipping = true;
  el.queueList.classList.add('busy');
  toast(`Skipping to ${item.title}`);
  try {
    for (let k = 0; k < count; k++) {
      await send({ type: 'next' });
      if (k < count - 1) await new Promise((r) => setTimeout(r, 450));
    }
  } finally {
    skipping = false;
    el.queueList.classList.remove('busy');
    lookIn(1200);
  }
}

// ---------- Open in Spotify ----------
// Title, artist and album open in the Spotify app. With an account
// connected they go straight to the page; otherwise to a search.
const searchUri = (q) => `spotify:search:${encodeURIComponent(q)}`;
function linkTarget(which) {
  if (!isSpotify() || !snap?.title) return null;
  const t = currentTrack();
  if (which === 'title') return t?.uri ?? searchUri(`${snap.title} ${snap.artist ?? ''}`.trim());
  if (which === 'artist') return t?.artistUri ?? (snap.artist ? searchUri(snap.artist) : null);
  if (which === 'album') return t?.albumUri ?? (snap.album ? searchUri(`${snap.album} ${snap.artist ?? ''}`.trim()) : null);
  return null;
}
const linkEls = { title: el.title, artist: el.artist, album: el.album };
export function renderLinks() {
  for (const [which, node] of Object.entries(linkEls)) {
    const on = Boolean(linkTarget(which));
    node.classList.toggle('link', on);
    if (on) {
      node.tabIndex = 0;
      node.setAttribute('role', 'link');
      node.title = `Open ${node.textContent} in Spotify`;
    } else {
      node.removeAttribute('tabindex');
      node.removeAttribute('role');
      if (which !== 'title') node.removeAttribute('title');
      else node.title = node.textContent;
    }
  }
}
for (const [which, node] of Object.entries(linkEls)) {
  const go = () => {
    const uri = linkTarget(which);
    if (uri) invoke('open_spotify_uri', { uri }).catch((e) => toast(String(e)));
  };
  node.addEventListener('click', go);
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && node.classList.contains('link')) go(); });
}

// ---------- Like & add to playlist (Spotify) ----------

// Spotify's idea of the current track, only if it matches what Windows shows.
export const currentTrack = () => (current && sameSong(current.title, current.artist) ? current : null);

export function renderTrackActions() {
  renderLinks();
  infoTrackChanged();
  el.trackActions.hidden = !(snap?.active && snap?.title);
  const show = spotify.connected && isSpotify() && Boolean(snap?.title);
  el.like.hidden = el.add.hidden = !show;
  if (!show) { closePlaylists(); return; }
  // Between a skip and Spotify's API catching up (or for ads/DJ voice), dim rather than hide.
  const ready = spotify.needsReconnect || Boolean(currentTrack());
  el.like.disabled = el.add.disabled = !ready;
  if (!ready) closePlaylists();
  const liked = Boolean(currentTrack()?.liked);
  el.like.classList.toggle('liked', liked);
  el.like.setAttribute('aria-pressed', String(liked));
  el.like.setAttribute('aria-label', liked ? 'Remove from Liked Songs' : 'Save to Liked Songs');
  el.like.title = el.like.getAttribute('aria-label');
}

async function reconnect() {
  toast('Approve the new Spotify access in your browser');
  try {
    await invoke('spotify_connect', { clientId: spotify.clientId ?? '' });
    setSpotifyState(await invoke('spotify_status'));
    toast('Spotify reconnected');
    loadQueue();
  } catch (e) {
    if (String(e) !== 'Cancelled') toast(String(e));
  }
}

// Saves or removes the current song. Called with no argument it flips the heart, as the button
// does. Returns false when it couldn't (the toast says why).
export async function toggleLike(want) {
  if (spotify.needsReconnect) { reconnect(); return false; }
  const t = currentTrack();
  if (!t) { loadQueue(); toast('One moment, Spotify is catching up'); return false; }
  want ??= !t.liked;
  if (t.liked === want) return true;
  t.liked = want;
  renderTrackActions();
  el.like.classList.remove('pop'); void el.like.offsetWidth; if (want) el.like.classList.add('pop');
  try {
    await invoke('spotify_set_liked', { id: t.id, uri: t.uri, liked: want });
    toast(want ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
    return true;
  } catch (e) {
    t.liked = !want;
    renderTrackActions();
    spotifyFailed(e);
    return false;
  }
}
el.like.onclick = () => toggleLike();

let playlists = null;
let playlistsAt = 0;
let playlistsComing = null; // the request under way, shared if the list is opened again meanwhile
// Another account may be connected next: it has its own playlists and likes.
function forgetAccount() { current = null; playlists = null; playlistsComing = null; closePlaylists(); }

function renderPlaylists() {
  const q = el.plFilter.value.trim().toLowerCase();
  if (!playlists) {
    const li = document.createElement('li');
    li.className = 'pl-empty';
    li.textContent = 'Loading playlists…';
    return el.plList.replaceChildren(li);
  }
  const shown = playlists.filter((p) => !q || p.name.toLowerCase().includes(q));
  if (!shown.length) {
    const li = document.createElement('li');
    li.className = 'pl-empty';
    li.textContent = playlists.length ? 'No playlists match' : 'You have no playlists you can add to';
    return el.plList.replaceChildren(li);
  }
  el.plList.replaceChildren(...shown.map((p) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pl-item';
    const img = document.createElement('img');
    img.className = 'pl-thumb';
    img.alt = '';
    img.loading = 'lazy';
    if (p.image) img.src = p.image;
    const name = document.createElement('span');
    name.className = 'pl-name';
    name.textContent = p.name;
    const count = document.createElement('span');
    count.className = 'pl-count';
    count.textContent = p.count;
    b.append(img, name, count);
    b.onclick = () => addTo(p);
    li.append(b);
    return li;
  }));
}

async function addTo(p) {
  const t = currentTrack();
  closePlaylists();
  if (!t) return toast('One moment, Spotify is catching up');
  try {
    await invoke('spotify_add_to_playlist', { playlistId: p.id, uri: t.uri });
    p.count += 1;
    toast(`Added to ${p.name}`);
  } catch (e) {
    spotifyFailed(e);
  }
}

async function openPlaylists() {
  el.plFilter.value = '';
  el.playlists.hidden = false;
  el.add.setAttribute('aria-expanded', 'true');
  placePlaylists();
  renderPlaylists();
  el.plFilter.focus();
  if (!playlists || Date.now() - playlistsAt > 5 * 60_000) {
    const coming = playlistsComing ??= invoke('spotify_playlists');
    try {
      const got = await coming;
      if (coming !== playlistsComing && playlists !== got) return; // another account since
      playlists = got;
      playlistsAt = Date.now();
      playlistsComing = null;
    } catch (e) {
      if (coming === playlistsComing) playlistsComing = null;
      // The list from before still works for adding a song.
      if (playlists && String(e) !== 'not_connected') return;
      closePlaylists();
      return spotifyFailed(e);
    }
    if (!el.playlists.hidden) renderPlaylists();
  }
}
// Opens under the + button, or above it when there isn't room below (the
// player bar at the bottom of the window), and never runs off the window.
function placePlaylists() {
  const box = el.playlists.offsetParent?.getBoundingClientRect();
  const btn = el.add.getBoundingClientRect();
  if (!box) return;
  const below = innerHeight - btn.bottom - 12, above = btn.top - 12;
  const down = below >= 260 || below >= above;
  const st = el.playlists.style;
  st.right = `${Math.max(8, box.right - btn.right)}px`;
  st.top = down ? `${btn.bottom - box.top + 6}px` : 'auto';
  st.bottom = down ? 'auto' : `${box.bottom - btn.top + 6}px`;
  st.maxHeight = `${Math.max(160, Math.min(360, down ? below : above))}px`;
  st.transformOrigin = down ? 'top right' : 'bottom right';
}
export function closePlaylists() {
  el.playlists.hidden = true;
  el.add.setAttribute('aria-expanded', 'false');
}
el.add.onclick = () => {
  if (spotify.needsReconnect) return reconnect();
  el.playlists.hidden ? openPlaylists() : closePlaylists();
};
el.plFilter.addEventListener('input', renderPlaylists);
el.playlists.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closePlaylists(); el.add.focus(); }
  if (e.key === 'Enter' && e.target === el.plFilter) el.plList.querySelector('button')?.click();
});
document.addEventListener('pointerdown', (e) => {
  if (!el.playlists.hidden && !e.target.closest('#playlists, #add')) closePlaylists();
});

// Connect screen
export function openSetup() {
  el.redirectUri.textContent = spotify.redirectUri;
  el.clientId.value = spotify.clientId ?? '';
  el.setupError.hidden = true;
  el.setupGo.disabled = false;
  el.setupGo.textContent = 'Connect';
  el.setup.hidden = false;
  el.clientId.focus();
}
const closeSetup = () => { el.setup.hidden = true; };

el.queueConnect.onclick = openSetup;
// Closing the card also stops Aster waiting for Spotify, so the next try can start at once.
const cancelSetup = () => { invoke('spotify_cancel').catch(() => {}); closeSetup(); };
el.setupCancel.onclick = cancelSetup;
el.setup.addEventListener('keydown', (e) => { if (e.key === 'Escape') cancelSetup(); });
trapTab(el.setup);
el.dashLink.onclick = () => invoke('open_spotify_dashboard').catch((e) => toast(String(e)));
el.copyRedirect.onclick = async () => {
  try {
    await navigator.clipboard.writeText(spotify.redirectUri);
    el.copyRedirect.textContent = 'Copied';
    setTimeout(() => (el.copyRedirect.textContent = 'Copy'), 1500);
  } catch { /* select it instead */ getSelection().selectAllChildren(el.redirectUri); }
};
el.clientId.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.setupGo.click(); });
el.setupGo.onclick = async () => {
  el.setupError.hidden = true;
  el.setupGo.disabled = true;
  el.setupGo.textContent = 'Waiting for your browser…';
  try {
    await invoke('spotify_connect', { clientId: el.clientId.value.trim() });
    setSpotifyState(await invoke('spotify_status'));
    closeSetup();
    queue = null;
    renderQueue();
    loadQueue();
    renderTrackActions();
    redrawSettings();
  } catch (e) {
    if (String(e) !== 'Cancelled') {
      el.setupError.textContent = String(e);
      el.setupError.hidden = false;
    }
  } finally {
    el.setupGo.disabled = false;
    el.setupGo.textContent = 'Connect';
  }
};

export async function disconnectSpotify() {
  try {
    await invoke('spotify_disconnect');
    setSpotifyState(await invoke('spotify_status'));
  } catch (e) { toast(String(e)); return; }
  queue = null;
  forgetAccount();
  renderQueue();
  renderTrackActions();
  redrawSettings();
}

