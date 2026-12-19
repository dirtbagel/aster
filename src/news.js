// The News page: headlines from the RSS and Atom feeds you choose, newest
// first, grouped by topic. Aster's Rust side downloads the feeds and their
// pictures (news.rs); the page only shows them.

import { invoke } from '@tauri-apps/api/core';
import { emptyState, loadingState, readJson, setText, toast } from './util.js';
import { flip, leave } from './motion.js';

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
let topic = localStorage.getItem('newsTopic') ?? 'All';
let stories = []; // [{ title, link, summary, publishedMs, image, source, topic }]
let fetchedAt = 0;
let failed = [];
let loading = false;
const images = new Map(); // picture address -> data URL (or null)

const box = document.querySelector('.pg-news');
const chips = box.querySelector('.nw-chips');
const top = box.querySelector('.nw-top');
const list = box.querySelector('.nw-list');
const panel = box.querySelector('.nw-sources');

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return url; } };

function ago(ms) {
  if (!ms) return '';
  const m = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (m < 60) return `${m || 1} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'yesterday' : `${d} days`;
}

async function refresh() {
  if (loading) return;
  loading = true;
  try {
    setText(box.querySelector('.nw-updated'), 'Updating…');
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
  render();
}

// offline: every source failed (most likely no internet), so the stories shown are the last ones that loaded.
export const newsState = () => ({ stories, fetchedAt, loading, failed, offline: failed.length > 0 && failed.length === sources.length });
/** Fetch the feeds if they are more than 15 minutes old (My page uses this too). */
export function newsEnsure() { if (!loading && Date.now() - fetchedAt > REFRESH_MS) refresh(); }

// Rows further down fetch their picture only when they scroll into view.
const later = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    later.unobserve(e.target);
    const st = e.target.nwStory;
    if (st) picture(e.target.querySelector('.nw-thumb'), st.image);
  }
}, { rootMargin: '200px 0px' });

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
  let p = images.get(url) ?? invoke('news_image', { url }).catch(() => null);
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

export function picture(slot, url) {
  if (!url) return;
  const small = slot.classList.contains('nw-thumb');
  const show = (data) => {
    if (!data || !slot.isConnected) return;
    const img = document.createElement('img');
    img.src = data; img.alt = '';
    img.decoding = 'async';
    slot.replaceChildren(img);
    slot.classList.add('has-img');
  };
  fetchPicture(url, small).then(show);
}

export function open(st) {
  invoke('news_open', { url: st.link }).catch((e) => toast(String(e)));
}

function renderChips() {
  const topics = ['All', ...new Set(sources.map((s) => s.topic))];
  if (!topics.includes(topic)) topic = 'All';
  const btns = topics.map((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nt-tab nw-chip';
    b.textContent = t;
    if (t === topic) { b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); }
    b.onclick = () => { topic = t; localStorage.setItem('newsTopic', t); render(); };
    return b;
  });
  const src = document.createElement('button');
  src.type = 'button';
  src.className = 'nt-tab nw-src-btn';
  src.textContent = panel.hidden ? 'Sources' : 'Done';
  src.setAttribute('aria-expanded', String(!panel.hidden));
  src.onclick = () => { panel.hidden = !panel.hidden; renderChips(); renderSources(); };
  chips.replaceChildren(...btns, src);
}

document.addEventListener('click', (e) => { if (e.target.closest('[data-act="news-retry"]')) refresh(); });
function render() {
  window.dispatchEvent(new Event('aster:news'));
  renderChips();
  const allFailed = !loading && failed.length && failed.length >= sources.length;
  const upd = loading ? 'Updating…' : allFailed ? '' : fetchedAt ? `Updated ${ago(fetchedAt)} ago`.replace('Updated 1 min ago', 'Updated just now') : '';
  setText(box.querySelector('.nw-updated'), upd);
  const shown = stories.filter((s) => topic === 'All' || s.topic === topic);
  setText(box.querySelector('.nw-note'), allFailed ? (shown.length ? 'Offline · these are the last stories that loaded' : '') : failed.length ? `Couldn't reach ${failed.join(', ')}` : '');
  if (!shown.length) {
    top.hidden = true;
    list.innerHTML = loading || !fetchedAt ? loadingState('rows', 'Getting the news…')
      : allFailed ? emptyState('news', "The news didn't load", 'None of your sources answered. Check your internet connection, or try again.', '<button type="button" class="empty-b" data-act="news-retry">Try again</button>')
      : emptyState('news', 'No stories right now', topic === 'All' ? 'Your sources have nothing new.' : `Nothing under ${topic} at the moment.`);
    return;
  }
  // The newest story with a picture leads; otherwise the newest.
  const lead = shown.slice(0, 6).find((s) => s.image) ?? shown[0];
  top.hidden = false;
  const art = top.querySelector('.nw-art');
  art.replaceChildren();
  art.classList.remove('has-img');
  picture(art, lead.image);
  setText(top.querySelector('.nw-kicker'), `Top story · ${lead.source}${lead.publishedMs ? ` · ${ago(lead.publishedMs)}` : ''}`);
  setText(top.querySelector('.nw-title'), lead.title);
  setText(top.querySelector('.nw-sum'), lead.summary);
  top.onclick = () => open(lead);
  list.replaceChildren(...shown.filter((s) => s !== lead).slice(0, 24).map((st, i) => {
    const a = document.createElement('button');
    a.type = 'button';
    a.className = 'nw-row';
    a.innerHTML = '<span class="nw-thumb" aria-hidden="true"><b class="nw-mono"></b></span><span class="nw-text"><span class="nw-meta"></span><span class="nw-h"></span></span>';
    // Until (or unless) a picture arrives, the square shows the source's initial, not an empty box
    setText(a.querySelector('.nw-mono'), String(st.source ?? '').trim().charAt(0).toUpperCase());
    setText(a.querySelector('.nw-meta'), `${st.source}${st.publishedMs ? ` · ${ago(st.publishedMs)}` : ''}`);
    setText(a.querySelector('.nw-h'), st.title);
    if (i < 12) picture(a.querySelector('.nw-thumb'), st.image); else if (st.image) later.observe(a);
    a.nwStory = st;
    a.onclick = () => open(st);
    return a;
  }));
}

