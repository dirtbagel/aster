// Daylight today, as a card for the World page and My page.
import { esc } from './util.js';
import { clock } from './world-data.js';

/** Today from midnight to midnight: night, twilight and daylight as one bar, with now marked. */
export function daylight(now, t) {
  const mid = new Date(now); mid.setHours(0, 0, 0, 0);
  const at = (d) => (d instanceof Date && !isNaN(d) ? Math.min(100, Math.max(0, ((d - mid) / 864e5) * 100)) : null);
  const p = { dawn: at(t.nauticalDawn), rise: at(t.sunrise), gold: at(t.goldenHour), set: at(t.sunset), dusk: at(t.nauticalDusk), now: at(now) };
  if (p.rise == null || p.set == null) return ''; // polar day or night: nothing to draw
  const dawn = p.dawn ?? p.rise, dusk = p.dusk ?? p.set, gold = p.gold ?? p.set;
  const night = '#0b1236', twi = '#3b3f8f', day = '#4f8fe0', goldC = '#f2b24a';
  const bar = `linear-gradient(90deg, ${night} ${dawn}%, ${twi} ${(dawn + p.rise) / 2}%, ${day} ${p.rise + 3}%, ${day} ${gold}%, ${goldC} ${(gold + p.set) / 2}%, ${twi} ${(p.set + dusk) / 2}%, ${night} ${dusk}%)`;
  const len = (t.sunset - t.sunrise) / 60_000;
  const tick = (h) => `<span style="left:${(h / 24) * 100}%">${esc(new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' }))}</span>`;
  return `<div class="wd-card wd-day">
    <div class="wd-ch"><span>Daylight today</span><span class="wd-s">${Math.floor(len / 60)} h ${Math.round(len % 60)} min of sun</span></div>
    <div class="wd-dbar" style="background:${bar}"><i style="left:${p.now}%"></i></div>
    <div class="wd-dticks">${[0, 6, 12, 18].map(tick).join('')}</div>
    <div class="wd-dfacts">
      <span><b>${clock(t.sunrise)}</b>Sunrise</span>
      <span><b>${t.goldenHour instanceof Date && !isNaN(t.goldenHour) ? clock(t.goldenHour) : '–'}</b>Golden hour</span>
      <span><b>${clock(t.sunset)}</b>Sunset</span>
      <span><b>${t.night instanceof Date && !isNaN(t.night) ? clock(t.night) : '–'}</b>Fully dark</span>
    </div>
  </div>`;
}
