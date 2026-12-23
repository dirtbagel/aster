// Animations without an end (a long title sliding, the cover's drift, the sky's slow layers) would
// draw the window at every refresh of the screen, 170 times a second on some and only 60 on others.
// They are written in CSS as usual; here their time is moved along on the backdrop's own clock
// instead: 60 times a second for what slides quickly, 30 for what drifts.
import { setMoving, SIXTY } from './sky-clock.js';

const QUICK = new Set(['mq-slide', 'sk-shine', 'spin']);
const app = document.getElementById('app') ?? document.documentElement;

const kinds = [{ every: SIXTY, loops: new Map() }, { every: 1000 / 30, loops: new Map() }];
for (const kind of kinds) {
  kind.move = (seconds) => {
    for (const [a, on] of kind.loops) {
      if (a.playState === 'idle' || !a.effect?.target?.isConnected) kind.loops.delete(a);
      else if (on) a.currentTime += seconds * 1000 * a.playbackRate;
    }
    if (![...kind.loops.values()].some(Boolean)) setMoving(kind.move, false);
  };
}

/** Which loops may move: the style sheets still say so, with animation-play-state. */
export function loopsCheck() {
  const away = document.hidden || app.classList.contains('is-hidden') || app.classList.contains('unseen');
  for (const { loops, move, every } of kinds) {
    for (const a of loops.keys()) loops.set(a, !away && getComputedStyle(a.effect.target, a.effect.pseudoElement).animationPlayState.split(',')[0] !== 'paused');
    setMoving(move, [...loops.values()].some(Boolean), every);
  }
}

/** Takes an endless animation over from the browser. */
export function takeLoop(a, quick = false) {
  a.pause();
  kinds[quick ? 0 : 1].loops.set(a, true);
  loopsCheck();
}

/** From now on every endless animation in this window is taken over as it starts. */
export const capLoops = () => document.addEventListener('animationstart', (e) => {
  for (const a of e.target.getAnimations({ subtree: true })) {
    if (a.effect?.target !== e.target || a.animationName !== e.animationName || a.effect.getTiming().iterations !== Infinity) continue;
    if (!kinds.some((k) => k.loops.has(a))) takeLoop(a, QUICK.has(a.animationName));
  }
});
new MutationObserver(loopsCheck).observe(app, { attributes: true, attributeFilter: ['class'] });
document.addEventListener('visibilitychange', loopsCheck);
