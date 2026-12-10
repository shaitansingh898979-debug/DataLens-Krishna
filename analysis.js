/* ============================================================
   DataLensX — analysis.js  (PHASE 2: DATASET UNDERSTANDING)
   Renders the dataset understanding page from the session
   record in data-store.js. Read-only; no charts or advanced
   EDA here (those belong to Phase 4). No network calls.
   ============================================================ */

(function () {
  'use strict';

  var REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- helpers ---------- */

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '\u2014';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  function fmtInt(value) {
    return Math.round(value).toLocaleString('en-US');
  }

  function countUp(el, target) {
    if (REDUCED_MOTION) { el.textContent = fmtInt(target); return; }
    var duration = 900;
    var startTime = null;
    function step(now) {
      if (startTime === null) startTime = now;
      var progress = Math.min((now - startTime) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = fmtInt(target * eased);
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  /* ---------- element lookups ---------- */

  var fileNameEl = document.getElementById('dash-file-name');
  var fileSizeEl = document.getElementById('dash-file-size');
  var sumRowsEl = document.getElementById('sum-rows');
  var sumColsEl = document.getElementById('sum-cols');
  var sumMissingEl = document.getElementById('sum-missing');
  var sumDupsEl = document.getElementById('sum-dups');
  var qualityScoreEl = document.getElementById('quality-score');
  var qualityVerdictEl = document.getElementById('quality-verdict');
  var qualityBarEl = document.getElementById('quality-bar');
  var qualityBarTrackEl = document.getElementById('quality-bar-track');
  var qualityChipsEl = document.getElementById('quality-chips');
  var profileGridEl = document.getElementById('profile-grid');
  var colTableBodyEl = document.getElementById('col-table-body');
  var previewCaptionEl = document.getElementById('preview-caption');
  var previewHeadEl = document.getElementById('preview-head');
  var previewBodyEl = document.getElementById('preview-body');
  var insightsListEl = document.getElementById('insights-list');

  /* ---------- renderers ---------- */

  function renderHeader(payload) {
    fileNameEl.textContent = payload.fileName || 'dataset.csv';
    fileNameEl.title = payload.fileName || '';
    fileSizeEl.textContent = formatBytes(payload.fileSize);
  }

  function renderSummary(payload) {
    countUp(sumRowsEl, payload.overview.rows);
    countUp(sumColsEl, payload.overview.cols);
    countUp(sumMissingEl, payload.quality.missingCells);
    countUp(sumDupsEl, payload.quality.duplicateRows);
  }

  function renderQuality(payload) {
    var score = payload.qualityScore;
    var verdictText;
    var levelClass;

    if (score >= 90)      { verdictText = 'Excellent'; levelClass = 'q-good'; }
    else if (score >= 75) { verdictText = 'Good'; levelClass = 'q-good'; }
    else if (score >= 60) { verdictText = 'Fair'; levelClass = 'q-warn'; }
    else                  { verdictText = 'Needs Attention'; levelClass = 'q-bad'; }

    qualityScoreEl.textContent = REDUCED_MOTION ? String(score) : '0';
    qualityScoreEl.classList.add(levelClass);
    qualityVerdictEl.textContent = verdictText + ' data quality';
    qualityVerdictEl.classList.add(levelClass);

    qualityBarTrackEl.setAttribute('aria-valuenow', String(score));
    qualityBarEl.classList.add(levelClass);
    setTimeout(function () {
      qualityBarEl.style.width = score + '%';
      if (!REDUCED_MOTION) {
        var shown = 0;
        var tick = setInterval(function () {
          shown += Math.max(1, Math.ceil((score - shown) / 6));
          if (shown >= score) { shown = score; clearInterval(tick); }
          qualityScoreEl.textContent = String(shown);
        }, 40);
      }
    }, 120);

    var q = payload.quality;
    var chips = [];

    chips.push(chip(
      'Missing cells',
      fmtInt(q.missingCells) + ' (' + q.missingPct.toFixed(1) + '%)',
      q.missingPct >= 10 ? 'is-bad' : q.missingPct >= 2 ? 'is-warn' : 'is-ok'
    ));
    chips.push(chip(
      'Duplicate rows',
      fmtInt(q.duplicateRows) + ' (' + q.duplicatePct.toFixed(1) + '%)',
      q.duplicatePct >= 5 ? 'is-bad' : q.duplicatePct > 0 ? 'is-warn' : 'is-ok'
    ));
    chips.push(chip('Empty columns', fmtInt(q.emptyColumns.length), q.emptyColumns.length > 0 ? 'is-warn' : 'is-ok'));
    chips.push(chip('Constant columns', fmtInt(q.constantColumns.length), q.constantColumns.length > 0 ? 'is-warn' : 'is-ok'));

    qualityChipsEl.innerHTML = chips.join('');
  }

  function chip(label, value, cls) {
    return '<span class="q-chip ' + cls + '">' +
      '<strong>' + value + '</strong>&nbsp;' + label + '</span>';
  }

  function renderProfile(payload) {
    var p = payload.profile;
    var emptyCount = (payload.quality.emptyColumns || []).length;
    var items = [
      ['Records (rows)', fmtInt(p.records), ''],
      ['Features (columns)', fmtInt(p.features), ''],
      ['Numeric columns', fmtInt(p.numeric), 'pi-green'],
      ['Categorical columns', fmtInt(p.categorical), 'pi-violet'],
      ['Date columns', fmtInt(p.date), ''],
      ['Unknown-type columns', fmtInt(p.unknown), ''],
      ['Missing cells', fmtInt(p.missingCells), ''],
      ['Duplicate rows', fmtInt(p.duplicateRows), ''],
      ['Empty columns', fmtInt(emptyCount), '']
    ];

    var html = '';
    for (var i = 0; i < items.length; i++) {
      html +=
        '<div class="p-item ' + items[i][2] + '">' +
          '<p class="p-label">' + items[i][0] + '</p>' +
          '<p class="p-value">' + items[i][1] + '</p>' +
        '</div>';
    }
    profileGridEl.innerHTML = html;
  }

  function typeBadge(type) {
    var cls = {
      numeric: 'tb-numeric',
      text: 'tb-text',
      date: 'tb-date',
      boolean: 'tb-boolean',
      unknown: 'tb-unknown'
    }[type] || 'tb-unknown';
    return '<span class="type-badge ' + cls + '">' + escapeHtml(type) + '</span>';
  }

  function missFillClass(pct) {
    if (pct < 2) return 'f-ok';
    if (pct < 15) return 'f-warn';
    return 'f-bad';
  }

  function renderColumnTable(payload) {
    var html = '';
    var cols = payload.columns;

    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      html +=
        '<tr>' +
          '<td class="col-name-cell" title="' + escapeHtml(c.name) + '">' + escapeHtml(c.name) + '</td>' +
          '<td>' + typeBadge(c.type) + '</td>' +
          '<td class="num">' + fmtInt(c.nonNull) + '</td>' +
          '<td class="num">' + fmtInt(c.missing) + '</td>' +
          '<td><div class="miss-bar">' +
            '<span class="miss-track"><span class="miss-fill ' + missFillClass(c.missingPct) + '" data-width="' + c.missingPct.toFixed(1) + '"></span></span>' +
            '<span class="miss-pct">' + c.missingPct.toFixed(1) + '%</span>' +
          '</div></td>' +
          '<td class="num">' + fmtInt(c.unique) + '</td>' +
        '</tr>';
    }
    colTableBodyEl.innerHTML = html;

    requestAnimationFrame(function () {
      var fills = colTableBodyEl.querySelectorAll('.miss-fill');
      for (var i = 0; i < fills.length; i++) {
        fills[i].style.width = fills[i].getAttribute('data-width') + '%';
      }
    });
  }

  function renderPreview(payload) {
    var preview = payload.preview;
    var headers = preview.headers || [];
    var rows = preview.rows || [];

    previewCaptionEl.textContent =
      'Showing ' + rows.length + ' of ' + fmtInt(payload.overview.rows) + ' rows (first records of your dataset).';

    var headHtml = '<tr>';
    for (var h = 0; h < headers.length; h++) {
      headHtml += '<th scope="col" title="' + escapeHtml(headers[h]) + '">' + escapeHtml(headers[h]) + '</th>';
    }
    headHtml += '</tr>';
    previewHeadEl.innerHTML = headHtml;

    var bodyHtml = '';
    for (var r = 0; r < rows.length; r++) {
      bodyHtml += '<tr>';
      var row = rows[r];
      for (var cIdx = 0; cIdx < row.length; cIdx++) {
        bodyHtml += '<td>' + escapeHtml(row[cIdx]) + '</td>';
      }
      bodyHtml += '</tr>';
    }
    previewBodyEl.innerHTML = bodyHtml;
  }

  function renderInsights(payload) {
    var icons = { ok: '\u2713', warn: '\u26A0', info: '\u2139' };
    var list = payload.insights || [];
    var html = '';

    for (var i = 0; i < list.length; i++) {
      var ins = list[i];
      html +=
        '<li class="insight-item">' +
          '<span class="ins-icon ins-' + ins.severity + '" aria-hidden="true">' + (icons[ins.severity] || '\u2022') + '</span>' +
          '<span>' + ins.text + '</span>' +
        '</li>';
    }
    insightsListEl.innerHTML = html;
  }

  /* ---------- boot ---------- */

  function renderPendingNotice(payload) {
    /* Excel file awaiting backend — show file info + clear notice */
    renderHeader(payload);

    var bodyEl = document.querySelector('.az-body') || document.querySelector('.main');
    var sections = document.querySelectorAll('.dcard');
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].id !== 'dash-hero' && sections[i].id !== 'pending-notice') {
        sections[i].style.display = 'none';
      }
    }

    var noticeCard = document.createElement('section');
    noticeCard.className = 'dcard';
    noticeCard.id = 'pending-notice';
    noticeCard.innerHTML =
      '<h2 class="sec-title">Spreadsheet Pending Backend Analysis</h2>' +
      '<div style="padding:1.2rem 1rem;line-height:1.7;color:var(--text-muted)">' +
        '<p><strong style="color:var(--text)">' + escapeHtml(payload.fileName || 'Spreadsheet') + '</strong> (' +
          (payload.fileType || 'xlsx').toUpperCase() + ', ' + formatBytes(payload.fileSize) + ') has been recognized and stored locally.</p>' +
        '<p>The full data understanding analysis for this Excel file will be available once the Python analysis backend is connected. ' +
          'The backend will process this file using <code>read_excel()</code> for accurate type detection and statistics.</p>' +
        '<p style="margin-top:0.8rem;padding:0.6rem 0.8rem;border-radius:8px;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.18);font-size:0.85rem">' +
          '<strong>What happens next:</strong> You can continue navigating through the pipeline. ' +
          'The Dashboard page will display what information is available. ' +
          'When the backend is connected, this file will be fully analyzed.' +
        '</p>' +
      '</div>';

    if (sections.length > 0) {
      sections[0].parentNode.insertBefore(noticeCard, sections[0].nextSibling);
    }
  }

  function init() {
    window.DataLensXStore.getSession().then(function (record) {
      /* Guard: nothing analyzed yet — back to upload */
      if (!record || !record.payload) {
        window.location.replace('index.html');
        return;
      }

      var payload = record.payload;

      /* Excel file waiting for backend — show pending notice */
      if (payload.engine === 'pending-backend') {
        renderPendingNotice(payload);
        return;
      }

      renderHeader(payload);
      renderSummary(payload);
      renderQuality(payload);
      renderProfile(payload);
      renderColumnTable(payload);
      renderPreview(payload);
      renderInsights(payload);
    });
  }

  init();
})();
