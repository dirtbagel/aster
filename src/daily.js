// The morning card: once a day, the first time Aster is on screen after the
// hour picked in Settings (7 AM unless changed), a card shows today's weather,
// NASA's image of the day, the first song played today and how long the day
// is. It is also a My page card ("Today"). Nothing is fetched for it that the
// other pages don't already fetch and keep.

import SunCalc from 'suncalc';
import { invoke } from '@tauri-apps/api/core';
import { esc, trapTab } from './util.js';
import { ensurePlace, iconFor, rainToday, weatherCheck, weatherNow, wxOf, wxSvg } from './weather.js';
import { worldGet } from './world.js';
import { isGaming } from './launcher.js';
import { firstSong, dayKey } from './listening.js';
import { pref } from './notice.js';

let seen = () => true;
let open = false;
export const dailyWantsWeather = () => open;
export const dailyOn = () => pref('dailyOn', true);

const r = (v) => Math.round(Number(v));
const clock = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const span = (ms) => { const m = Math.round(ms / 60_000); return `${Math.floor(m / 60)} h ${m % 60} min`; };

/** Today's day length, sunrise and sunset, and the change from yesterday. */
function dayLength(p, now = new Date()) {
  const t = SunCalc.getTimes(now, p.lat, p.lon);
  const y = SunCalc.getTimes(new Date(now.getTime() - 86_400_000), p.lat, p.lon);
  if (isNaN(t.sunrise) || isNaN(t.sunset)) return null; // midnight sun or polar night
  const len = t.sunset - t.sunrise;
  const diff = isNaN(y.sunrise) ? null : Math.round((len - (y.sunset - y.sunrise)) / 1000);
  return { len, rise: t.sunrise, set: t.sunset, diff };
}
function diffText(s) {
  if (s == null) return '';
  const a = Math.abs(s), m = Math.floor(a / 60);
  return `${s >= 0 ? '+' : '−'}${m ? `${m} min ${a % 60} s` : `${a} s`} vs yesterday`;
}

// The day's picture, downloaded once.
let pic = { key: null, p: null };
async function photo() {
  const a = await worldGet('iotd').catch(() => null);
  const d = a?.data;
  const src = d?.media_type === 'image' ? d.url : d?.thumbnail_url;
  if (!d?.title || !src) return null;
  if (pic.key !== src) pic = { key: src, p: invoke('world_image', { url: src }).catch(() => null) };
  const url = await pic.p;
  if (!url) pic.key = null;
  return url ? { url, title: d.title } : null;
}

function rainWords(d) {
  const { chance, amount } = rainToday(d);
  if (chance) return ` · ${chance} rain`;
  return amount === '–' ? '' : amount === 'None' ? ' · no rain' : ` · ${amount} of rain`;
}
function weatherPart(compact) {
  const { wx, place, err } = weatherNow();
  if (!wx) return `<div class="dy-wx"><span class="mp-s">${err ? "The weather isn't available right now" : 'Getting the weather…'}</span></div>`;
  const c = wx.current, d = wx.daily;
  return `<div class="dy-wx">${wxSvg(iconFor(c.weather_code, c.is_day ?? 1), compact ? 30 : 40)}
    <span class="${compact ? 'mp-big2' : 'dy-temp'}">${r(c.temperature_2m)}°</span>
    <span class="mp-col"><span class="dy-v">${esc(wxOf(c.weather_code)[1])}</span>
    <span class="mp-s">H ${r(d.temperature_2m_max[0])}° · L ${r(d.temperature_2m_min[0])}°${rainWords(d)}${place?.name ? ` · ${esc(place.name)}` : ''}</span></span></div>`;
}
function songPart() {
  const f = firstSong();
  return `<div class="dy-row"><span class="dy-k">First song</span><span class="dy-v dy-song">${f ? `${esc(f.title)}<span class="mp-s"> · ${esc(f.artist)}${f.at ? ` · ${esc(clock(new Date(f.at)))}` : ''}</span>` : '<span class="mp-s">Nothing played yet today</span>'}</span></div>`;
}
async function sunPart() {
  const p = await ensurePlace().catch(() => null);
  const dl = p && dayLength(p);
  if (!dl) return '';
  return `<div class="dy-row"><span class="dy-k">Daylight</span><span class="dy-v">${esc(span(dl.len))}<span class="mp-s"> · ${esc(clock(dl.rise))} to ${esc(clock(dl.set))}${dl.diff != null ? ` · ${esc(diffText(dl.diff))}` : ''}</span></span></div>`;
}

/** The My page card's contents. */
export async function dailyCardHtml(head) {
  const [sun, ph] = await Promise.all([sunPart(), photo()]);
  return head('Today', new Date().toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }))
    + weatherPart(true) + songPart() + sun
    + (ph ? `<div class="dy-pic dy-pic-s"><img alt="" src="${esc(ph.url)}"><span class="dy-cap">${esc(ph.title)}</span></div>` : '');
}

// ---------- The once-a-day card ----------
let layer = null;
function close() {
  if (!layer) return;
  const l = layer;
  layer = null;
  open = false;
  l.classList.remove('in');
  setTimeout(() => l.remove(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260);
  window.removeEventListener('aster:weather', refill);
  window.removeEventListener('aster:first-song', refill);
}
async function fill() {
  if (!layer) return;
  const part = layer.querySelector('.dy-body');
  const sun = await sunPart();
  if (!layer) return;
  part.innerHTML = weatherPart(false) + songPart() + sun;
}
const refill = () => fill();

export async function showDaily() {
  if (layer) return;
  open = true;
  localStorage.setItem('dailyShown', dayKey());
  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  layer = document.createElement('div');
  layer.className = 'dy-layer';
  layer.innerHTML = `<section class="dy-card" tabindex="-1" role="dialog" aria-modal="true" aria-label="${esc(hello)}">
      <button type="button" class="dy-x" aria-label="Close">×</button>
      <span class="dy-date">${esc(new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }))}</span>
      <h2 class="dy-hello">${esc(hello)}</h2>
      <div class="dy-body"></div>
      <div class="dy-pic" hidden><img alt=""><span class="dy-cap"></span></div>
      <span class="dy-c" hidden>Image: NASA</span>
    </section>`;
  document.getElementById('app').append(layer);
  layer.addEventListener('click', (e) => { if (e.target === layer || e.target.closest('.dy-x')) close(); });
  layer.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  trapTab(layer);
  window.addEventListener('aster:weather', refill);
  window.addEventListener('aster:first-song', refill);
  requestAnimationFrame(() => { layer?.classList.add('in'); layer?.querySelector('.dy-card').focus({ preventScroll: true }); });
  weatherCheck();
  await fill();
  const ph = await photo();
  if (!ph || !layer) return;
  const box = layer.querySelector('.dy-pic');
  box.querySelector('img').src = ph.url;
  box.querySelector('.dy-cap').textContent = ph.title;
  box.hidden = false;
  layer.querySelector('.dy-c').hidden = false;
}

/** Show the card if it hasn't been shown today and it's past the chosen hour. */
function check() {
  if (!dailyOn() || layer || document.hidden || !seen() || isGaming()) return;
  if (new Date().getHours() < pref('dailyHour', 7)) return;
  if (localStorage.getItem('dailyShown') === dayKey()) return;
  showDaily();
}

export function initDaily(opts) {
  seen = opts.seen;
  setTimeout(check, 4000); // after the first paint settles
  setInterval(check, 5 * 60_000);
  document.addEventListener('visibilitychange', () => setTimeout(check, 1500));
}
