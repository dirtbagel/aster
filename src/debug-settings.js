// Settings › About › Test tools: set the window's size (window-size.js), the weather and the moon by hand to see what
// they do to Aster. The sky's values are debug.js's and last until Aster closes. Other harmless testing tools belong here too.
import { TEST_WEATHER, debugNow, resetDebug, setDebug, testMoon, testingWeather } from './debug.js';
import { moonSvg } from './moon-svg.js';
import { moonName } from './world-data.js';
import { mk } from './util.js';
import { windowSizeGroup } from './window-size.js';


// A label, a slider and what it stands at.
function slider(label, get, set, says) {
  const row = mk('div', 'choice-row dbg-row');
  const r = mk('input', 'lpv-range dbg-range');
  Object.assign(r, { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(get() * 100)) });
  r.setAttribute('aria-label', label);
  const out = mk('span', 'set-val dbg-val');
  const show = () => { out.textContent = says(); r.setAttribute('aria-valuetext', says()); };
  r.oninput = () => { set(Number(r.value) / 100); show(); };
  show();
  row.append(mk('span', '', label), r, out);
  return row;
}

/** The groups of Settings › About › Test tools. */
export function debugGroups(group, { sw, choice, action, value }, redraw, signal) {
  const look = () => action('Take a look', 'Show me', () => window.dispatchEvent(new CustomEvent('aster:go', { detail: 'music' })), 'Goes to the Music page, where it all shows.');

  const wx = choice('Weather', [['', 'Real'], ...Object.entries(TEST_WEATHER).map(([k, [name]]) => [k, name])], () => debugNow().wx, (v) => { setDebug({ wx: v }); redraw(); });
  wx.classList.add('lay-pick', 'dbg-wx');
  wx.dataset.desc = 'Stands in for the real sky everywhere in Aster: the backdrop, the sidebar, the Weather page, the dashboard and the phone.';
  const wind = choice('Wind', [['', 'Real'], ['calm', 'Calm'], ['breeze', 'Breeze'], ['strong', 'Strong']], () => debugNow().wind, (v) => setDebug({ wind: v }));
  wind.dataset.desc = 'Leans the rain and snow, with “Weather moves with the wind”.';
  const all = sw('Show every weather effect', () => debugNow().all, (on) => setDebug({ all: on }));
  all.dataset.desc = 'Rain, snow, wind, storm glow and frost show while you test, whatever is switched on under Background. Off: only the ones you use.';
  const wxRows = testingWeather() ? [wx, wind, all, look()] : [wx];

  const moon = choice('Moon', [['real', 'Real'], ['test', 'Set by hand']], () => (debugNow().moon ? 'test' : 'real'), (v) => { setDebug({ moon: v === 'test' }); redraw(); });
  moon.dataset.desc = 'Shows on the Music page at any hour, even with “Moon in the night sky” off.';
  const moonRows = [moon];
  if (debugNow().moon) {
    const pic = mk('div', 'dbg-moon');
    const draw = () => { const m = testMoon(); if (m) pic.innerHTML = `<svg aria-hidden="true" viewBox="-20 -20 40 40" width="52" height="52">${moonSvg(0, 0, 18, m.phase, m.fraction)}</svg>`; };
    draw();
    moonRows.push(pic,
      slider('Phase', () => debugNow().phase, (v) => { setDebug({ phase: v }); draw(); }, () => `${moonName(debugNow().phase)}, ${Math.round((testMoon()?.fraction ?? 0) * 100)}% lit`),
      slider('Where it is', () => debugNow().place, (v) => setDebug({ place: v }), () => { const p = debugNow().place; return p < 0.2 ? 'Rising' : p < 0.42 ? 'Climbing' : p < 0.58 ? 'At its highest' : p < 0.8 ? 'Sinking' : 'Setting'; }),
      look());
  }
  const groups = [windowSizeGroup(group, { choice, value }, redraw, signal), group('Weather', wxRows), group('Moon', moonRows)];
  if (testingWeather() || debugNow().moon) groups.push(group('', [action('Back to the real sky', 'Reset', () => { resetDebug(); redraw(); })]));
  groups[groups.length - 1].append(mk('p', 'set-foot', 'For seeing what Aster can look like. A test sky isn’t saved: closing Aster brings the real one back.'));
  return groups;
}
