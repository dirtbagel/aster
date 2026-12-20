// Countdown: the date is kept in this plugin's storage, and you set it by clicking the card.
(function () {
  'use strict';
  var view = document.getElementById('view');
  var target = null; // 'YYYY-MM-DD' or null
  var editing = false;

  Aster.on('look', function (look) {
    // Calm, Dull mode and games all mean "no animation"; light/dark follows Aster.
    document.body.classList.toggle('still', look.calm || look.dull || look.gaming);
    document.documentElement.classList.toggle('light', look.theme === 'light');
  });

  function days() {
    var t = new Date(target + 'T00:00:00');
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((t - today) / 86400000);
  }

  function draw() {
    view.textContent = '';
    if (editing) {
      var input = document.createElement('input');
      input.type = 'date';
      input.value = target || '';
      input.setAttribute('aria-label', 'Date to count down to');
      var ok = document.createElement('button');
      ok.textContent = 'Save';
      ok.onclick = function (e) {
        e.stopPropagation();
        if (!input.value) return;
        target = input.value;
        editing = false;
        Aster.storage.set({ date: target }).catch(function () {});
        draw();
      };
      view.append(input, ok);
      return;
    }
    if (!target) {
      view.append(text('div', 'l', 'No date yet'), text('div', 'hint', 'Click to choose one'));
      return;
    }
    var d = days();
    var big = text('div', 'n pop', String(Math.abs(d)));
    var line = d === 0 ? 'Today!' : d > 0 ? (d === 1 ? 'day to go' : 'days to go') : (d === -1 ? 'day ago' : 'days ago');
    view.append(big, text('div', 'l', line), text('div', 'hint', target));
  }

  function text(tag, cls, t) {
    var n = document.createElement(tag);
    n.className = cls;
    n.textContent = t;
    return n;
  }

  document.body.addEventListener('click', function (e) {
    if (editing || e.target.closest('input, button')) return;
    editing = true;
    draw();
  });

  Aster.storage.get().then(function (v) {
    if (v && typeof v.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.date)) target = v.date;
    draw();
  }).catch(draw);
  // The count only changes at midnight, so checking now and then is plenty.
  setInterval(function () { if (!editing && target) draw(); }, 600000);
})();
