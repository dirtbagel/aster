// Desk clock faces (1.6): one clock that the idle screen, the dashboard's Desk clock layout,
// My page's Clock card and the previews in Settings › Appearance › Clock all draw from.
// Five faces: Minimal, Flip, Analogue, Orbit and Words. The choices live in localStorage, so
// the dashboard window (which shares it) follows the main window's Settings.
//
// Staying light: one shared timer wakes on the minute (or on the second while a visible clock
// shows seconds), and only clocks on screen are redrawn; a clock that comes back into view is
// brought up to date at once. A face changes only the text or the one transform that moved.
// The flip's fold and the smooth seconds hand are transforms only, and both stay still with
// reduced motion. This module reads nothing of the app's state, so both windows can use it.
import './clock.css';

export const FACES = [['minimal', 'Minimal'], ['flip', 'Flip'], ['analogue', 'Analogue'], ['orbit', 'Orbit'], ['words', 'Words']];
const FACE_KEYS = FACES.map(([k]) => k);
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- Choices ----------
// The locale's own habit decides 12 or 24 hours until you pick one.
const localeHours = () => (/h2[34]/.test(new Intl.DateTimeFormat([], { hour: 'numeric' }).resolvedOptions().hourCycle ?? '') ? '24' : '12');
const on = (k, def) => (localStorage.getItem(k) ?? (def ? '1' : '0')) === '1';
export function clockPrefs() {
  const face = localStorage.getItem('clockFace');
  const hours = localStorage.getItem('clockHours');
  const bg = localStorage.getItem('clockBg');
  return {
    face: FACE_KEYS.includes(face) ? face : 'minimal',
    hours: hours === '12' || hours === '24' ? hours : localeHours(),
    date: on('clockDate', true),
    secs: on('clockSecs', false),
    song: on('clockSong', true),
    smooth: on('clockSmooth', false),
    bg: ['nasa', 'plain', 'album'].includes(bg) ? bg : 'nasa',
  };
}
const PREF_KEYS = { face: 'clockFace', hours: 'clockHours', date: 'clockDate', secs: 'clockSecs', song: 'clockSong', smooth: 'clockSmooth', bg: 'clockBg' };
/** Saves one clock choice and redraws every clock in this window (the other window hears 'storage'). */
export function setClockPref(key, value) {
  localStorage.setItem(PREF_KEYS[key], typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
  refreshClocks();
  window.dispatchEvent(new CustomEvent('aster:clock', { detail: { key } }));
}
window.addEventListener('storage', (e) => { if (e.key === null || e.key?.startsWith('clock')) refreshClocks(); });

// ---------- Words for the time ----------
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'quarter', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const num = (n) => (n <= 20 ? ONES[n] : `twenty-${ONES[n - 20]}`);
const hourWord = (h) => ONES[h % 12 || 12];
/** The time as it is said: "twenty past nine", "quarter to ten", "seven minutes past nine". Lines, with the hour marked. */
export function timeWords(d) {
  const h = d.getHours(), m = d.getMinutes();
  if (m === 0) return h === 0 ? [['midnight', true]] : h === 12 ? [['noon', true]] : [[hourWord(h), true], ["o'clock"]];
  const past = m <= 30;
  const n = past ? m : 60 - m;
  const hw = hourWord(past ? h : h + 1);
  const amount = n === 30 ? 'half' : n % 5 === 0 || n === 15 ? num(n) : `${num(n)} minute${n === 1 ? '' : 's'}`;
  return [[amount], [past ? 'past' : 'to'], [hw, true]];
}

// ---------- Building blocks ----------
const mk = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const set = (n, t) => { if (n && n.textContent !== t) n.textContent = t; };
const SVG = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
const pad = (n) => String(n).padStart(2, '0');

function parts(d, p) {
  const h24 = d.getHours();
  const twelve = p.hours === '12';
  const h = twelve ? h24 % 12 || 12 : h24;
  const ap = twelve ? (new Intl.DateTimeFormat([], { hour: 'numeric', hour12: true }).formatToParts(d).find((x) => x.type === 'dayPeriod')?.value ?? (h24 < 12 ? 'AM' : 'PM')) : '';
  return { h: twelve ? String(h) : pad(h), m: pad(d.getMinutes()), s: pad(d.getSeconds()), ap };
}
const dateText = (d) => d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
const shortTime = (d, p) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: p.hours === '12' });

