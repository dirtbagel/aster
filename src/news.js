// The World page's News view: headlines from the feeds you choose, newest first, grouped by topic.
// news-data.js fetches them; this only shows them.
import { emptyState, loadingState, setText, toast } from './util.js';
import { flip, leave } from './motion.js';
import { addSource, ago, newsEnsure, newsSources, newsState, open, picture, refresh, removeSource } from './news-data.js';

let topic = localStorage.getItem('newsTopic') ?? 'All';

const box = document.querySelector('.wd-news');
const chips = box.querySelector('.nw-chips');
const top = box.querySelector('.nw-top');
const list = box.querySelector('.nw-list');
const panel = box.querySelector('.nw-sources');
const updated = document.querySelector('.pg-world .nw-updated');

// Rows further down fetch their picture only when they scroll into view.
const later = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    later.unobserve(e.target);
    const st = e.target.nwStory;
    if (st) picture(e.target.querySelector('.nw-thumb'), st.image);
  }
}, { rootMargin: '200px 0px' });

function renderChips() {
  const topics = ['All', ...new Set(newsSources().map((s) => s.topic))];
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
  const { stories, loading, failed, fetchedAt } = newsState();
  const sources = newsSources();
  renderChips();
  const allFailed = !loading && failed.length && failed.length >= sources.length;
  const upd = loading ? 'Updating…' : allFailed ? '' : fetchedAt ? `Updated ${ago(fetchedAt)} ago`.replace('Updated 1 min ago', 'Updated just now') : '';
  setText(updated, upd);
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
  rows.replaceChildren(...newsSources().map((s) => {
    const r = document.createElement('div');
    r.className = 'nw-src';
    r.dataset.key = s.url;
    r.innerHTML = '<span class="nw-src-name"></span><span class="nw-src-topic"></span><button type="button" class="nt-x nw-src-x" aria-label="Remove source"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    setText(r.querySelector('.nw-src-name'), s.name || s.url);
    r.querySelector('.nw-src-name').title = s.url;
    setText(r.querySelector('.nw-src-topic'), s.topic);
    r.querySelector('button').onclick = () => leave(r, () => {
      removeSource(s);
      flip(rows, (el) => el.dataset.key, renderSources);
    });
    return r;
  }));
  const dl = panel.querySelector('#nw-topics');
  dl.replaceChildren(...[...new Set(newsSources().map((s) => s.topic))].map((t) => Object.assign(document.createElement('option'), { value: t })));
}
panel.querySelector('.nw-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const url = form.url.value.trim();
  if (!url) return;
  const btn = form.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  try {
    const name = await addSource(url, form.topic.value.trim() || 'News');
    form.reset();
    toast(`Added ${name}`);
    renderSources();
  } catch (err) {
    toast(err?.message || String(err));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Add';
  }
});
document.querySelector('.pg-world .nw-refresh').onclick = () => refresh();

// Feeds are only fetched while this view is open: on opening if they're more than 15 minutes old,
// and every 15 minutes while it stays open.
export function newsShown() { newsEnsure(); render(); }
export const newsMinute = newsEnsure;
window.addEventListener('aster:news', () => { if (!box.hidden) render(); });
