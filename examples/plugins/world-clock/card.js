// World clock: three time zones kept in storage. No network: the browser knows the zones.
(function () {
  'use strict';
  var DEFAULT = [
    { name: 'London', zone: 'Europe/London' },
    { name: 'New York', zone: 'America/New_York' },
    { name: 'Tokyo', zone: 'Asia/Tokyo' }
  ];
  var cities = DEFAULT;
  var view = document.getElementById('view');
  var hint = document.getElementById('hint');
  var timer = 0;
  var still = false;

  Aster.on('look', function (look) {
    still = look.calm || look.dull || look.gaming;
    document.body.classList.toggle('tick', !still); // the colon only blinks when motion is welcome
    document.documentElement.classList.toggle('light', look.theme === 'light');
    schedule();
  });

  function time(zone) {
    try {
      var parts = new Intl.DateTimeFormat([], { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
      return [parts.find(function (p) { return p.type === 'hour'; }).value, parts.find(function (p) { return p.type === 'minute'; }).value];
    } catch (e) { return null; }
  }

  function draw() {
    view.textContent = '';
    cities.forEach(function (c, i) {
      var row = document.createElement('div');
      row.className = 'row';
      var name = document.createElement('button');
      name.className = 'city';
      name.textContent = c.name;
      name.title = 'Change this city';
      name.onclick = function () { edit(i, row); };
      var t = document.createElement('span');
      t.className = 't';
      var hm = time(c.zone);
      if (hm) {
        t.append(hm[0], Object.assign(document.createElement('span'), { className: 'sep', textContent: ':' }), hm[1]);
      } else t.textContent = '--';
      row.append(name, t);
      view.append(row);
    });
  }

  // A city is a name and a time zone, such as "Paris, Europe/Paris".
  function edit(i, row) {
    var input = document.createElement('input');
    input.value = cities[i].name + ', ' + cities[i].zone;
    input.setAttribute('aria-label', 'City name, then time zone');
    row.replaceChildren(input);
    input.focus();
    input.onkeydown = function (e) {
      if (e.key === 'Escape') { hint.hidden = true; draw(); }
      if (e.key !== 'Enter') return;
      var bits = input.value.split(',').map(function (s) { return s.trim(); });
      if (bits.length !== 2 || !time(bits[1])) { hint.textContent = 'Write it as "Paris, Europe/Paris".'; hint.hidden = false; return; }
      hint.hidden = true;
      cities = cities.map(function (c, j) { return j === i ? { name: bits[0].slice(0, 24), zone: bits[1] } : c; });
      Aster.storage.set({ cities: cities }).catch(function () {});
      draw();
    };
  }

  // Once a second only while a colon blinks; otherwise once a minute is enough.
  function schedule() {
    clearInterval(timer);
    timer = setInterval(function () { if (!view.querySelector('input')) draw(); }, still ? 30000 : 1000);
  }

  Aster.storage.get().then(function (v) {
    if (v && Array.isArray(v.cities) && v.cities.length === 3 && v.cities.every(function (c) { return c && typeof c.name === 'string' && time(c.zone); })) cities = v.cities;
    draw();
    schedule();
  }).catch(function () { draw(); schedule(); });
})();
