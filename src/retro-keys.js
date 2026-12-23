// Retromorphism's keys are heard as they are worked (2.0.3): one sound going down, when the finger
// lands, and another coming up, when it lets go. What a key does afterwards still asks for its own
// sound by name ('tap'); sounds-retro.js leaves those out when the key has just been heard.
import { play } from './sounds.js';
import { style } from './style.js';

// Heavier machinery behind the player's keys; the side panel's and Settings' lists latch.
const DECK = '.controls button, .play, .mp-play, .lp-play';
const LATCH = '.rail-item, .set-cat';
// Switches slide when they change, which has its own sound; pictures and screens aren't keys.
const NOT = '[role="switch"], .set-frame button, button.art, .rviz, .track-actions button, [aria-disabled="true"]';

const kind = (b) => (b.matches(DECK) ? 'deck' : b.matches(LATCH) ? 'latch' : 'key');
/** Keys side by side are cut from the same plastic, but no two ring quite alike. */
const pitch = (b) => 1 + ((Array.prototype.indexOf.call(b.parentElement?.children ?? [], b) * 5) % 7 - 3) * 0.013;
let down = null;

function press(target) {
  const b = target.closest?.('button');
  if (style !== 'retro' || !b || b.disabled || b.matches(NOT)) return;
  down = { kind: kind(b), pitch: pitch(b) };
  play('press', { key: down });
}
function release() {
  if (!down) return;
  play('release', { key: down });
  down = null;
}

document.addEventListener('pointerdown', (e) => { if (e.button === 0) press(e.target); }, { passive: true, capture: true });
for (const up of ['pointerup', 'pointercancel']) document.addEventListener(up, release, { passive: true, capture: true });
document.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) press(e.target); }, { passive: true, capture: true });
document.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') release(); }, { passive: true, capture: true });
window.addEventListener('blur', () => { down = null; });
