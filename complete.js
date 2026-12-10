/* ============================================================
   DataLensX — complete.js  (FINAL COMPLETION PAGE)
   Fills the summary with real stored values only.
   "Start New Analysis" clears local analysis state via the
   existing DataLensXStore.clearAll() seam, then returns to
   the upload page. Nothing leaves the device.
   ============================================================ */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function fmtInt(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fillSummary(record, fileName) {
    var wrap = $('done-stats');
    var stamp = $('done-stamp');
    if (!wrap && !stamp) return;

    var cells = [];
    if (fileName) {
      cells.push(['Dataset', fileName]);
    }
    if (record && record.dataset) {
      if (record.dataset.rows) cells.push(['Rows Analyzed', fmtInt(record.dataset.rows.length)]);
      if (record.dataset.headers) cells.push(['Columns', fmtInt(record.dataset.headers.length)]);
    }
    if (record && record.stats && record.stats.after &&
        typeof record.stats.after.quality === 'number') {
      cells.push(['Final Quality Score', record.stats.after.quality + '%']);
    }
    if (record && record.history && record.history.length) {
      cells.push(['Cleaning Operations Applied', fmtInt(record.history.length)]);
    }

    if (wrap) {
      var html = '';
      for (var i = 0; i < cells.length; i++) {
        html += '<div class="ds-cell"><span class="ds-label">' + escapeHtml(cells[i][0]) +
          '</span><span class="ds-value">' + escapeHtml(cells[i][1]) + '</span></div>';
      }
      wrap.innerHTML = html;
    }

    if (stamp && record && record.savedAt) {
      stamp.textContent = 'Completed ' + new Date(record.savedAt).toLocaleString();
      stamp.hidden = false;
    }
  }

  function loadSummary() {
    if (!window.DataLensXStore || typeof window.DataLensXStore.getCleaned !== 'function') {
      return; /* values stay hidden rather than guessed */
    }
    window.DataLensXStore.getSession().then(function (session) {
      var fileName = session && session.payload ?
        (session.payload.fileName || session.payload.name || '') : '';
      window.DataLensXStore.getCleaned().then(function (record) {
        fillSummary(record, fileName);
      })['catch'](function () {
        fillSummary(null, fileName);
      });
    })['catch'](function () {
      window.DataLensXStore.getCleaned().then(function (record) {
        fillSummary(record, '');
      })['catch'](function () { /* no values available */ });
    });
  }

  function wireStartNew() {
    var btn = $('start-new-btn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      btn.disabled = true;
      var navigated = false;
      function go() {
        if (navigated) return;
        navigated = true;
        window.location.href = 'index.html';
      }
      /* safety net: never trap the user on this page */
      setTimeout(go, 2500);
      if (window.DataLensXStore && typeof window.DataLensXStore.clearAll === 'function') {
        window.DataLensXStore.clearAll().then(go)['catch'](go);
      } else {
        go();
      }
    });
  }

  /* Spaghetti rain celebration \u2014 pure decoration, zero interaction.
     Strands fall for ~3.9s max, the layer fades from 3.0s and is
     removed entirely at 3.8s. Skipped under reduced-motion. */
  function spaghettiRain() {
    if (window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    var COLORS = ['#f6d55c', '#eed7a1', '#ffd97d', '#f2cc8f', '#e9c46a'];
    var count = (window.innerWidth && window.innerWidth < 640) ? 26 : 42;

    var host = document.createElement('div');
    host.className = 'spaghetti-rain';
    host.setAttribute('aria-hidden', 'true');

    for (var i = 0; i < count; i++) {
      var s = document.createElement('span');
      s.className = 'spg';
      s.style.left = (Math.random() * 100) + '%';
      s.style.width = (4 + Math.random() * 3).toFixed(1) + 'px';
      s.style.height = Math.round(70 + Math.random() * 80) + 'px';
      var c1 = COLORS[i % COLORS.length];
      var c2 = COLORS[(i + 2) % COLORS.length];
      s.style.background = 'linear-gradient(180deg, ' + c1 + ', ' + c2 + ')';
      s.style.setProperty('--drift', Math.round(Math.random() * 160 - 80) + 'px');
      s.style.setProperty('--spin', Math.round(Math.random() * 720 - 360) + 'deg');
      s.style.animationDelay = (Math.random() * 0.9).toFixed(2) + 's';
      s.style.animationDuration = (2.0 + Math.random()).toFixed(2) + 's';
      host.appendChild(s);
    }

    document.body.appendChild(host);

    setTimeout(function () { host.className += ' is-done'; }, 3000);
    setTimeout(function () {
      if (host.parentNode) host.parentNode.removeChild(host);
    }, 3800);
  }

  function init() {
    loadSummary();
    wireStartNew();
    spaghettiRain();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
