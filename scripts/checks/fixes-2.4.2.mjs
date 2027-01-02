// The bugs fixed in 2.4.2 (check-fixes.mjs): bursts of requests to Spotify.
import { main, SONG } from './harness.mjs';

const T = {};
const on = { connected: true, needsReconnect: false, clientId: 'x', redirectUri: '' };

// Opens Aster with a Spotify that takes 300 ms to answer and always knows the song playing.
const open = async () => {
  const p = await main({ over: { spotify_status: on } });
  await p.evaluate(() => {
    const real = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd !== 'spotify_queue' && cmd !== 'spotify_playlists') return real(cmd, args);
      window.__calls.push([cmd, args]);
      const t = window.__song;
      await new Promise((r) => setTimeout(r, 300));
      if (cmd === 'spotify_playlists') return [{ id: 'p', name: 'Mine', image: null, count: 1 }];
      return { current: t, currentArtist: 'Som', items: [], song: { id: t, uri: `spotify:track:${t}`, title: t, artist: 'Som', liked: false } };
    };
  });
  p.play = (title) => p.evaluate((s) => { window.__song = s.title; window.__media(s); }, { ...SONG, title, trackKey: title });
  p.asked = (cmd) => p.evaluate((c) => window.__of(c).length, cmd);
  return p;
};
const canLike = (p) => p.evaluate(() => { const b = document.getElementById('like'); return Boolean(b?.offsetParent) && !b.disabled; });

T['Skipping through songs asks Spotify once it stops'] = async () => {
  const bad = [], p = await open();
  for (let i = 0; i < 6; i++) { await p.play(`S${i}`); await p.waitForTimeout(1300); }
  await p.waitForTimeout(2200);
  const n = await p.asked('spotify_queue');
  if (n !== 2) bad.push(`asked ${n} times for 6 songs`);
  if (!await canLike(p)) bad.push('the song it stopped on can\'t be liked');
  return bad.concat(p.errs);
};

T['A song that changes while Spotify answers is still looked up soon'] = async () => {
  const bad = [], p = await open();
  await p.play('A');
  await p.waitForTimeout(1050); // the look at A is under way
  await p.play('B');
  await p.waitForTimeout(3200);
  if (!await canLike(p)) bad.push('B can\'t be liked');
  const n = await p.asked('spotify_queue');
  if (n !== 2) bad.push(`asked ${n} times`);
  return bad.concat(p.errs);
};

T['Opening the playlists twice asks for them once'] = async () => {
  const bad = [], p = await open();
  await p.play('A');
  await p.waitForTimeout(1500);
  await p.evaluate(() => { const b = document.getElementById('add'); b.click(); b.click(); b.click(); });
  await p.locator('.pl-item').first().waitFor();
  const n = await p.asked('spotify_playlists');
  if (n !== 1) bad.push(`asked ${n} times`);
  return bad.concat(p.errs);
};

export default T;