// ---------- Faces ----------
// Each face builds its parts once and returns draw(now, prefs, first): `first` is true when it
// has just been built or come back into view, so nothing folds or sweeps into place.
function minimalFace(box) {
  // AM or PM and the seconds stand beside the time without taking room, so the time itself is centred.
  const row = mk('div', 'dk-row mn-row');
  const hm = mk('span', 'dk-hm'), side = mk('span', 'mn-side'), sec = mk('span', 'dk-sec'), ap = mk('span', 'dk-ap');
  side.append(ap, sec);
  row.append(hm, side);
  box.append(row);
  return (d, p) => {
    const t = parts(d, p);
    set(hm, `${t.h}:${t.m}`);
    sec.hidden = !p.secs;
    if (p.secs) set(sec, t.s);
    set(ap, t.ap);
  };
}

// A split-flap card: the new top half and old bottom half sit still while two flaps fold
// over them (the old top falls, then the new bottom lands). A shadow deepens on a flap as it turns
// away from the light and lifts as it lands.
function flipCard() {
  const c = mk('span', 'fl-card');
  const half = (cls) => { const s = mk('span', cls); s.append(mk('b'), mk('i')); return s; };
  const top = half('fl-h fl-top'), bot = half('fl-h fl-bot'), fallT = half('fl-h fl-top fl-flap'), fallB = half('fl-h fl-bot fl-flap');
  fallT.hidden = fallB.hidden = true;
  c.append(top, bot, fallT, fallB);
  let val = null;
  const write = (h, v) => set(h.firstChild, v);
  return {
    el: c,
    show(v, still) {
      if (v === val) return;
      const old = val;
      val = v;
      c.dataset.w = String(v.length);
      for (const a of c.getAnimations({ subtree: true })) a.cancel();
      if (still || old == null) { for (const h of [top, bot]) write(h, v); fallT.hidden = fallB.hidden = true; return; }
      write(top, v); write(bot, old); write(fallT, old); write(fallB, v);
      fallT.hidden = fallB.hidden = false;
      // 'both': the landing flap has to stand on edge while it waits for the first one to fall.
      // Left to lie flat, it would show the new number before the card had turned.
      const ease = { duration: 300, fill: 'both' };
      fallT.animate([{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(-90deg)' }], { ...ease, easing: 'cubic-bezier(.5,0,.9,.6)' });
      fallT.lastChild.animate([{ opacity: 0 }, { opacity: 1 }], { ...ease, easing: 'ease-in' });
      fallB.lastChild.animate([{ opacity: 1 }, { opacity: 0 }], { ...ease, delay: 300, easing: 'ease-out' });
      const land = fallB.animate([{ transform: 'rotateX(90deg)' }, { transform: 'rotateX(0deg)' }], { ...ease, duration: 380, delay: 300, easing: 'cubic-bezier(.2,1.15,.5,1)' });
      land.onfinish = () => { write(bot, v); fallT.hidden = fallB.hidden = true; land.cancel(); };
    },
  };
}
function flipFace(box) {
  const row = mk('div', 'dk-row fl-row');
  const hh = flipCard(), mm = flipCard(), ss = flipCard();
  const ap = mk('span', 'dk-ap fl-ap');
  ss.el.classList.add('fl-s');
  hh.el.append(ap); // small, in the corner of the hour, as on a real flip clock
  row.append(hh.el, mm.el, ss.el);
  box.append(row);
  return (d, p, first, still) => {
    const t = parts(d, p);
    const calm = first || still;
    hh.show(t.h, calm);
    mm.show(t.m, calm);
    ss.el.hidden = !p.secs;
    if (p.secs) ss.show(t.s, calm);
    set(ap, t.ap);
  };
}

function analogueFace(box) {
  const s = svgEl('svg', { viewBox: '-100 -100 200 200', class: 'an-svg', 'aria-hidden': 'true' });
  s.append(svgEl('circle', { r: '94', class: 'an-face' }));
  for (let i = 0; i < 60; i++) {
    const big = i % 5 === 0;
    s.append(svgEl('line', { x1: '0', y1: big ? '-81' : '-86.5', x2: '0', y2: '-88', class: big ? 'an-tick big' : 'an-tick', transform: `rotate(${i * 6})` }));
  }
  const hand = (cls, len, tail) => { const g = svgEl('g', { class: `an-hand ${cls}` }); g.append(svgEl('line', { x1: '0', y1: String(tail), x2: '0', y2: String(-len) })); s.append(g); return g; };
  const hr = hand('an-h', 48, 0), mn = hand('an-m', 74, 0);
  s.append(svgEl('circle', { r: '4.6', class: 'an-pin' }));
  const sc = hand('an-s', 80, 16);
  sc.append(svgEl('circle', { r: '2.6' }));
  box.append(s);
  const turn = (g, deg) => { const v = `rotate(${deg.toFixed(2)}deg)`; if (g.style.transform !== v) g.style.transform = v; };
  // The hour and minute hands glide to their next place, always the short way round.
  const glide = (g, deg, now) => {
    g._a = g._a == null || now ? deg : g._a + ((((deg - g._a) % 360) + 540) % 360) - 180;
    g.classList.toggle('glide', !now);
    turn(g, g._a);
  };
  let sweep = null;
  return (d, p, first, still) => {
    const h = d.getHours() % 12, m = d.getMinutes(), sec = d.getSeconds();
    glide(hr, h * 30 + m * 0.5, first || still);
    glide(mn, m * 6, first || still); // moves once a minute
    sc.style.display = p.secs ? '' : 'none';
    if (p.secs && p.smooth && !still) {
      // The smooth hand turns by itself once a minute (an animation the graphics card runs, nothing
      // redrawn from here); it is lined up with the real seconds when it starts or comes back into view.
      if (!sweep) { sc.style.transform = ''; sweep = sc.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 60_000, iterations: Infinity }); first = true; }
      if (first) sweep.currentTime = sec * 1000 + d.getMilliseconds();
      return;
    }
    sweep?.cancel();
    sweep = null;
    if (p.secs) turn(sc, sec * 6);
  };
}

// Orbit: the day as a ring with midnight at the bottom and noon at the top. Daylight is the
// brighter arc, and a small sun (or the moon, after dark) travels round at the real time.
function orbitFace(box, sun) {
  const s = svgEl('svg', { viewBox: '-100 -100 200 200', class: 'or-svg', 'aria-hidden': 'true' });
  const R = 78;
  s.append(svgEl('circle', { r: String(R), class: 'or-ring' }));
  const glow = svgEl('path', { class: 'or-day-glow' }), day = svgEl('path', { class: 'or-day' });
  s.append(glow, day);
  for (let i = 0; i < 24; i++) {
    const big = i % 6 === 0;
    s.append(svgEl('line', { x1: '0', y1: String(-R - (big ? 7 : 4)), x2: '0', y2: String(-R - 1.5), class: big ? 'or-tick big' : 'or-tick', transform: `rotate(${i * 15 + 180})` }));
  }
  const labels = [0, 6, 12, 18].map((hr) => {
    const a = ((hr * 15 + 180) * Math.PI) / 180;
    const t = svgEl('text', { x: (Math.sin(a) * (R + 16)).toFixed(1), y: (-Math.cos(a) * (R + 16) + 3.5).toFixed(1), class: 'or-lab' });
    s.append(t);
    return [hr, t];
  });
  const body = svgEl('g', { class: 'or-body' });
  body.append(svgEl('circle', { r: '19', class: 'or-halo far' }), svgEl('circle', { r: '12', class: 'or-halo' }), svgEl('circle', { r: '6', class: 'or-dot' }));
  s.append(body);
  const mid = mk('div', 'or-mid');
  const time = mk('span', 'dk-hm or-time'), sec = mk('span', 'dk-sec or-sec'), ap = mk('span', 'dk-ap'), note = mk('span', 'or-note');
  // The seconds and AM or PM sit under the time, so the longest time still fits inside the ring.
  const under = mk('div', 'dk-row or-under');
  under.append(sec, ap);
  mid.append(time, under, note);
  box.append(s, mid);
  const at = (date) => ((date.getHours() * 60 + date.getMinutes()) / 1440) * 360 + 180;
  const pt = (deg) => { const a = (deg * Math.PI) / 180; return [Math.sin(a) * R, -Math.cos(a) * R]; };
  let arcKey = '';
  return (d, p) => {
    const t = parts(d, p);
    set(time, `${t.h}:${t.m}`);
    sec.hidden = !p.secs;
    under.hidden = !p.secs && !t.ap;
    if (p.secs) set(sec, t.s);
    set(ap, t.ap);
    for (const [hr, el] of labels) set(el, p.hours === '12' ? ['12a', '6a', '12p', '6p'][hr / 6] : pad(hr));
    const { rise, set: down } = sun();
    const key = `${rise.getHours()}:${rise.getMinutes()}|${down.getHours()}:${down.getMinutes()}`;
    if (key !== arcKey) {
      arcKey = key;
      const a0 = at(rise), a1 = at(down) + (at(down) < at(rise) ? 360 : 0);
      const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
      const arc = `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
      day.setAttribute('d', arc);
      glow.setAttribute('d', arc);
    }
    const daytime = d >= rise && d < down;
    body.classList.toggle('night', !daytime);
    const [x, y] = pt(at(d));
    const tr = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    if (body.style.transform !== tr) body.style.transform = tr;
    const next = daytime ? ['Sunset', down] : ['Sunrise', d < rise ? rise : new Date(rise.getTime() + 86_400_000)];
    set(note, `${next[0]} ${shortTime(next[1], p)}`);
  };
}

function wordsFace(box) {
  const w = mk('div', 'wd-lines');
  box.append(w);
  let last = '';
  return (d, p, first, still) => {
    const lines = timeWords(d);
    const key = lines.map(([t]) => t).join(' ');
    if (key === last) return;
    last = key;
    const write = () => w.replaceChildren(...lines.map(([t, hour]) => mk('span', hour ? 'wd-l wd-hour' : 'wd-l', t)));
    w.setAttribute('aria-label', key);
    if (first || still || !w.firstChild) { write(); return; }
    // The old words fade away, then the new ones come up in their place.
    w.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 350, easing: 'ease-in' }).onfinish = () => {
      if (last !== key) return;
      write();
      w.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, easing: 'ease-out' });
    };
  };
}

// ---------- One clock ----------
const live = new Set();
let timer = 0;
// Fallback day while the forecast is on its way: sunrise 6:30, sunset 18:00.
const plainSun = () => { const r = new Date(); r.setHours(6, 30, 0, 0); const s = new Date(); s.setHours(18, 0, 0, 0); return { rise: r, set: s }; };

/**
 * Puts a clock in `host` and keeps it ticking while it is on screen.
 * opts: size ('full', 'card' or 'tile'), face (to fix one face, as the previews do),
 * lines() → extra quiet lines under the clock (the song, the weather), sun() → { rise, set },
 * still() → true while nothing should move (a game, the dashboard's quiet mode),
 * now() → another time to show (the live preview's slider),
 * prefs() → choices that override this window's own (the phone page takes the PC's).
 */
export function createClock(host, opts = {}) {
  const box = mk('div', `dk dk-${opts.size ?? 'full'}`);
  const faceBox = mk('div', 'dk-face');
  const date = mk('div', 'dk-date');
  const extra = mk('div', 'dk-lines');
  box.append(faceBox, date, extra);
  host.replaceChildren(box);
  const still = () => reduce.matches || Boolean(opts.still?.());
  const prefs = () => ({ ...clockPrefs(), ...(opts.prefs?.() ?? {}) });
  const sun = () => { const s = opts.sun?.(); return s?.rise instanceof Date && s?.set instanceof Date && !isNaN(s.rise) && !isNaN(s.set) ? s : plainSun(); };
  let face = '', draw = null, first = true, seen = false;
  const c = {
    el: box,
    secs: () => seen && (prefs().secs && face !== 'words'),
    render(force = false) {
      const p = prefs();
      const want = opts.face ?? p.face;
      if (want !== face) {
        face = want;
        faceBox.replaceChildren();
        box.dataset.face = face;
        draw = { minimal: minimalFace, flip: flipFace, analogue: analogueFace, orbit: (b) => orbitFace(b, sun), words: wordsFace }[face](faceBox);
        first = true;
      }
      if (!seen && !force) return;
      const now = opts.now?.() ?? new Date();
      draw(now, p, first, still());
      first = false;
      box.classList.toggle('dk-12', p.hours === '12');
      date.hidden = !p.date;
      if (p.date) set(date, dateText(now));
      const lines = (opts.lines?.() ?? []).filter(Boolean);
      extra.hidden = !lines.length;
      if (extra.dataset.k !== lines.join('\n')) { extra.dataset.k = lines.join('\n'); extra.replaceChildren(...lines.map((l) => mk('span', 'dk-line', l))); }
      box.setAttribute('aria-label', `${shortTime(now, p)}${p.date ? `, ${dateText(now)}` : ''}`);
    },
    destroy() { live.delete(c); io.disconnect(); },
  };
  // Drawn only while it can be seen; caught up the moment it shows again.
  const io = new IntersectionObserver((entries) => {
    const vis = entries.some((e) => e.isIntersecting);
    if (vis === seen) return;
    seen = vis;
    if (vis) { first = true; c.render(); }
    schedule();
  });
  io.observe(box);
  box.setAttribute('role', 'img');
  live.add(c);
  c.render(true);
  first = true;
  return c;
}

function schedule() {
  clearTimeout(timer);
  timer = 0;
  for (const c of live) if (!c.el.isConnected) c.destroy();
  if (!live.size || document.hidden) return;
  const secs = [...live].some((c) => c.secs());
  const now = Date.now();
  timer = setTimeout(tick, secs ? 1000 - (now % 1000) + 20 : 60_000 - (now % 60_000) + 40);
}
function tick() {
  for (const c of live) c.render();
  schedule();
}
/** Redraws every clock now (a choice changed, or new song or weather lines). */
export function refreshClocks() {
  for (const c of live) if (c.el.isConnected) c.render();
  schedule();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshClocks(); else schedule(); });
