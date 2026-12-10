/**
 * Sombhabona certificate, web version.
 *
 * Opens as  /certificate/certificate.html?no=SIH-26-XXXXXXXX
 * and fills itself ONLY from the issued record in the database (GET /api/certificates/:no),
 * so nobody can print a genuine-looking certificate by editing the URL.
 * Values are set with textContent, so stored names can never inject HTML.
 * Add &print=1 to open the print / Save-as-PDF dialog once it has loaded.
 */
(function () {
  'use strict';

  var DEFAULTS = {
    name: '',
    serial: '',
    regNo: 'STP-DHA-004129', // institute's training-provider registration
    from: '',
    to: '',
    batch: '',
    date: '',
    course: '7 DAYS BASIC COMPUTER COURSE',
    text: 'The above named individual has successfully completed the hands-on training in computer literacy, hardware, operating systems, English & Bangla typing, Microsoft Word, e-mail, web browsing and digital safety at Sombhabona Learning and Innovation Hub, Mirpur, Dhaka.',
    seal: '7 DAYS',
    verifyUrl: ''
  };

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // "2026-12-24" or an ISO timestamp -> "24 Dec 2026" (Bangladesh time)
  function fmtDate(value) {
    if (!value) return '';
    var d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00+06:00') : new Date(value);
    if (isNaN(d.getTime())) return '';
    var bd = new Date(d.getTime() + 6 * 60 * 60 * 1000); // shift to UTC+6, then read UTC parts
    return String(bd.getUTCDate()).padStart(2, '0') + ' ' + MONTHS[bd.getUTCMonth()] + ' ' + bd.getUTCFullYear();
  }

  function fitName(el) {
    if (!el) return;
    var size = 40;
    el.style.fontSize = size + 'px';
    while (el.scrollWidth > el.clientWidth && size > 22) {
      size -= 2;
      el.style.fontSize = size + 'px';
    }
  }

  function fill(values) {
    Object.keys(values).forEach(function (key) {
      document.querySelectorAll('[data-field="' + key + '"]').forEach(function (el) {
        el.textContent = values[key];
      });
    });
    // Longer course names (other courses) get a smaller font so they stay on one or two lines
    var courseEl = document.querySelector('[data-field="course"]');
    if (courseEl) courseEl.style.fontSize = (values.course || '').length > 60 ? '18px' : (values.course || '').length > 38 ? '21px' : '';
    var sealEl = document.querySelector('[data-field="seal"]');
    if (sealEl) sealEl.style.fontSize = values.seal && values.seal !== DEFAULTS.seal ? '18px' : '';
    var nameEl = document.querySelector('[data-field="name"]');
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    fonts.then(function () { fitName(nameEl); });
  }

  // Phones: shrink the 1123px certificate to the screen width (print stays full A4)
  function fitToScreen() {
    var cert = document.getElementById('certificate');
    if (!cert) return;
    var available = window.innerWidth - 24;
    cert.style.zoom = available < 1123 ? String(available / 1123) : '';
  }

  function setState(state, message) {
    document.body.setAttribute('data-state', state);
    var msg = document.getElementById('status-message');
    if (msg && message) msg.textContent = message;
  }

  function printWhenReady() {
    var imgs = Array.prototype.slice.call(document.images);
    var pending = imgs.filter(function (i) { return !i.complete; }).map(function (i) {
      return new Promise(function (r) { i.onload = i.onerror = r; });
    });
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    Promise.all(pending.concat([fonts])).then(function () {
      setTimeout(function () { window.print(); }, 150);
    });
  }

  function load() {
    var params = new URLSearchParams(window.location.search);
    var no = (params.get('no') || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{6,30}$/.test(no)) {
      setState('invalid', 'No certificate number given. Use the link from your verification page.');
      return;
    }

    fetch('/api/certificates/' + encodeURIComponent(no), { headers: { Accept: 'application/json' } })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) { return { ok: res.ok, data: data }; });
      })
      .then(function (r) {
        var c = r.data || {};
        if (!r.ok || !c.valid) {
          setState('invalid', c.revoked
            ? 'Certificate ' + no + ' has been revoked.'
            : 'No certificate found with number ' + no + '.');
          return;
        }
        var verifyUrl = window.location.origin + '/#verify?no=' + encodeURIComponent(c.certificateNo);
        fill(Object.assign({}, DEFAULTS, {
          name: c.name,
          course: c.course || DEFAULTS.course,
          // Other courses: a general sentence and seal instead of the free course's topics
          text: !c.course || c.course === DEFAULTS.course ? DEFAULTS.text
            : 'The above named individual has successfully completed the course named below at Sombhabona Learning and Innovation Hub, Mirpur, Dhaka.',
          seal: !c.course || c.course === DEFAULTS.course ? DEFAULTS.seal : 'COURSE',
          serial: c.certificateNo,
          from: fmtDate(c.courseFrom),
          to: fmtDate(c.completedOn),
          batch: c.batchNo || '',
          date: fmtDate(c.issuedAt),
          verifyUrl: verifyUrl.replace(/^https?:\/\//, '')
        }));
        document.title = 'Certificate - ' + c.name + ' (' + c.certificateNo + ')';
        setState('ready');
        if (params.get('print') === '1') printWhenReady();
      })
      .catch(function () {
        setState('invalid', 'Could not load the certificate. Check your connection and try again.');
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('print-btn');
    if (btn) btn.addEventListener('click', printWhenReady);
    fitToScreen();
    window.addEventListener('resize', fitToScreen);
    load();
  });
})();
