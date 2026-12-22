// Moving the window by its buttons (2.0.1). In a narrow window the top bar is nearly all
// buttons, which left hardly anywhere to take hold of it. Press one and move, and the window
// comes along; press and let go, and it is an ordinary click.
import { getCurrentWindow } from '@tauri-apps/api/window';

const SLACK = 5; // how far the pointer may wander, in pixels, and still be clicking

/** Buttons inside `bar` drag the window too. `still()` says when it must stay where it is. */
export function dragByButtons(bar, still = () => false) {
  let held = null;      // where the button was pressed
  let swallow = false;  // the press became a drag, so its click doesn't count

  bar.addEventListener('pointerdown', (e) => {
    swallow = false;
    held = null;
    if (e.button !== 0 || e.pointerType !== 'mouse' || still()) return;
    const b = e.target.closest('button');
    // A menu that opens under the bar is part of it on the page, but isn't a place to hold.
    if (b && !b.closest('[data-tauri-drag-region="false"], .fc-pop, .lk-panel')) held = { x: e.clientX, y: e.clientY };
  });
  // On the document, as a quick pull leaves the button before it has moved far enough.
  document.addEventListener('pointermove', (e) => {
    if (!held) return;
    if (!(e.buttons & 1)) { held = null; return; } // let go outside the window
    if (Math.hypot(e.clientX - held.x, e.clientY - held.y) < SLACK) return;
    held = null;
    swallow = true;
    getCurrentWindow().startDragging().catch(console.error); // Windows has the mouse from here
  }, { passive: true });
  document.addEventListener('pointerup', () => { held = null; });
  bar.addEventListener('click', (e) => {
    if (!swallow || e.detail === 0) return; // detail 0: pressed from the keyboard
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
