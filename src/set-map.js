// The map of Settings: its categories, the topics inside each, and the words people look for them
// by. Settings draws its menus from it, and both search boxes (Settings' own and Ctrl+K) read it.
// What a topic holds is in set-panes.js, under the same path ("music/visualizer").
//
// `find`: [the setting's name, other words for it, the title of its group when a topic has several].
// `core`: only Aster Core has it. A category without topics shows its settings straight away.
const svg = {
  brush: '<path d="M14 4l6 6-9 9H5v-6z"/>',
  drop: '<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3z"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  star: '<path d="M12 4l2.3 5 5.2.6-3.9 3.6 1.1 5.3L12 15.8l-4.7 2.7 1.1-5.3L4.5 9.6 9.7 9z"/>',
  rain: '<path d="M7 14h10a3.5 3.5 0 0 0 .4-7A5.5 5.5 0 0 0 6.7 8 3 3 0 0 0 7 14zM8 18l-1 2M12 18l-1 2M16 18l-1 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 14h16"/>',
  bars: '<path d="M4 14v4M8 10v8M12 6v12M16 10v8M20 13v5"/>',
  play: '<path d="M8 5l11 7-11 7z"/>',
  ban: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  spotify: '<circle cx="12" cy="12" r="9"/><path d="M7.5 9.5c3-1 6.5-.7 9 .8M8 12.6c2.5-.7 5.3-.4 7.4.8M8.6 15.4c2-.5 4-.3 5.6.6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7zM10 20h4"/>',
  sidebar: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 4v16"/>',
  pin: '<path d="M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  plane: '<path d="M3 13l18-8-6 16-3-6z"/>',
  pad: '<path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 4a2.5 2.5 0 0 1-4.3 1.3L14.5 16h-5l-1.6 1.8a2.5 2.5 0 0 1-4.3-1.3l-.6-4A4 4 0 0 1 7 8z"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  keys: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M7 14h10M7 10h.01M12 10h.01M17 10h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  plug: '<path d="M9 3v4M15 3v4M6 7h12v4a6 6 0 0 1-12 0zM12 17v4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  save: '<path d="M12 4v11M8 11l4 4 4-4M5 20h14"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  tube: '<path d="M9 3h6M10 3v6l-5 8.6A2.3 2.3 0 0 0 7 21h10a2.3 2.3 0 0 0 2-3.4L14 9V3"/>',
  window: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/>',
};

