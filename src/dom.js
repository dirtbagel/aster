// Elements used across the app's modules, looked up once.
import { $ } from './util.js';

export const el = {
  app: $('app'), source: $('source'), sourceName: $('source-name'), menu: $('source-menu'),
  clock: $('clock'), pin: $('pin'), full: $('full'), minimize: $('minimize'), close: $('close'),
  art: $('art'), artImg: $('art-img'), meta: $('meta'), title: $('title'), artist: $('artist'), album: $('album'),
  seek: $('seek'), elapsed: $('elapsed'), remaining: $('remaining'),
  shuffle: $('shuffle'), prev: $('prev'), play: $('play'), next: $('next'), repeat: $('repeat'),
  queueNote: $('queue-note'), queueMsg: $('queue-msg'), queueList: $('queue-list'), queueConnect: $('queue-connect'),
  setup: $('setup'), dashLink: $('dash-link'), redirectUri: $('redirect-uri'), copyRedirect: $('copy-redirect'),
  clientId: $('client-id'), setupError: $('setup-error'), setupCancel: $('setup-cancel'), setupGo: $('setup-go'),
  trackActions: $('track-actions'), like: $('like'), add: $('add'),
  playlists: $('playlists'), plFilter: $('pl-filter'), plList: $('pl-list'), toast: $('toast'),
  volume: $('volume'), mute: $('mute'), vol: $('vol'), volPct: $('vol-pct'),
  sleep: $('sleep'), sleepMenu: $('sleep-menu'),
  viz: $('viz'),
  info: $('info'), infoBody: $('info-body'), infoClose: $('info-close'),
  layout: document.querySelector('.layout'), top: document.querySelector('.top'),
  topRight: document.querySelector('.top-right'), panel: document.querySelector('.panel'),
  metaRow: document.querySelector('.meta-row'), queue: document.querySelector('.queue'),
  rail: $('rail'), launcher: $('launcher'), thumb: $('np-thumb-img'), settings: $('settings'),
};

// Reduced motion (Windows' animation setting).
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
