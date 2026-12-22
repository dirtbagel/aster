// Shared state: the one copy of every value that more than one module reads or changes.
// Other modules import these live bindings to read them, and change them only through
// the set…State functions at the bottom (an imported binding can't be assigned directly).
import { getName, getVersion } from '@tauri-apps/api/app';

// Window and view state used across sections (declared early: some setters run at load).
export let flipped = false;                                     // album art turned over to song info
export let locked = localStorage.getItem('locked') === '1';     // window can't be moved or resized
export let vizOn = localStorage.getItem('viz') !== '0';         // visualizer around the art
export let breathOn = localStorage.getItem('breath') !== '0';   // the player's glow breathes while music plays
export const VIZ_STYLES = ['bars', 'wave', 'rings', 'dust', 'aurora', 'constellation'];
export let vizStyle = VIZ_STYLES.includes(localStorage.getItem('vizStyle')) ? localStorage.getItem('vizStyle') : 'bars';
export let vizGradient = localStorage.getItem('vizGrad') !== '0'; // colours from the art, rotating
export const VIZ_LEVELS = { subtle: 0.6, normal: 1, bold: 1.5 };
export let vizIntensity = VIZ_LEVELS[localStorage.getItem('vizInt')] ? localStorage.getItem('vizInt') : 'normal';
export let nightDim = localStorage.getItem('nightDim') === '1';
const hourOr = (k, d) => { const n = Number(localStorage.getItem(k) ?? d); return Number.isFinite(n) ? n : d; };
export let nightFrom = hourOr('nightFrom', 23);
export let nightTo = hourOr('nightTo', 7);
export const PAGES = ['music', 'weather', 'pc', 'launcher', 'notes', 'news', 'world', 'mine', 'settings'];
export let page = PAGES.includes(localStorage.getItem('page')) ? localStorage.getItem('page') : 'music'; // change it with setPage (pages.js)
export let mode = 1;                                            // 1: the Music page (big art); 3: any other page (player docked)
// "Aster", or "Aster Sunrise" for test builds.
export let appName = 'Aster';
getName().then((n) => { appName = n; }).catch(() => {});
export let booted = false;                                      // every section has loaded

export let APP_VERSION = '';
getVersion().then((v) => { APP_VERSION = v; }).catch(() => {});

// Dull mode: a quiet look. It replaces the old "Dark glass" switch.
localStorage.removeItem('dark');
export let dull = localStorage.getItem('dull') === '1';
// "Dull while gaming": the same quiet look, on its own while a game runs.
export let dullGaming = localStorage.getItem('dullGaming') === '1';
// Theme: the rail and the cards always match. Dark (default) or Light.
export let theme = localStorage.getItem('theme') === 'light' ? 'light' : 'dark';

// What the player shows (the latest 'media' event).
export let snap = null;
// The connected Spotify account.
export let spotify = { connected: false, needsReconnect: false, clientId: null, redirectUri: '' };
// False while nobody can see the window: locked, displays asleep, or fully covered (seen.rs).
export let seen = true;

export function setFlippedState(v) { flipped = v; }
export function setLockedState(v) { locked = v; }
export function setVizOnState(v) { vizOn = v; }
export function setBreathOnState(v) { breathOn = v; }
export function setVizStyleState(v) { vizStyle = v; }
export function setVizGradientState(v) { vizGradient = v; }
export function setVizIntensityState(v) { vizIntensity = v; }
export function setNightDimState(v) { nightDim = v; }
export function setNightFromState(v) { nightFrom = v; }
export function setNightToState(v) { nightTo = v; }
export function setPageState(v) { page = v; }
export function setModeState(v) { mode = v; }
export function setBootedState(v) { booted = v; }
export function setDullState(v) { dull = v; }
export function setDullGamingState(v) { dullGaming = v; }
export function setThemeState(v) { theme = v; }
export function setSnapState(v) { snap = v; }
export function setSpotifyState(v) { spotify = v; }
export function setSeenState(v) { seen = v; }
