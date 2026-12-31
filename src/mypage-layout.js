// How My page is laid out (2.3), chosen in a bar that shows while you edit the page: how big the
// player is, whether it sits above or below the cards, and whether the page fills a wide window.
// The first choice of each is how the page always was. Kept in localStorage under each key.
import './styles/mypage-layout.css';

const CHOICES = [
  { key: 'myPlayerSize', name: 'Player size', def: 'medium', all: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
  { key: 'myPlayerPlace', name: 'Player place', def: 'top', all: [['top', 'Top'], ['bottom', 'Bottom']] },
  { key: 'myPageWidth', name: 'Page width', def: 'normal', all: [['normal', 'Normal'], ['wide', 'Wide']] },
];
const now = ({ key, all, def }) => { const v = localStorage.getItem(key); return all.some(([k]) => k === v) ? v : def; };

const app = document.getElementById('app');
const player = document.querySelector('.mp-player');
const grid = document.querySelector('.mp-grid');

export function applyLayout() {
  const [size, place, width] = CHOICES.map(now);
  app.classList.toggle('mp-small', size === 'small');
  app.classList.toggle('mp-large', size === 'large');
  app.classList.toggle('mp-wide', width === 'wide');
  // Moved rather than only drawn there, so Tab follows what you see.
  const below = grid.nextElementSibling === player;
  if (place === 'bottom' && !below) grid.after(player);
  else if (place === 'top' && below) grid.before(player);
}

let draw = () => {};
export function resetLayout() {
  for (const { key } of CHOICES) localStorage.removeItem(key);
  applyLayout();
  draw();
}

/** The bar of choices. `changed` runs after each one; `reset` puts all of My page back. */
export function layoutBar({ changed, reset }) {
  const bar = document.createElement('section');
  bar.className = 'mp-opts';
  bar.hidden = true;
  bar.setAttribute('aria-label', 'Layout of My page');
  draw = () => {
    bar.innerHTML = CHOICES.map((c) => `<div class="mp-opt" data-key="${c.key}"><span class="mp-s">${c.name}</span><span class="lr-sw" role="radiogroup" aria-label="${c.name}">${
      c.all.map(([k, n]) => `<button type="button" class="lr-b" role="radio" aria-checked="${k === now(c)}" data-v="${k}">${n}</button>`).join('')}</span></div>`).join('')
      + '<button type="button" class="mp-chip mp-reset">Reset My page</button>';
  };
  draw();
  let sure = 0;
  bar.addEventListener('click', (e) => {
    const r = e.target.closest('.mp-reset');
    if (r) {
      // It takes your cards with it, so it asks once.
      if (!sure) { r.textContent = 'Press again to reset'; sure = setTimeout(() => { sure = 0; draw(); }, 4000); return; }
      clearTimeout(sure);
      sure = 0;
      reset();
      bar.querySelector('.mp-reset').focus({ preventScroll: true });
      return;
    }
    const b = e.target.closest('[data-v]');
    if (!b) return;
    const { key } = b.closest('.mp-opt').dataset;
    localStorage.setItem(key, b.dataset.v);
    applyLayout();
    for (const x of b.parentElement.children) x.setAttribute('aria-checked', String(x === b));
    changed();
  });
  return bar;
}
