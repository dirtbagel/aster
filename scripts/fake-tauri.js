// Stands in for the Rust side, so Aster's pages can open in a plain browser (check-start.mjs).
// Answers a few commands with nothing much and fails the rest, as being offline would.
// window.__emit(event, payload) plays the part of an event from Rust.
(() => {
  const label = window.__label ?? 'main';
  const callbacks = {}, listeners = {};
  let n = 1;
  const at = { width: 1100, height: 800 };
  const answers = {
    'plugin:app|name': 'Aster', 'plugin:app|version': '0.0.0', 'plugin:app|tauri_version': '2',
    spotify_status: { connected: false, needsReconnect: false, clientId: null, redirectUri: '' },
    autostart_get: true, game_library: [], app_list: [], news_fetch: [], plugins_list: [],
    link_state: { installed: false, bundled: true, on: false, connected: [] }, link_log: [], link_devices: [],
    control_state: { on: false, devices: [] }, control_list: [], weather_alerts: [], sensors_info: { installed: false, bundled: true },
    'plugin:window|is_fullscreen': false, 'plugin:window|is_maximized': false, 'plugin:window|scale_factor': 1,
    'plugin:window|outer_position': { x: 0, y: 0 }, 'plugin:window|outer_size': at, 'plugin:window|inner_size': at,
    'plugin:global-shortcut|is_registered': false,
  };
  const quiet = /^plugin:|_(enable|set|off|close|push|gaming|low|pin|dash|target|history|size)$/;
  window.__asked = {};
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label }, currentWebview: { label, windowLabel: label } },
    transformCallback: (fn) => { callbacks[n] = fn; return n++; },
    unregisterCallback: (id) => { delete callbacks[id]; },
    convertFileSrc: (p) => p,
    invoke: async (cmd, args) => {
      window.__asked[cmd] = (window.__asked[cmd] ?? 0) + 1;
      if (cmd === 'plugin:event|listen') { (listeners[args.event] ??= []).push(args.handler); return n++; }
      if (cmd in answers) return answers[cmd];
      if (quiet.test(cmd)) return null;
      throw 'offline';
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__emit = (event, payload) => (listeners[event] ?? []).forEach((id) => callbacks[id]?.({ event, payload }));
  // Past the first-run welcome and today's morning card, which cover the window.
  const d = new Date(), pad = (x) => String(x).padStart(2, '0');
  localStorage.setItem('welcomed', '1');
  if (!localStorage.getItem('setupFor')) localStorage.setItem('setupFor', '0.0.0');
  localStorage.setItem('dailyShown', `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
})();
