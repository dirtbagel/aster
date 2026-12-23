// Settings › About › Test tools: test values that stand in for the real weather and the real moon, so you can see
// how Aster looks in a storm or under a full moon without waiting for one. Kept only until Aster
// closes (sessionStorage), and nothing here is saved, sent or able to do harm. This module only
// holds the values: weather.js and sky-night.js read them, debug-settings.js shows the controls.
const KEY = 'debug';
const REAL = { wx: '', wind: '', all: true, moon: false, phase: 0.5, place: 0.3 };
let d = { ...REAL };
try { d = { ...REAL, ...(JSON.parse(sessionStorage.getItem(KEY)) || {}) }; } catch { /* the real thing */ }

// Each test sky: its name, the weather code Aster knows it by, and a temperature (°F) that suits it.
export const TEST_WEATHER = {
  clear: ['Clear', 0, 64], partly: ['Partly cloudy', 2, 62], cloud: ['Cloudy', 3, 56], fog: ['Fog', 45, 48],
  rain: ['Rain', 63, 52], snow: ['Snow', 73, 18], storm: ['Storm', 95, 66],
};
// Where the test wind comes from (degrees) and its speed in m/s.
const WIND = { calm: [270, 0.3], breeze: [270, 3], strong: [270, 10] };

export const debugNow = () => d;
export const testingWeather = () => Boolean(TEST_WEATHER[d.wx]);
/** Whether a test sky should show its effects even where their own switches are off. */
export const showAllWeather = () => testingWeather() && d.all;
/** Changes some test values and tells the sky to look again. */
export function setDebug(next) {
  const wx = (next.wx ?? d.wx) !== d.wx || (next.wind ?? d.wind) !== d.wind || (next.all ?? d.all) !== d.all;
  d = { ...d, ...next };
  try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch { /* keep in memory */ }
  window.dispatchEvent(new CustomEvent('aster:debug', { detail: { wx } }));
}
export const resetDebug = () => setDebug(REAL);

/** The forecast's `current` with the test weather laid over it (just as it was when not testing). */
export function withTestWeather(current) {
  const t = TEST_WEATHER[d.wx];
  if (!t) return current;
  const w = WIND[d.wind];
  return {
    ...current, weather_code: t[1], temperature_2m: t[2], apparent_temperature: t[2],
    ...(w ? { wind_from: w[0], wind_ms: w[1], wind_speed_10m: w[1] * 2.23694 } : {}),
  };
}
/** The test moon, or null: its phase (0 new to 1), how much is lit, and where it stands (0 rising to 1 setting). */
export function testMoon() {
  if (!d.moon) return null;
  return { phase: d.phase, fraction: (1 - Math.cos(d.phase * 2 * Math.PI)) / 2, place: d.place };
}
