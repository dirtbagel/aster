// Settings › General › Playback › Media keys control Aster.
import { register as registerKey, unregister as unregisterKey } from '@tauri-apps/plugin-global-shortcut';
import { runCommand } from './commands.js';
import { snap } from './state.js';
import { toast } from './util.js';

// While the switch is on, Aster takes the keyboard's play/pause, next and previous keys
// (even when another app has focus) and sends them to the player it shows, so they always
// match what you see. Off, Windows handles them as usual.
const MEDIA_KEYS = { MediaPlayPause: () => runCommand('play-pause'), MediaTrackNext: () => runCommand('next'), MediaTrackPrevious: () => runCommand('previous') };
// Off by default: Windows already sends these keys to the app that's playing.
export let mediaKeys = localStorage.getItem('mediaKeys') === '1';
export async function setMediaKeys(on) {
  mediaKeys = on;
  localStorage.setItem('mediaKeys', on ? '1' : '0');
  const keys = Object.keys(MEDIA_KEYS);
  try {
    await unregisterKey(keys).catch(() => {});
    if (on) {
      await registerKey(keys, (e) => {
        if (e.state !== 'Pressed') return;
        if (!snap?.active) { toast('Nothing is playing'); return; }
        MEDIA_KEYS[e.shortcut]?.();
      });
    }
  } catch (e) {
    console.error('Media keys', e);
    if (on) toast('Another app is using the media keys');
  }
}
