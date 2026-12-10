/* ============================================================
   DataLensX — analyzing.js  (PHASE 2)
   Animated analysis pipeline. The heavy computation already
   ran on index.html; this page walks through the pipeline
   stages and hands off to the dashboard.
   No network calls, no backend.
   ============================================================ */

(function () {
  'use strict';

  var REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var STEPS = [
    'Reading dataset',
    'Detecting columns',
    'Checking data types',
    'Checking missing values',
    'Checking duplicate records',
    'Calculating statistics',
    'Generating insights',
    'Preparing dashboard'
  ];

  var EXCEL_STEPS = [
    'Reading spreadsheet',
    'Preparing file for backend',
    'Saving raw data'
  ];

  /* Progress percentage reached when each step finishes */
  var STEP_TARGETS = [10, 22, 36, 50, 62, 76, 88, 100];

  var TOTAL_DURATION_MS = REDUCED_MOTION ? 1400 : 5200;
  var DONE_HOLD_MS = REDUCED_MOTION ? 500 : 1100;

  var titleEl = document.getElementById('az-title');
  var fileNameEl = document.getElementById('az-file-name');
  var fileSizeEl = document.getElementById('az-file-size');
  var stepLabelEl = document.getElementById('az-step');
  var percentEl = document.getElementById('az-percent');
  var barEl = document.getElementById('az-bar');
  var barTrackEl = document.getElementById('az-bar-track');
  var stepsListEl = document.getElementById('az-steps');
  var cardEl = document.querySelector('.analyzing-card');

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '\u2014';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function loadPayload() {
    return window.DataLensXStore.getSession().then(function (record) {
      return record || null;
    }).catch(function () {
      return null;
    });
  }

  function renderStepList() {
    var html = '';
    for (var i = 0; i < STEPS.length; i++) {
      html += '<li class="az-step pending">' + escapeHtml(STEPS[i]) + '</li>';
    }
    stepsListEl.innerHTML = html;
  }

  function updateVisuals(percent, activeIndex, finished) {
    var shown = Math.min(100, Math.max(0, Math.round(percent)));
    barEl.style.width = shown + '%';
    percentEl.textContent = shown + '%';
    barTrackEl.setAttribute('aria-valuenow', String(shown));

    var items = stepsListEl.children;
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('done', finished || i < activeIndex);
      items[i].classList.toggle('active', !finished && i === activeIndex);
    }

    if (finished) {
      stepLabelEl.textContent = 'Analysis complete';
    } else {
      stepLabelEl.textContent = STEPS[activeIndex] + '...';
    }
  }

  function finish(isPendingBackend) {
    cardEl.classList.add('done');
    titleEl.textContent = isPendingBackend
      ? 'Spreadsheet Ready \u2713'
      : 'Analysis Complete \u2713';
    updateVisuals(100, STEPS.length - 1, true);
    setTimeout(function () {
      window.location.replace('analysis.html');
    }, DONE_HOLD_MS);
  }

  function run() {
    loadPayload().then(function (record) {
      /* Guard: no dataset in storage — go back to the upload page */
      if (!record) {
        window.location.replace('index.html');
        return;
      }

      var payload = record.payload;
      var isPendingBackend = payload && payload.engine === 'pending-backend';

      fileNameEl.textContent = (payload && payload.fileName) || 'dataset.csv';
      fileNameEl.title = (payload && payload.fileName) || '';
      fileSizeEl.textContent = formatBytes(payload && payload.fileSize);

      if (isPendingBackend) {
        /* Excel file waiting for backend — use shorter step list */
        var stepsToUse = EXCEL_STEPS;
        STEPS.length = 0;
        for (var si = 0; si < stepsToUse.length; si++) STEPS.push(stepsToUse[si]);
        STEP_TARGETS.length = 0;
        var stepPct = Math.floor(100 / stepsToUse.length);
        for (var sj = 0; sj < stepsToUse.length; sj++) {
          STEP_TARGETS.push(Math.min((sj + 1) * stepPct, 100));
        }
        STEP_TARGETS[stepsToUse.length - 1] = 100;

        titleEl.textContent = 'Preparing Spreadsheet';
        var footnoteEl = document.querySelector('.az-footnote');
        if (footnoteEl) {
          footnoteEl.innerHTML = '&#128274; This Excel file will be fully processed when the Python analysis backend is connected.';
        }
      }

      renderStepList();

      var startTime = performance.now();

      function tick(now) {
        var linear = Math.min((now - startTime) / TOTAL_DURATION_MS, 1);
        /* Ease-out so early steps feel quick, later ones deliberate */
        var eased = 1 - Math.pow(1 - linear, 2.2);
        var percent = eased * 100;

        var activeIndex = 0;
        while (
          activeIndex < STEP_TARGETS.length - 1 &&
          percent >= STEP_TARGETS[activeIndex]
        ) {
          activeIndex++;
        }

        updateVisuals(percent, activeIndex, false);

        if (linear < 1) {
          requestAnimationFrame(tick);
        } else {
          finish(isPendingBackend);
        }
      }

      requestAnimationFrame(tick);
    });
  }

  run();
})();
