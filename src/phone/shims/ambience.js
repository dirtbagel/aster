// The phone's stand-in for the desktop's ambience.js (sky-mood.js asks it whether a game is
// calming Aster down): the PC tells the phone when a game runs.
import { ph } from '../state.js';

export const gameCalm = () => ph.gaming;
