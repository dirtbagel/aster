// The news: headlines from the RSS and Atom feeds you choose, newest first. Aster's Rust side
// downloads the feeds and their pictures (news.rs). The World page's News view (news.js), My page
// and the phone link show them; 'aster:news' says when they change.
import { invoke } from '@tauri-apps/api/core';
import { readJson, toast } from './util.js';

// Starting sources: ones whose terms allow showing their headlines in an app
// that is sold or shared (NASA: US public domain; The Conversation: CC BY-ND,
// shown as headline, summary and a link to the publisher). Add any feed you like
// under Sources.
const DEFAULT_SOURCES = [
  { url: 'https://www.nasa.gov/news-release/feed/', topic: 'Space', name: 'NASA' },
  { url: 'https://theconversation.com/global/home-page.atom', topic: 'World', name: 'The Conversation' },
];
const REFRESH_MS = 15 * 60_000;
// 1.1 started people on Global Voices, which often took too long to answer. A saved
// list that still has it as it came gets the new starting source in its place.
const OLD_WORLD = 'https://globalvoices.org/feed/';

let sources = readJson('newsSources') ?? DEFAULT_SOURCES;
const saveSources = () => localStorage.setItem('newsSources', JSON.stringify(sources));
if (sources.some((s) => s.url === OLD_WORLD && s.name === 'Global Voices')) {
  sources = sources.map((s) => (s.url === OLD_WORLD && s.name === 'Global Voices' ? { ...DEFAULT_SOURCES[1], topic: s.topic } : s));
  if (sources.filter((s) => s.url === DEFAULT_SOURCES[1].url).length > 1) sources = sources.filter((s, i, a) => a.findIndex((x) => x.url === s.url) === i);
  saveSources();
}
// A starting source that only took too long gets one more quiet try before it counts as failed.
const fetchFeed = (s) => invoke('news_fetch', { url: s.url }).catch((e) => {
  if (DEFAULT_SOURCES.some((d) => d.url === s.url) && /too long/.test(String(e))) return invoke('news_fetch', { url: s.url });
  throw e;
});
let stories = []; // [{ title, link, summary, publishedMs, image, source, topic }]
let fetchedAt = 0;
let failed = [];
let loading = false;
const images = new Map(); // picture address -> data URL (or null)

const changed = () => window.dispatchEvent(new Event('aster:news'));

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return url; } };

export function ago(ms) {
  if (!ms) return '';
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (m < 60) return `${m || 1} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days`;
}

/** Downloads every feed again. */
export async function refresh() {
  if (loading) return;
  loading = true;
  try {
    changed();
    const results = await Promise.all(sources.map((s) => fetchFeed(s)
      .then((f) => ({ s, f }))
      .catch((e) => ({ s, err: String(e) }))));
    const seen = new Set();
    const all = [];
    failed = [];
    for (const { s, f, err } of results) {
      // A null or malformed reply counts as a failed source, not a crash.
      if (err || !f || typeof f !== 'object' || !Array.isArray(f.stories)) { failed.push(s.name || s.url); continue; }
      if (f.title && !s.name) { s.name = f.title; saveSources(); }
      for (const st of f.stories) {
        if (!st || !st.title || !st.link || seen.has(st.link)) continue;
        seen.add(st.link);
        all.push({ ...st, publishedMs: Number(st.publishedMs) || 0, source: s.name || f.title || hostOf(s.url), topic: s.topic });
      }
    }
    all.sort((a, b) => b.publishedMs - a.publishedMs);
    // Nothing answered: keep the last stories rather than emptying the page.
    if (all.length || failed.length < sources.length) stories = all;
    fetchedAt = Date.now();
    warm();
  } catch (e) {
    console.error('news', e);
  } finally {
    loading = false;
  }
  changed();
}

// offline: every source failed (most likely no internet), so the stories shown are the last ones that loaded.
export const newsState = () => ({ stories, fetchedAt, loading, failed, offline: failed.length > 0 && failed.length === sources.length });
/** Fetch the feeds if they are more than 15 minutes old (My page uses this too). */
export function newsEnsure() { if (!loading && Date.now() - fetchedAt > REFRESH_MS) refresh(); }

// Small copies of row pictures are kept between launches (about 6 KB each),
// so the list shows its pictures at once instead of downloading them again.
const THUMBS = 'newsThumbs';
const thumbs = new Map(Object.entries(readJson(THUMBS) ?? {}));
let saveTimer = null;
function keepThumb(url, data) {
  thumbs.delete(url);
  thumbs.set(url, data);
  while (thumbs.size > 80) thumbs.delete(thumbs.keys().next().value);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(THUMBS, JSON.stringify(Object.fromEntries(thumbs))); } catch { /* storage full: keep in memory only */ }
  }, 1500);
}
async function shrink(data, px = 160) {
  const img = new Image();
  img.src = data;
  await img.decode();
  const k = Math.min(1, px / Math.min(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
// Fetch (once) the full picture, or for small slots a shrunk copy.
function fetchPicture(url, small) {
  const key = small ? `s:${url}` : url;
  if (small && thumbs.has(url)) return Promise.resolve(thumbs.get(url));
  if (images.has(key)) return images.get(key);
  // Some feeds give a blank picture, one pixel wide, only to count readers. No real one is that short.
  let p = images.get(url) ?? invoke('news_image', { url }).then((d) => (d?.length > 400 ? d : null)).catch(() => null);
  if (!images.has(url)) {
    images.set(url, p);
    // Keep memory bounded: forget the oldest pictures beyond 60.
    while (images.size > 60) images.delete(images.keys().next().value);
  }
  if (small) {
    p = p.then((data) => (data ? shrink(data).then((t) => { keepThumb(url, t); return t; }).catch(() => data) : null));
    images.set(key, p);
  }
  return p;
}
/** Start fetching the first rows' pictures as soon as the stories arrive. */
function warm() {
  for (const st of stories.slice(1, 13)) if (st.image) fetchPicture(st.image, true);
}

/** Puts a story's picture in its place on the page. Answers false when there is none to show. */
export async function picture(slot, url) {
  if (!url) return false;
  const small = slot.classList.contains('nw-thumb');
  const show = (data) => {
    if (!data) return false;
    const img = document.createElement('img');
    img.src = data; img.alt = '';
    img.decoding = 'async';
    slot.replaceChildren(img);
    slot.classList.add('has-img');
    return true;
  };
  return show(await fetchPicture(url, small));
}

export function open(st) {
  invoke('news_open', { url: st.link }).catch((e) => toast(String(e)));
}

// ---------- Your sources ----------
export const newsSources = () => sources;
export function removeSource(s) {
  if (!sources.includes(s)) return;
  sources = sources.filter((x) => x !== s);
  saveSources();
  stories = stories.filter((st) => sources.some((x) => (x.name || '') === st.source));
  changed();
}
/** Adds a feed once it has answered; throws why not. Returns its name. */
export async function addSource(address, topic) {
  const url = /^https?:\/\//i.test(address) ? address : `https://${address}`;
  if (sources.some((s) => s.url === url)) throw new Error('That source is already on the list');
  const f = await invoke('news_fetch', { url });
  if (!f || !Array.isArray(f.stories)) throw new Error("That address didn't return a news feed");
  sources = [...sources, { url, topic, name: f.title || hostOf(url) }];
  saveSources();
  refresh();
  return f.title || url;
}
