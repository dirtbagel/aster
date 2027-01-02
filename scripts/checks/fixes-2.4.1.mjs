// The bugs fixed in 2.4.1 (check-fixes.mjs).
import { main, SONG } from './harness.mjs';

const T = {};
const on = { connected: true, needsReconnect: false, clientId: 'x', redirectUri: '' };
const track = (title) => ({ id: '1', uri: 'spotify:track:1', title, artist: 'Som', liked: false });

// Spotify refused likes and playlists once its quota was used up. Aster spent it by asking every
// 4 seconds for as long as Spotify had another song than Windows, and every 30 seconds otherwise.
const asks = async (title, playing) => {
  const p = await main({ clock: '2026-12-22T12:00:00-06:00', over: {
    spotify_status: on, spotify_queue: { current: title, currentArtist: 'Som', items: [] }, spotify_current: track(title),
  } });
  await p.evaluate((s) => window.__media(s), { ...SONG, playing });
  for (let i = 0; i < 10; i++) await p.clock.runFor(60_000);
  return [await p.evaluate(() => window.__of('spotify_queue').length), p.errs];
};
T['Aster asks Spotify only now and then'] = async () => {
  const bad = [];
  for (const [what, title, playing, most] of [['playing', 'A', true, 12], ['paused', 'A', false, 4], ['on another song', 'B', false, 10]]) {
    const [n, errs] = await asks(title, playing);
    if (n < 1 || n > most) bad.push(`${what}: asked ${n} times in 10 minutes`);
    bad.push(...errs);
  }
  return bad;
};

export default T;
