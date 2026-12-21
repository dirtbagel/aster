// The phone's stand-in for the desktop's dom.js, for the shared modules that import it
// (viz-fx.js, sky-mood.js): the album art is the phone's cover, and "calm" is the phone's own
// reduced motion or the PC's effects switch for phones (the visualizer then draws its calm way).
import { effectsOn } from '../state.js';

export const el = {
  get art() { return document.querySelector('.p-viz-host .p-cover') ?? document.body; },
  get app() { return document.getElementById('app'); },
};
export const calm = { get matches() { return !effectsOn(); }, addEventListener() {} };
