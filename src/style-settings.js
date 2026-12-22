// Settings › Appearance: the style, and the colours Retromorphism lets you change.
import { RETRO, keysFaint, retroColours, saveRetroColours } from './retro-colours.js';
import { STYLES, restyle, setStyle, style } from './style.js';
import { theme } from './state.js';

const ABOUT = {
  core: 'The look Aster has always had: lit by the album cover, with the sky and the weather behind it.',
  retro: 'A modern machine that remembers early home electronics: plastic, glowing screens and keys to press. It has no sky or weather effects, and a level meter in place of the visualizers.',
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

/** One colour picker for each colour of Retromorphism's, and a way back to its own. */
export function retroColourRows({ action }, redraw) {
  const picked = retroColours();
  const usual = (r) => r[theme === 'light' ? 3 : 2];
  const warn = Object.assign(document.createElement('div'), { className: 'hint te-warn', textContent: 'This colour is close to the plastic around it, so the play key and the lights are hard to pick out.' });
  warn.setAttribute('role', 'status');
  const check = () => { warn.hidden = !picked.keys || !keysFaint(picked.keys, theme); };
  check();
  const save = () => saveRetroColours(picked);
  const reset = action('Original colours', 'Reset', () => { saveRetroColours({}); restyle(); redraw(); }, 'Puts back the colours Retromorphism came with.');
  reset.querySelector('button').disabled = !Object.keys(picked).length;
  const rows = RETRO.map((r) => {
    const [key, name] = r;
    const row = document.createElement('label');
    row.className = 'choice-row te-colour';
    const input = Object.assign(document.createElement('input'), { type: 'color', value: picked[key] ?? usual(r) });
    input.setAttribute('aria-label', name);
    row.append(Object.assign(document.createElement('span'), { textContent: name }), input);
    if (key === 'keys') row.dataset.desc = 'Play, switches and the small lights.';
    if (key === 'screen') row.dataset.desc = 'The glow of the writing in Dark, the tint of the glass in Light. The writing always stays readable.';
    if (key === 's1') row.dataset.desc = 'The stripes under the name, the badge on the set and the tabs on the cards.';
    // Live while you drag around the picker (the dashboard follows too).
    let queued = 0;
    input.oninput = () => {
      picked[key] = input.value.toLowerCase();
      check();
      reset.querySelector('button').disabled = false;
      if (!queued) queued = requestAnimationFrame(() => { queued = 0; save(); restyle(); });
    };
    // The last pick counts even if the window was covered, and so drew no frame, meanwhile.
    input.onchange = () => { save(); restyle(); };
    return row;
  });
  rows.splice(1, 0, warn);
  return [...rows, reset];
}