// ---------- Sources ----------
function renderSources() {
  if (panel.hidden) return;
  const rows = panel.querySelector('.nw-src-list');
  rows.replaceChildren(...sources.map((s) => {
    const r = document.createElement('div');
    r.className = 'nw-src';
    r.dataset.key = s.url;
    r.innerHTML = '<span class="nw-src-name"></span><span class="nw-src-topic"></span><button type="button" class="nt-x nw-src-x" aria-label="Remove source"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    setText(r.querySelector('.nw-src-name'), s.name || s.url);
    r.querySelector('.nw-src-name').title = s.url;
    setText(r.querySelector('.nw-src-topic'), s.topic);
    r.querySelector('button').onclick = () => leave(r, () => {
      const at = sources.indexOf(s);
      if (at < 0) return;
      sources.splice(at, 1);
      saveSources();
      stories = stories.filter((st) => sources.some((x) => (x.name || '') === st.source));
      flip(rows, (el) => el.dataset.key, renderSources);
      render();
    });
    return r;
  }));
  const dl = panel.querySelector('#nw-topics');
  dl.replaceChildren(...[...new Set(sources.map((s) => s.topic))].map((t) => Object.assign(document.createElement('option'), { value: t })));
}
panel.querySelector('.nw-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  let url = form.url.value.trim();
  const t = form.topic.value.trim() || 'News';
  if (!url) return;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (sources.some((s) => s.url === url)) { toast('That source is already on the list'); return; }
  const btn = form.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const f = await invoke('news_fetch', { url });
    if (!f || !Array.isArray(f.stories)) throw new Error("That address didn't return a news feed");
    sources.push({ url, topic: t, name: f.title || hostOf(url) });
    saveSources();
    form.reset();
    toast(`Added ${f.title || url}`);
    renderSources();
    refresh();
  } catch (err) {
    toast(err?.message || String(err));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Add';
  }
});
box.querySelector('.nw-refresh').onclick = () => refresh();

// Feeds are only fetched while the News page is open: on opening if they're
// more than 15 minutes old, and every 15 minutes while it stays open.
let shownNow = () => false;
export function newsShownWhen(fn) { shownNow = fn; }
export function newsShown() {
  if (Date.now() - fetchedAt > REFRESH_MS) refresh(); else render();
}
setInterval(() => { if (shownNow() && !document.hidden && Date.now() - fetchedAt > REFRESH_MS) refresh(); }, 60_000);
render();
