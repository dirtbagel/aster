// aster-plugin.js: a small helper for talking to Aster from a plugin card.
// Copy this file next to your card and load it with <script src="aster-plugin.js"></script>.
// It is a classic script (no modules), so it works in the sandboxed frame as it is.
(function () {
  'use strict';
  var listeners = {};
  var pending = {};
  var nextId = 1;
  var last = {};   // the latest message of each kind, so on() can answer at once

  function send(msg) {
    // The frame has no origin of its own, so the parent is addressed with '*'.
    window.parent.postMessage(Object.assign({ aster: 1 }, msg), '*');
  }

  function ask(type, fields) {
    return new Promise(function (resolve, reject) {
      var reqId = nextId++;
      var timer = setTimeout(function () { delete pending[reqId]; reject(new Error('Aster didn\'t answer.')); }, 15000);
      pending[reqId] = { resolve: resolve, reject: reject, timer: timer };
      send(Object.assign({ type: type, reqId: reqId }, fields));
    });
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return; // only Aster
    var m = e.data;
    if (!m || m.aster !== 1) return;
    if (m.type === 'reply') {
      var p = pending[m.reqId];
      if (!p) return;
      clearTimeout(p.timer);
      delete pending[m.reqId];
      if (m.ok) p.resolve(m.data); else p.reject(new Error(m.reason || 'That didn\'t work.'));
      return;
    }
    last[m.type] = m;
    (listeners[m.type] || []).forEach(function (fn) { fn(m); });
  });

  window.Aster = {
    // Aster.on('status' | 'weather' | 'look' | 'init', fn). If that message already arrived, fn runs once straight away.
    on: function (type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
      if (last[type]) fn(last[type]);
    },
    // Runs one of the commands listed in plugin.json. Rejects with a plain sentence if it can't run.
    command: function (name, args) { return ask('command', { name: name, args: args || {} }); },
    // GET a page from one of the hosts listed in plugin.json. Resolves { status, contentType, body }.
    fetch: function (url) { return ask('fetch', { url: url }); },
    storage: {
      get: function () { return ask('storage-get'); },       // resolves what was saved, or null
      set: function (value) { return ask('storage-set', { value: value }); } // up to 64 KB of JSON
    }
  };

  send({ type: 'hello' });
})();
