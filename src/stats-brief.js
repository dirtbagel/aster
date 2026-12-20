// This week's listening and play time in three numbers, for the status that
// plugins and controllers such as the Stream Deck read (commands.js nowPlaying).
// Worked out at most every 30 seconds: the status can be asked for four times a second.

import { listenData, listenOn } from './listening.js';
import { playData, playOn } from './playtime.js';
import { playWeek, recap } from './stats.js';

let cache = null;
let at = 0;

/** { listenWeekMinutes, topArtistWeek, playWeekMinutes }; zeros and '' when a history is off. */
export function statsBrief() {
  if (cache && Date.now() - at < 30_000) return cache;
  const { days, songs } = listenData();
  const r = listenOn() ? recap(days, songs, 'week') : null;
  cache = {
    listenWeekMinutes: r ? Math.round(r.sec / 60) : 0,
    topArtistWeek: r?.artists[0]?.name ?? '',
    playWeekMinutes: playOn() ? Math.round(playWeek(playData(), 0).sec / 60) : 0,
  };
  at = Date.now();
  return cache;
}
// Cleared histories show at once.
for (const ev of ['aster:listen', 'aster:playtime']) window.addEventListener(ev, () => { cache = null; });
