// Plugin frames and the messages they send, shared by the main window (plugins.js) and the
// dashboard window (dash-plugins.js). One copy means both windows enforce exactly the same
// rules: a sandboxed iframe with no identity, a sender decided by the frame it came from
// (event.source) and never by an id the card writes, a 10 s hello deadline and a flood limit.
// Each window passes in `host`, the few things that differ between them. See docs/PLUGINS.md.

const HELLO_MS = 10_000;   // a card that hasn't said hello by then is counted as broken
const BURST_MAX = 60;      // more messages than this in one second is counted as broken
const BASE = 'http://asterplugin.localhost';

/**
 * host: plugin(id) → manifest info; command(plugin, name, args) → {ok, reason?}; fetch/storage go
 * to Rust through `call`; look() → what cards are told about the look; status(id) / weather(id)
 * → data or undefined; quiet() → true while a game runs; stopped(id) → a plugin hung or flooded;
 * changed() → frames came or went, or one said hello; noteClass → class of the plain messages.
 */
export function createBroker(host, call) {
  const mounts = new Set(); // { plugin, cardId, size, frame, box, hello, timer, count, second }

  const note = (text) => Object.assign(document.createElement('p'), { className: host.noteClass, textContent: text });

  function post(m, msg) {
    try { m.frame.contentWindow?.postMessage({ aster: 1, ...msg }, '*'); } catch { /* frame is going away */ }
  }
  const reply = (m, reqId, ok, extra = {}) => post(m, { type: 'reply', reqId, ok, ...extra });

  /** Puts a plugin's card into `box`, replacing anything mounted there before. */
  function mount(box, pluginId, cardId, size) {
    unmount(box);
    const p = host.plugin(pluginId);
    const card = p?.enabled && !p.error ? p.cards.find((c) => c.id === cardId) : null;
    if (!card) { box.replaceChildren(note('This card isn\'t available. Check Settings › Shortcuts and devices › Plugins.')); return null; }
    const frame = document.createElement('iframe');
    frame.className = `pl-frame pl-${size}`;
    frame.title = `${p.name}: ${card.name}`;
    frame.setAttribute('sandbox', 'allow-scripts'); // no same-origin: the card gets an empty identity
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.setAttribute('allow', '');
    frame.src = `${BASE}/${encodeURIComponent(p.id)}/${card.file.split('/').map(encodeURIComponent).join('/')}`;
    const m = { plugin: p.id, cardId, size, frame, box, hello: false, timer: 0, count: 0, second: 0 };
    m.timer = setTimeout(() => { if (!m.hello) host.stopped(p.id); }, HELLO_MS);
    mounts.add(m);
    box.replaceChildren(frame);
    host.changed();
    return m;
  }

  /** Removes whatever card is mounted in `box`. */
  function unmount(box) {
    let any = false;
    for (const m of [...mounts]) {
      if (m.box !== box) continue;
      clearTimeout(m.timer);
      m.frame.src = 'about:blank';
      m.frame.remove();
      mounts.delete(m);
      any = true;
    }
    if (any) host.changed();
  }
  const unmountAll = () => { for (const m of [...mounts]) unmount(m.box); };

  /** Removes every card of a plugin, leaving a plain sentence in its place (if given one). */
  function say(id, text) {
    for (const m of [...mounts]) {
      if (m.plugin !== id) continue;
      const box = m.box;
      unmount(box);
      if (text) box.replaceChildren(note(text));
    }
  }

  window.addEventListener('message', (e) => {
    const m = [...mounts].find((x) => x.frame.contentWindow === e.source);
    if (!m) return; // not one of our cards
    const now = Date.now();
    if (now - m.second > 1000) { m.second = now; m.count = 0; }
    if (++m.count > BURST_MAX) { host.stopped(m.plugin); return; }
    const d = e.data;
    if (!d || d.aster !== 1 || typeof d.type !== 'string') return;
    handle(m, d).catch((err) => { console.error('Plugin message', err); if (d.reqId != null) reply(m, d.reqId, false, { reason: 'That didn\'t work just now.' }); });
  });

  async function handle(m, d) {
    const p = host.plugin(m.plugin);
    if (!p?.enabled) return;
    const { reqId } = d;
    if (d.type === 'hello') {
      if (m.hello) return;
      m.hello = true;
      clearTimeout(m.timer);
      post(m, { type: 'init', plugin: p.id, card: m.cardId, size: m.size, access: p.access, look: host.look() });
      host.changed();
      pushTo(m);
    } else if (d.type === 'command') {
      if (typeof d.name !== 'string' || !p.access.commands.includes(d.name)) return reply(m, reqId, false, { reason: `${p.name} isn't allowed to use "${String(d.name).slice(0, 40)}".` });
      const r = await host.command(p, d.name, d.args ?? {});
      reply(m, reqId, r.ok, r.ok ? {} : { reason: r.reason });
    } else if (d.type === 'fetch') {
      if (typeof d.url !== 'string') return reply(m, reqId, false, { reason: 'The address must be text.' });
      try { reply(m, reqId, true, { data: await call('plugin_fetch', { id: p.id, url: d.url }) }); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
    } else if (d.type === 'storage-get') {
      try { reply(m, reqId, true, { data: await call('plugin_storage_get', { id: p.id }) }); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
    } else if (d.type === 'storage-set') {
      try { await call('plugin_storage_set', { id: p.id, value: d.value ?? null }); reply(m, reqId, true); } catch (err) { reply(m, reqId, false, { reason: String(err) }); }
    } else if (reqId != null) reply(m, reqId, false, { reason: 'That message type doesn\'t exist.' });
  }

  // ---------- To cards ----------
  const ready = (m, key) => m.hello && host.plugin(m.plugin)?.access?.[key];
  /** What one card gets when it says hello, so it never starts blank. */
  function pushTo(m) {
    if (host.quiet()) return;
    if (ready(m, 'nowPlaying')) { const v = host.status(m.plugin); if (v !== undefined) post(m, { type: 'status', nowPlaying: v }); }
    if (ready(m, 'weather')) { const v = host.weather(m.plugin); if (v !== undefined) post(m, { type: 'weather', brief: v }); }
  }
  function pushAll(type) {
    if (host.quiet()) return;
    for (const m of mounts) {
      if (type === 'status' && ready(m, 'nowPlaying')) { const v = host.status(m.plugin); if (v !== undefined) post(m, { type, nowPlaying: v }); }
      if (type === 'weather' && ready(m, 'weather')) { const v = host.weather(m.plugin); if (v !== undefined) post(m, { type, brief: v }); }
    }
  }
  function pushLook() {
    const l = host.look();
    for (const m of mounts) if (m.hello) post(m, { type: 'look', ...l });
  }

  return {
    mount, unmount, unmountAll, say, pushAll, pushLook,
    size: () => mounts.size,
    ids: () => new Set([...mounts].map((m) => m.plugin)),
    wants: (key) => [...mounts].some((m) => host.plugin(m.plugin)?.access?.[key]),
    note,
  };
}
