/**
 * Sombhabona certificate filler.
 *
 * Fills any element marked data-field="<key>" inside the certificate.
 * Values are set with textContent, so student input can never inject HTML.
 *
 * Usage:
 *   1) URL parameters:  certificate.html?name=Rahim%20Uddin&serial=SLIH-2026-001&from=17 Dec 2026&to=23 Dec 2026&batch=01&date=24 Dec 2026
 *      Add &print=1 to open the print / Save-as-PDF dialog automatically.
 *   2) From your own code:  SombhabonaCertificate.fill({ name: 'Rahim Uddin', serial: 'SLIH-2026-001', ... })
 */
(function () {
  'use strict';

  // Text shown when a field is not supplied (dotted blanks, like the printed version).
  var DEFAULTS = {
    name: '',
    serial: '....................',
    regNo: 'STP-DHA-004129',
    from: '..........................',
    to: '..........................',
    batch: '..........',
    date: '',
    course: '7 DAYS BASIC COMPUTER COURSE'
  };

  // Accept a few friendly aliases in URLs / API data.
  var ALIASES = {
    student: 'name', studentName: 'name',
    serialNo: 'serial', sl: 'serial',
    reg: 'regNo', registration: 'regNo',
    start: 'from', startDate: 'from',
    end: 'to', endDate: 'to',
    batchNo: 'batch',
    issueDate: 'date', issued: 'date'
  };

  var MAX_LEN = 80; // keeps long input from breaking the layout

  function normalise(data) {
    var out = {};
    Object.keys(data || {}).forEach(function (k) {
      var key = ALIASES[k] || k;
      if (!(key in DEFAULTS)) return;
      var v = data[k] == null ? '' : String(data[k]).trim().slice(0, MAX_LEN);
      if (v !== '') out[key] = v;
    });
    return out;
  }

  // Shrink the name font if it would overflow its 560px line.
  function fitName(el) {
    if (!el) return;
    var size = 46;
    el.style.fontSize = size + 'px';
    while (el.scrollWidth > el.clientWidth && size > 24) {
      size -= 2;
      el.style.fontSize = size + 'px';
    }
  }

  function fill(data, root) {
    root = root || document;
    var values = Object.assign({}, DEFAULTS, normalise(data));
    Object.keys(values).forEach(function (key) {
      root.querySelectorAll('[data-field="' + key + '"]').forEach(function (el) {
        el.textContent = values[key];
      });
    });
    if (values.name) document.title = 'Certificate - ' + values.name;
    var nameEl = root.querySelector('[data-field="name"]');
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { fitName(nameEl); });
    } else {
      fitName(nameEl);
    }
    return values;
  }

  function fromUrl() {
    var params = new URLSearchParams(window.location.search);
    var data = {};
    params.forEach(function (v, k) { data[k] = v; });
    return data;
  }

  function printWhenReady() {
    var go = function () { setTimeout(function () { window.print(); }, 150); };
    var imgs = Array.prototype.slice.call(document.images);
    var pending = imgs.filter(function (i) { return !i.complete; }).map(function (i) {
      return new Promise(function (r) { i.onload = i.onerror = r; });
    });
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    Promise.all(pending.concat([fonts])).then(go);
  }

  window.SombhabonaCertificate = { fill: fill, print: printWhenReady, defaults: DEFAULTS };

  document.addEventListener('DOMContentLoaded', function () {
    var data = fromUrl();
    fill(data);
    if (data.print === '1' || data.print === 'true') printWhenReady();
  });
})();
