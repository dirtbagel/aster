// Settings for the morning card, sky alerts, the Overhead card and listening
// history. The switches and choices live in the shared Extras store (Settings ›
// Extras). The two actions, clearing the history and showing the morning card
// now, sit on a small card of their own, since they aren't on/off settings.

import { registerExtra } from './extras.js';
import { notice } from './notice.js';
import { listenClear } from './listening.js';
import { showDaily } from './daily.js';

const hour = (h) => new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
for (const d of [
  { key: 'dailyOn', label: 'Morning card', def: true, hint: "Once a day: the weather, NASA's image of the day, your first song and the day length" },
  { key: 'dailyHour', label: 'Show it from', def: 7, parent: 'dailyOn', choices: [5, 6, 7, 8, 9].map((h) => [h, hour(h)]) },
  { key: 'ovOn', label: 'Planes overhead', def: true, hint: "A card slides in when a plane passes over you, with where it's flying from and to" },
  { key: 'ovRadius', label: 'Plane distance', def: 3, parent: 'ovOn', choices: [[3, 'Overhead'], [5, 'Close'], [10, 'Nearby']] },
  { key: 'skyOn', label: 'Sky alerts', def: true, hint: 'Space station passes, meteor shower peaks and aurora chances where you are' },
  { key: 'skyStation', label: 'Space station passes', def: true, parent: 'skyOn' },
  { key: 'skyMeteors', label: 'Meteor shower peaks', def: true, parent: 'skyOn' },
  { key: 'skyAurora', label: 'Aurora chances', def: true, parent: 'skyOn' },
  { key: 'alertsGaming', label: 'Alerts while gaming', def: false, hint: 'Off: alerts and the Overhead card wait until no game is running' },
  { key: 'listenOn', label: 'Keep listening history', def: true, hint: "Minutes played per hour and the day's first song, kept only on this PC" },
  { key: 'heatWeeks', label: 'Heat map covers', def: 4, parent: 'listenOn', choices: [[4, '4 weeks'], [12, '12 weeks']] },
]) registerExtra(d);
window.addEventListener('aster:extras', (e) => { if (e.detail?.key === 'heatWeeks' || e.detail?.key === 'listenOn') window.dispatchEvent(new Event('aster:listen')); });

function action(text, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'menu-quiet';
  b.textContent = text;
  b.onclick = fn;
  return b;
}

/** The actions card. `card` is Settings' own card builder. */
export function skySettingsCards(card) {
  const c = card('Today and listening', '<path d="M4 14v4M8 10v8M12 6v12M16 10v8M20 13v5"/>',
    action('Show the morning card now', () => showDaily()),
    action('Clear listening history', () => {
      listenClear();
      notice({ id: 'cleared', kind: 'sun', label: 'Listening', title: 'Listening history cleared', ms: 4000 });
    }));
  c.classList.add('set-listen');
  return [c];
}
