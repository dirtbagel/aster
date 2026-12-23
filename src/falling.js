// Rain and snow coming down: slides each falling layer one tile and starts again. Moved on the
// backdrop's own clock (sky-clock.js) rather than by a CSS animation, which would redraw the whole
// window at every refresh of the screen for as long as it rains.
import { setMoving } from './sky-clock.js';

const app = document.getElementById('app');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const RAIN_MS = 1000 / 30; // rain is fast: fewer pictures would show it jumping
const HELD = ['is-hidden', 'unseen', 'idle-on'];
const layers = new Map(); // element → { kind, tall, speed, sway, off }

function fall(dt) {
  for (const [el, l] of layers) {
    l.off = (l.off + l.speed * (calm.matches ? 0.5 : 1) * dt) % l.tall;
    // Snow down the sidebar sways gently from side to side, ending each loop where it began.
    const x = l.sway && !calm.matches ? Math.sin((l.off / l.tall) * Math.PI * 2) * l.sway : 0;
    el.style.transform = `translate(${x.toFixed(1)}px, ${l.off.toFixed(1)}px)`;
  }
}

/** What falls in `el`: 'rain', 'snow' or nothing; `tall` is its tile's height, `speed` css pixels a second. */
export function setFalling(el, kind, { tall, speed, sway = 0 } = {}) {
  const l = layers.get(el);
  if (!kind || !tall) layers.delete(el);
  else layers.set(el, { kind, tall, speed, sway, off: l?.kind === kind ? l.off % tall : 0 });
  fallingUpdate();
}

function fallingUpdate() {
  const raining = [...layers.values()].some((l) => l.kind === 'rain');
  const held = document.hidden || HELD.some((c) => app.classList.contains(c)) || (raining && calm.matches); // effects off: rain stands still
  setMoving(fall, layers.size > 0 && !held, raining ? RAIN_MS : undefined);
}
new MutationObserver(fallingUpdate).observe(app, { attributes: true, attributeFilter: ['class'] });
calm.addEventListener('change', fallingUpdate);
