// Cover motion: a very slow drift and zoom on the album art, and a softer cross-fade between
// songs (effects.css). The class that runs it is on only while the art can be seen on the Music
// page: never while a game runs, under the idle screen, in Dull mode, with Windows' animation
// effects off, or when the window is hidden or covered, so it costs nothing then.
import { registerExtra, extra } from './extras.js';
import { calm, el } from './dom.js';

registerExtra({ key: 'coverMotion', label: 'Cover motion', def: false,
  hint: 'The album cover drifts and zooms very slowly, and cross-fades softly into the next song' });

function update() {
  const c = el.app.classList;
  const on = Boolean(extra('coverMotion')) && !calm.matches && !document.hidden && c.contains('page-music')
    && !c.contains('dull') && !c.contains('gaming') && !c.contains('unseen') && !c.contains('is-hidden')
    && !c.contains('idle-on'); // the idle screen covers the art
  if (el.art.classList.contains('cover-move') !== on) el.art.classList.toggle('cover-move', on);
}

/** Whether the cover is moving now (player.js then cross-fades songs, and keeps the old cover's place). */
export const coverMoving = () => el.art.classList.contains('cover-move');

// The app's own classes say when it is hidden, out of sight, gaming, dull or on another page.
new MutationObserver(update).observe(el.app, { attributes: true, attributeFilter: ['class'] });
window.addEventListener('aster:extras', update);
calm.addEventListener('change', update);
document.addEventListener('visibilitychange', update);
update();