export const CATS = [
  { id: 'look', block: 'Look and music', name: 'Look', words: 'Style, theme, colours, text size', tile: '#5b8def', icon: svg.brush, topics: [
    { id: 'style', name: 'Style and theme', icon: svg.brush, find: [['Style', 'retromorphism retro aster core look skin design'], ['Theme', 'dark light mode'], ['Wear', 'retromorphism clean loved used vintage scratches old age'], ['Dull mode', 'quiet plain grey calm']] },
    { id: 'colours', name: 'Colours', icon: svg.drop, find: [['Background colours', 'theme album game space photo nasa preset color'], ['Accent', 'highlight play button color'], ['Glass', 'see-through transparent frosted cards'], ['Corners', 'round square'], ['Text size', 'bigger smaller font zoom scale']] },
    { id: 'night', name: 'Night dimming', icon: svg.moon, find: [['Dim at night', 'dark hours brightness evening']] },
  ] },
  { id: 'background', core: true, name: 'Background', words: 'Living sky, stars, glow', tile: '#4f6fd8', icon: svg.star, topics: [
    { id: 'weather', name: 'Weather outside', icon: svg.rain, find: [['Living background', 'effects rain snow wind storm frost real-time sky']] },
    { id: 'stars', name: 'Stars and sky', icon: svg.star, find: [['Stars and sky', 'effects constellations moon meteor aurora eclipse'], ['Stars when paused', 'slow stop still']] },
    { id: 'glow', name: 'Glow', icon: svg.sun, find: [['Breathing light', 'aura animation pulse beat']] },
  ] },
  { id: 'music', name: 'Music', words: 'Layout, visualizer, Spotify, history', tile: '#e0609a', icon: svg.bars, topics: [
    { id: 'layout', name: 'Page layout', icon: svg.grid, find: [['Layout', 'classic big art minimal strip across the room custom arrange']] },
    { id: 'visualizer', name: 'Visualizer', icon: svg.bars, find: [['Visualizer', 'bars wave rings dust aurora constellation intensity gradient spectrum needles trace meter']] },
    { id: 'effects', core: true, name: 'Effects', icon: svg.star, find: [['Song mood', 'energy lively calm tempo bpm stars dust aura speed'], ['Cover motion', 'album cover drift zoom']] },
    { id: 'playback', name: 'Playback', icon: svg.play, find: [['Media keys', 'keyboard play pause next previous'], ['Scroll for volume', 'wheel mouse']] },
    { id: 'ignored', name: 'Ignored apps', icon: svg.ban, find: [['Ignored apps', 'ignore app browser youtube firefox chrome edge apple music source player exclude block hide']] },
    { id: 'spotify', name: 'Spotify', icon: svg.spotify, find: [['Spotify account', 'connect disconnect sign in log out login']] },
    { id: 'details', name: 'Song details', icon: svg.info, find: [['Song details', 'credits bpm tempo key feel lookup background musicbrainz reccobeats privacy forget clear days']] },
    { id: 'history', name: 'Listening history', icon: svg.clock, find: [['Listening history', 'heat map recap clear songs delete']] },
  ] },
  { id: 'clock', name: 'Clock and timers', words: 'Clock face, focus, sleep, wake-up', tile: '#7b8cff', icon: svg.timer, topics: [
    { id: 'face', name: 'Clock and idle screen', icon: svg.clock, find: [['Clock', 'desk clock face flip analogue orbit words 12 24 hour seconds date'], ['Idle screen', 'screensaver after minutes']] },
    { id: 'focus', name: 'Focus timer', icon: svg.timer, find: [['Focus timer', 'pomodoro glow chime length']] },
    { id: 'sleep', name: 'Sleep timer', icon: svg.moon, find: [['Sleep timer', 'pause stop fade minutes night end of song']] },
    { id: 'wake', name: 'Wake-up', icon: svg.bell, find: [['Wake-up', 'alarm morning play music time days']] },
  ] },
  { id: 'pages', block: 'Pages', name: 'Pages and dashboard', words: 'Sidebar order, dashboard panels', tile: '#2fb8ac', icon: svg.sidebar, topics: [
    { id: 'sidebar', name: 'Sidebar pages', icon: svg.sidebar, find: [['Sidebar', 'pages order hide reorder menu move']] },
    { id: 'dashboard', name: 'Dashboard', icon: svg.grid, find: [['Dashboard', 'mini player small second window panels layout compact wide two rows desk clock']] },
  ] },
  { id: 'weather', name: 'Weather and alerts', words: 'Place, morning card, sky alerts', tile: '#4f8fe0', icon: svg.rain, topics: [
    { id: 'place', name: 'Place', icon: svg.pin, find: [['Weather place', 'city location where town']] },
    { id: 'morning', name: 'Morning card', icon: svg.sun, find: [['Morning card', 'daily today brief']] },
    { id: 'sky', name: 'Sky alerts', icon: svg.star, find: [['Sky alerts', 'notification space station iss meteor aurora']] },
    { id: 'planes', name: 'Planes overhead', icon: svg.plane, find: [['Planes overhead', 'aircraft flights notification']] },
  ] },
  { id: 'gaming', name: 'Gaming', words: 'Effects, moods, play time', tile: '#d8409c', icon: svg.pad, topics: [
    { id: 'playing', name: 'While you play', icon: svg.pad, find: [['Dull while gaming', 'game effects quiet performance fps']] },
    { id: 'ticker', name: 'Overlay ticker', icon: svg.window, find: [['Overlay ticker', 'game song temperatures corner strip']] },
    { id: 'moods', name: 'Game moods', icon: svg.drop, find: [['Game moods', 'colour color per game']] },
    { id: 'time', name: 'Play time', icon: svg.clock, find: [['Play time', 'hours played games clear', 'Play time'], ['Apps that aren’t games', 'not a game wrong ignore', 'Apps that aren’t games']] },
  ] },
  { id: 'pc', name: 'PC stats', words: 'Sensors, temperatures, ping', tile: '#1fb894', icon: svg.chip, find: [['PC sensors add-on', 'pawnio temperature cpu gpu power fan hot celsius fahrenheit', 'Sensors'], ['Ping address', 'network latency jitter', 'Network'], ['Average PC stats', 'activity cpu gpu memory history clear', 'Averages']] },
  { id: 'general', block: 'Aster', name: 'General', words: 'Window, open at login, sounds', tile: '#8a8a96', icon: svg.sliders, find: [['Keep on top', 'pin window always above', 'Window'], ['Full screen', 'fullscreen f11 maximise', 'Window'], ['Lock position and size', 'window move resize', 'Window'], ['Open at login', 'startup autostart boot start with windows', 'Window'], ['Set-up page', 'setup welcome first start options splash', 'Window'], ['Soft sounds', 'ui sound clicks chime volume mute welcome', 'Sounds']] },
  { id: 'devices', name: 'Shortcuts and devices', words: 'Keys, Stream Deck, phone, plugins', tile: '#6b6b78', icon: svg.keys, topics: [
    { id: 'keys', name: 'Shortcuts in Aster', icon: svg.keys, words: 'The keys that work in this window', find: [['Keyboard shortcuts', 'keys hotkeys']] },
    { id: 'global', name: 'Shortcuts anywhere', icon: svg.globe, find: [['Global shortcuts', 'hotkeys keys any app play pause next volume']] },
    { id: 'controllers', name: 'Stream Deck', icon: svg.grid, find: [['Stream Deck and controllers', 'elgato pair controller']] },
    { id: 'phone', name: 'Phone link', icon: svg.phone, find: [['Phone link', 'mobile network access wifi pair qr code aster link remote', 'Phone link'], ['Connected devices', 'phone paired forget disconnect alert log', 'Connected devices']] },
    { id: 'plugins', name: 'Plugins', icon: svg.plug, find: [['Plugins', 'import add remove cards extensions folder zip']] },
  ] },
  { id: 'about', name: 'About', words: 'Updates, back up, privacy', tile: '#ff9a6b', icon: svg.info, topics: [
    { id: 'version', name: 'Version and updates', icon: svg.info, find: [['Check for updates', 'update new version release automatically']] },
    { id: 'backup', name: 'Back up and share', icon: svg.save, words: 'Your settings as a code or a file', find: [['Back up and share', 'backup settings code export import copy restore reset undo']] },
    { id: 'privacy', name: 'Privacy', icon: svg.lock, words: 'What Aster sends, and to whom', find: [['Privacy', 'policy data tracking licence']] },
    { id: 'sources', name: 'Data sources', icon: svg.globe, words: 'Where the weather, news and sky come from', find: [['Data sources', 'credits licences weather maps']] },
    { id: 'test', name: 'Test tools', icon: svg.tube, words: 'Window size, weather and moons', find: [['Test tools', 'debug weather moon phase rain snow storm fog try sky'], ['Window size', 'resize width height pixels inches aspect ratio shape dimensions', 'Window size']] },
  ] },
];

/** Every topic with its path; a category without topics counts as one of its own. */
export const TOPICS = CATS.flatMap((cat) => (cat.topics ?? [cat]).map((topic) => ({
  cat, topic, core: Boolean(cat.core || topic.core),
  path: cat.topics ? `${cat.id}/${topic.id}` : cat.id,
  name: cat.topics ? `${cat.name} › ${topic.name}` : cat.name,
})));
