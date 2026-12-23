// Average PC stats (2.1): how busy the processor, graphics card and memory are, while gaming and
// the rest of the time. Aster itself does the reading and keeps the totals (sys/averages.rs), also
// while the window is hidden; this says whether it may, and adds up the days for the Activity page.

import { invoke } from '@tauri-apps/api/core';
import { extra, registerExtra } from './extras.js';
import { dayKey } from './stats.js';

registerExtra({ key: 'avgOn', label: 'Keep average PC stats', def: true,
  hint: 'CPU, graphics and memory use per day, while gaming and not, kept only on this PC. Fills the Activity page. Counts while Aster is running, also when it’s hidden' });

export const averagesOn = () => Boolean(extra('avgOn'));
const tell = () => invoke('averages_on', { on: averagesOn() }).catch(() => {});
window.addEventListener('aster:extras', (e) => { if (e.detail.key === 'avgOn') tell(); });
tell();

export const averagesClear = () => invoke('averages_clear');

/** The averages from the date `from` to today: { game: { cpu, gpu, ram }, rest: …, all: … }, null where nothing was read. */
export async function averages(from) {
  const days = await invoke('averages_get');
  const first = dayKey(from);
  const mean = (kinds, what) => {
    let sum = 0, n = 0;
    for (const [day, d] of Object.entries(days ?? {})) {
      if (day < first) continue;
      for (const k of kinds) { const [s, c] = d[k]?.[what] ?? [0, 0]; sum += s; n += c; }
    }
    return n ? sum / n : null;
  };
  const of = (...kinds) => ({ cpu: mean(kinds, 'cpu'), gpu: mean(kinds, 'gpu'), ram: mean(kinds, 'ram') });
  return { game: of('game'), rest: of('rest'), all: of('game', 'rest') };
}
