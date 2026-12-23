// Sums for the listening recap and play time (1.5). Plain functions over the
// saved logs, with no side effects, so both the main window and the dashboard
// window (which reads the same localStorage) can use them.
//
// Listening songs ('listenSongs'): { s: [[title, artist, album], ...], d: { day or month: { songId: seconds } } }.
// Days older than 40 days are folded into their month ('2026-03') to stay small.
// Play time ('playLog'): { d: { day: { gameKey: seconds } }, n: { gameKey: name }, l: { gameKey: last played ms } }.

export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const monthKey = (d = new Date()) => dayKey(d).slice(0, 7);

/** Saved JSON, or null. */
export function readLog(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
/** An Extras switch read straight from storage (the dashboard has no Extras store of its own). */
export function extraOn(key, def = true) {
  const v = readLog('extras')?.[key];
  return v == null ? def : Boolean(v);
}

/** The first day of this week (Monday, ISO weeks) or of this month. */
export const spanFrom = (span, now = new Date()) => new Date(now.getFullYear(), now.getMonth(), span === 'month' ? 1 : now.getDate() - ((now.getDay() + 6) % 7));
const spanStart = (span, now) => dayKey(spanFrom(span, now));

/** "42 min" or "3.5 h". */
export function hrs(sec) {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${(m / 60).toFixed(m < 600 ? 1 : 0)} h`;
}

const top = (map, n) => [...map.entries()].filter(([k, v]) => k && v >= 30).sort((a, b) => b[1] - a[1]).slice(0, n);

/**
 * This week or month in music. `days` is the hour log ({ day: [24 seconds] }),
 * `songs` the song log. Minutes and the busiest day come from the hour log, which
 * also counts music with no song name; the top lists from the song log.
 */
export function recap(days, songs, span = 'week', now = new Date()) {
  const from = spanStart(span, now), to = dayKey(now);
  let sec = 0, busy = null;
  for (const [k, row] of Object.entries(days ?? {})) {
    if (k < from || k > to || !Array.isArray(row)) continue;
    const s = row.reduce((a, b) => a + (Number(b) || 0), 0);
    sec += s;
    if (s > (busy?.sec ?? 0)) busy = { day: k, sec: s };
  }
  const bySong = new Map(), byArtist = new Map(), byAlbum = new Map();
  let songSec = 0;
  const table = songs?.s ?? [];
  for (const [k, map] of Object.entries(songs?.d ?? {})) {
    if (k.length !== 10 || k < from || k > to) continue;
    for (const [id, s] of Object.entries(map)) {
      const t = table[id];
      if (!t) continue;
      const [title, artist, album] = t;
      songSec += s;
      const sk = `${title}\u0001${artist}`;
      bySong.set(sk, (bySong.get(sk) ?? 0) + s);
      if (artist) byArtist.set(artist, (byArtist.get(artist) ?? 0) + s);
      if (album) { const ak = `${album}\u0001${artist}`; byAlbum.set(ak, (byAlbum.get(ak) ?? 0) + s); }
    }
  }
  const pair = ([k, s]) => { const [name, by = ''] = k.split('\u0001'); return { name, by, sec: s }; };
  return {
    sec,
    songSec,
    busy,
    songs: top(bySong, 5).map(pair),
    artists: top(byArtist, 5).map(([name, s]) => ({ name, by: '', sec: s })),
    albums: top(byAlbum, 5).map(pair),
  };
}

/** Seconds per game key since a day key (inclusive). */
export function playSince(log, from) {
  const per = new Map();
  for (const [k, map] of Object.entries(log?.d ?? {})) {
    if (k < from) continue;
    for (const [g, s] of Object.entries(map)) per.set(g, (per.get(g) ?? 0) + s);
  }
  return per;
}

/** Seconds played on each of `n` days from the date `from`. */
export function playDays(log, from, n) {
  return Array.from({ length: n }, (_, i) => {
    const day = log?.d?.[dayKey(new Date(from.getFullYear(), from.getMonth(), from.getDate() + i))] ?? {};
    return Object.values(day).reduce((a, b) => a + b, 0);
  });
}

/** This week's (or month's) play time: the total and the top games, most first. */
export function playWeek(log, n = 4, span = 'week', now = new Date()) {
  const per = playSince(log, spanStart(span, now));
  let sec = 0;
  for (const s of per.values()) sec += s;
  const games = [...per.entries()].filter(([, s]) => s >= 30).sort((a, b) => b[1] - a[1]).slice(0, n)
    .map(([k, s]) => ({ key: k, name: log?.n?.[k] ?? k.replace(/^~/, ''), sec: s }));
  return { sec, games };
}
