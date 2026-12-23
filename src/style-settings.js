// Settings › Appearance: the style, and the colours Retromorphism lets you change.
import { RETRO, keysFaint, retroColours, retroVars, saveRetroColours } from './retro-colours.js';
import { MINE, THEMES, accentNow, themeColours, themeId } from './retro-themes.js';
import { play } from './sounds.js';
import { WEARS, wear } from './retro-wear.js';
import { STYLES, restyle, setStyle, style } from './style.js';
import { theme } from './state.js';

const ABOUT = {
  core: 'The look Aster has always had: lit by the album cover, with the sky and the weather behind it.',
  retro: 'A modern machine that remembers early home electronics: plastic, glowing screens and keys to press. It has a visualizer of its own, and no sky or weather effects.',
};

/** Which style, with a line about the one in use. redraw() draws Settings again. */
export function styleRow({ choice }, redraw) {
  const row = choice('Style', STYLES, () => style, (v) => {
    setStyle(v);
    redraw();
    document.querySelector('.settings [aria-label="Style"] .on')?.focus({ preventScroll: true }); // the row was made again
  });
  row.dataset.desc = ABOUT[style];
  return row;
}

/** How many years the machine has had. */
export function wearRow({ choice }) {
  const row = choice('Wear', WEARS, wear, (v) => { localStorage.setItem('retroWear', v); restyle(); });
  row.dataset.desc = 'Clean is fresh from the box. Loved has fine marks and keys gone smooth, Used is scratched and scuffed, and Vintage has yellowed too. Words stay as clear as ever.';
  return row;
}

// A little machine wearing a set of colours: plastic, a lit screen, a key and the stripes.
function swatch(colours) {
  const n = Object.assign(document.createElement('span'), { className: 'rt-mini' });
  n.setAttribute('aria-hidden', 'true');
  n.innerHTML = '<i class="rt-screen"></i><i class="rt-key"></i><i class="rt-stripes"></i>';
  dress(n, colours);
  return n;
}
function dress(n, colours) {
  const vars = retroVars({ ...usual(theme), ...colours }, theme);
  // Sunset's own plastic, unless the set tints it: this must not follow the set in use now
  for (const [k, v] of Object.entries({ '--bh': theme === 'light' ? 86 : 265, '--bt': 1, ...vars })) n.style.setProperty(k, v);
}
const usual = (t) => Object.fromEntries(RETRO.map((r) => [r[0], r[t === 'light' ? 3 : 2]]));

const dressIn = (id) => { localStorage.setItem('retroTheme', id); saveRetroColours({}); restyle(); };

/** Twelve ready-made sets, and one worked out from a main colour of your own. */
export function retroThemeRows(redraw) {
  const now = themeId(), light = theme === 'light';
  const grid = Object.assign(document.createElement('div'), { className: 'rt-grid' });
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Colours');
  for (const [id, name] of THEMES) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'rt-tile' });
    b.append(swatch(themeColours(id, light)), Object.assign(document.createElement('span'), { className: 'rt-name', textContent: name }));
    b.setAttribute('aria-pressed', String(now === id));
    b.onclick = () => {
      dressIn(id);
      play('tap');
      redraw();
      document.querySelector('.rt-tile[aria-pressed="true"]')?.focus({ preventScroll: true }); // the tiles were made again
    };
    grid.append(b);
  }

  const row = Object.assign(document.createElement('label'), { className: 'choice-row te-colour rt-mine' });
  const mini = swatch(themeColours(MINE, light));
  const input = Object.assign(document.createElement('input'), { type: 'color', value: accentNow() });
  input.setAttribute('aria-label', 'Your main colour');
  row.append(Object.assign(document.createElement('span'), { textContent: 'Your main colour' }), mini, input);
  row.classList.toggle('on', now === MINE);
  row.dataset.desc = 'Pick one colour. Aster fills in the screens, the stripes and the plastic with darker, lighter, stronger and softer shades of it.';
  let queued = 0;
  const pick = () => {
    localStorage.setItem('retroAccent', input.value.toLowerCase());
    dressIn(MINE);
    dress(mini, themeColours(MINE, light));
    row.classList.add('on');
    for (const b of grid.children) b.setAttribute('aria-pressed', 'false');
  };
  input.oninput = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; pick(); }); };
  // The last pick counts even if no frame was drawn meanwhile. The pickers below follow it.
  input.onchange = () => { pick(); redraw(); };
  return [grid, row];
}

/** One colour picker for each part, over whichever set is on, and a way back to the set's own. */
export function retroColourRows({ action }, redraw) {
  const picked = retroColours();
  const set = { ...usual(theme), ...themeColours(themeId(), theme === 'light') };
  const warn = Object.assign(document.createElement('div'), { className: 'hint te-warn', textContent: 'This colour is close to the plastic around it, so the play key and the lights are hard to pick out.' });
  warn.setAttribute('role', 'status');
  const check = () => { warn.hidden = !keysFaint(theme); };
  check();
  const save = () => { saveRetroColours(picked); restyle(); check(); };
  const reset = action('The set’s own colours', 'Reset', () => { saveRetroColours({}); restyle(); redraw(); }, 'Undoes the changes made here.');
  reset.querySelector('button').disabled = !Object.keys(picked).length;
  const rows = RETRO.map(([key, name]) => {
    const row = document.createElement('label');
    row.className = 'choice-row te-colour';
    const input = Object.assign(document.createElement('input'), { type: 'color', value: picked[key] ?? set[key] });
    input.setAttribute('aria-label', name);
    row.append(Object.assign(document.createElement('span'), { textContent: name }), input);
    if (key === 'keys') row.dataset.desc = 'Play, switches and the small lights.';
    if (key === 'screen') row.dataset.desc = 'The glow of the writing in Dark, the tint of the glass in Light. The writing always stays readable.';
    if (key === 's1') row.dataset.desc = 'The stripes under the name, the badge on the set and the tabs on the cards.';
    // Live while you drag around the picker (the dashboard follows too).
    let queued = 0;
    input.oninput = () => {
      picked[key] = input.value.toLowerCase();
      reset.querySelector('button').disabled = false;
      if (!queued) queued = requestAnimationFrame(() => { queued = 0; save(); });
    };
    // The last pick counts even if the window was covered, and so drew no frame, meanwhile.
    input.onchange = save;
    return row;
  });
  rows.splice(1, 0, warn);
  return [...rows, reset];
}
