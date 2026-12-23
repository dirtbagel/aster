// Settings › Look: the style, and the colours Retromorphism lets you change.
import { RETRO, keysFaint, retroColours, retroVars, saveRetroColours } from './retro-colours.js';
import { MINE, THEMES, accentNow, themeColours, themeId } from './retro-themes.js';
import { play } from './sounds.js';
import { WEARS, wear } from './retro-wear.js';
import { changed, describe, showWhen } from './set-ui.js';
import { STYLES, restyle, setStyle, style } from './style.js';
import { theme } from './state.js';

const ABOUT = {
  core: 'The look Aster has always had: lit by the album cover, with the sky and the weather behind it.',
  retro: 'A modern machine that remembers early home electronics: plastic, glowing screens and keys to press. It has a visualizer of its own, and no sky or weather effects.',
};

/** Which style, with a line about the one in use. */
export const styleRow = ({ choice }) => describe(choice('Style', STYLES, () => style, setStyle), () => ABOUT[style]);

/** How many years the machine has had. */
export function wearRow({ choice }) {
  const row = choice('Wear', WEARS, wear, (v) => { localStorage.setItem('retroWear', v); restyle(); });
  return describe(row, 'Clean is fresh from the box. Loved has fine marks and keys gone smooth, Used is scratched and scuffed, and Vintage has yellowed too. Words stay as clear as ever.');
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
export function retroThemeRows() {
  const grid = Object.assign(document.createElement('div'), { className: 'rt-grid' });
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Colours');
  const pressed = () => { for (const b of grid.children) b.setAttribute('aria-pressed', String(b.dataset.id === themeId())); };
  for (const [id, name] of THEMES) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'rt-tile' });
    b.dataset.id = id;
    b.append(swatch(themeColours(id, theme === 'light')), Object.assign(document.createElement('span'), { className: 'rt-name', textContent: name }));
    b.onclick = () => { dressIn(id); play('tap'); changed(b); };
    grid.append(b);
  }
  pressed();
  grid.sync = pressed;

  const row = Object.assign(document.createElement('label'), { className: 'choice-row te-colour rt-mine' });
  const mini = swatch(themeColours(MINE, theme === 'light'));
  const input = Object.assign(document.createElement('input'), { type: 'color', value: accentNow() });
  input.setAttribute('aria-label', 'Your main colour');
  row.append(Object.assign(document.createElement('span'), { textContent: 'Your main colour' }), mini, input);
  row.sync = () => row.classList.toggle('on', themeId() === MINE);
  row.sync();
  describe(row, 'Pick one colour. Aster fills in the screens, the stripes and the plastic with darker, lighter, stronger and softer shades of it.');
  const pick = () => {
    localStorage.setItem('retroAccent', input.value.toLowerCase());
    dressIn(MINE);
    dress(mini, themeColours(MINE, theme === 'light'));
    row.sync();
    pressed();
  };
  live(input, pick);
  return [grid, row];
}

// Follows a colour picker while it is dragged, once a frame. The last pick counts even if no frame
// was drawn meanwhile (the window was covered), and then the other rows catch up.
function live(input, pick) {
  let queued = 0;
  input.oninput = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; pick(); }); };
  input.onchange = () => { pick(); changed(input); };
}

const PARTS = {
  keys: 'Play, switches and the small lights.',
  screen: 'The glow of the writing in Dark, the tint of the glass in Light. The writing always stays readable.',
  s1: 'The stripes under the name, the badge on the set and the tabs on the cards.',
};
/** One colour picker for each part, over whichever set is on, and a way back to the set's own. */
export function retroColourRows({ action }) {
  const own = (key) => ({ ...usual(theme), ...themeColours(themeId(), theme === 'light') })[key];
  const warn = Object.assign(document.createElement('div'), { className: 'hint te-warn', textContent: 'This colour is close to the plastic around it, so the play key and the lights are hard to pick out.' });
  warn.setAttribute('role', 'status');
  showWhen(warn, () => keysFaint(theme));
  const reset = action('The set’s own colours', 'Reset', () => { saveRetroColours({}); restyle(); }, 'Undoes the changes made here.');
  const button = reset.querySelector('button');
  reset.sync = () => { button.disabled = !Object.keys(retroColours()).length; };
  reset.sync();
  const rows = RETRO.map(([key, name]) => {
    const row = Object.assign(document.createElement('label'), { className: 'choice-row te-colour' });
    const input = Object.assign(document.createElement('input'), { type: 'color' });
    input.setAttribute('aria-label', name);
    row.append(Object.assign(document.createElement('span'), { textContent: name }), input);
    row.sync = () => { input.value = retroColours()[key] ?? own(key); };
    row.sync();
    if (PARTS[key]) describe(row, PARTS[key]);
    // The dashboard follows too.
    live(input, () => { saveRetroColours({ ...retroColours(), [key]: input.value.toLowerCase() }); restyle(); warn.sync(); reset.sync(); });
    return row;
  });
  rows.splice(1, 0, warn);
  return [...rows, reset];
}
