/* ============================================================
   DataLensX — dashboard.js  (PHASE 4C: FINAL PRESENTATION)
   ------------------------------------------------------------
   The decision-ready final page. Reuses, never re-implements:

     - cleaned record ......... DataLensXStore.getCleaned()
     - full analysis .......... DataLensXEDA.buildAnalysis()
     - KPIs / insights / chart plan / chart rendering
                               DataLensXVIZ (Phase 4B exports)
     - PDF document writer .... DataLensXAnalysisPdf.generate()

   Everything shown is computed from the actual dataset. If any
   single component fails, it is skipped safely and the rest of
   the dashboard still renders.
   ============================================================ */

(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function fmtInt(v) { return Math.round(v).toLocaleString('en-US'); }

  function fmtNum(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return '\u2014';
    var r = Math.round(v);
    if (Math.abs(v - r) < 1e-9) return fmtInt(r);
    return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '\u2014';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  var state = {
    record: null,
    ds: null,
    analysis: null,
    pdfBlob: null,
    pdfFailed: false
  };

  /* ============================================================
     BOOT
     ============================================================ */

  function showNoData(reason) {
    var hero = $('dash-hero');
    if (hero) hero.classList.add('hero-warn');
    var icon = $('hero-icon');
    if (icon) icon.innerHTML = '!';
    var sub = $('hero-sub');
    if (sub) {
      sub.textContent = (reason ? reason + ' ' : '') +
        'No cleaned dataset was found. Run the automatic cleaning step first.';
    }
    var chips = $('hero-chips');
    if (chips) {
      chips.innerHTML =
        '<a class="chip chip-ok" href="cleaning.html">Run Automatic Cleaning \u2192</a>';
    }
    var sections = document.querySelectorAll('.dash-main .dcard');
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].id !== 'dash-hero') sections[i].style.display = 'none';
    }
    var btn = $('btn-download-pdf');
    if (btn) btn.parentNode.removeChild(btn);
  }

  function showExcelPending(payload) {
    var hero = $('dash-hero');
    if (hero) hero.className = 'dcard status-hero hero-warn';
    var icon = $('hero-icon');
    if (icon) icon.innerHTML = '\u23F3';
    var nameEl = $('dash-file-name');
    if (nameEl) nameEl.textContent = payload.fileName || 'Spreadsheet';
    var metaEl = $('dash-file-meta');
    if (metaEl) {
      metaEl.textContent = (payload.fileType || 'xlsx').toUpperCase() +
        ' \u00B7 ' + formatBytes(payload.fileSize) +
        ' \u00B7 pending backend';
    }
    var sub = $('hero-sub');
    if (sub) {
      sub.textContent = (payload.fileName || 'This spreadsheet') +
        ' has been recognized and stored locally. Full dashboard analytics will be ' +
        'available once the Python analysis backend is connected. ' +
        'The backend will process this file using read_excel() for accurate analysis.';
    }
    var chips = $('hero-chips');
    if (chips) {
      chips.innerHTML =
        '<span class="chip chip-warn"><span aria-hidden="true">&#128336;</span> Awaiting Backend</span>';
    }
    var sections = document.querySelectorAll('.dash-main .dcard');
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].id !== 'dash-hero') sections[i].style.display = 'none';
    }
    var btn = $('btn-download-pdf');
    if (btn) btn.parentNode.removeChild(btn);
  }

  function boot() {
    if (!window.DataLensXStore || typeof window.DataLensXStore.getCleaned !== 'function') {
      showNoData('Storage module failed to load.');
      return;
    }

    /* Check the main session first for pending-backend Excel files */
    window.DataLensXStore.getSession().then(function (sessionRecord) {
      if (sessionRecord && sessionRecord.payload && sessionRecord.payload.engine === 'pending-backend') {
        showExcelPending(sessionRecord.payload);
        return;
      }

      window.DataLensXStore.getCleaned().then(function (record) {
        var ds = record && record.dataset;
        if (!ds || !ds.headers || !ds.headers.length || !ds.rows || !ds.rows.length) {
          showNoData();
          return;
        }
        state.record = record;
        state.ds = ds;

        try {
          state.analysis = window.DataLensXEDA.buildAnalysis(ds.headers, ds.rows);
        } catch (err) {
          showNoData('The analysis engine could not process this dataset.');
          return;
        }

        renderHero();
        renderHealth();
        renderKpisAndInsights();
        mountVisualizations();
        renderStatHighlights();
        renderRelations();
        renderTrendSummary();
        renderOutlierSummary();
        renderBusinessInsights();
        renderConclusion();
        prepareReport();
      })['catch'](function () {
        showNoData('Could not read the cleaned dataset.');
      });
    })['catch'](function () {
      showNoData('Could not read session data.');
    });
  }

  /* ============================================================
     HERO + HEALTH
     ============================================================ */

  function renderHero() {
    var a = state.analysis;
    var nameEl = $('dash-file-name');
    if (nameEl) nameEl.textContent = 'Cleaned Dataset';
    var metaEl = $('dash-file-meta');
    if (metaEl) {
      metaEl.textContent = fmtInt(state.ds.rows.length) + ' rows \u00B7 ' +
        fmtInt(state.ds.headers.length) + ' variables' +
        (state.record.savedAt
          ? ' \u00B7 cleaned ' + new Date(state.record.savedAt).toLocaleString()
          : '');
    }
    var sub = $('hero-sub');
    if (sub) {
      sub.textContent = 'A decision-ready summary generated automatically from ' +
        fmtInt(a.meta.rows) + ' records \u2014 no configuration required.';
    }
  }

  function healthCard(label, valueHtml, subText) {
    return '<div class="health-card"><p class="health-label">' + escapeHtml(label) +
      '</p><p class="health-value">' + valueHtml + '</p>' +
      (subText ? '<p class="health-sub">' + escapeHtml(subText) + '</p>' : '') +
      '</div>';
  }

  function renderHealth() {
    var host = $('health-grid');
    if (!host) return;
    var st = state.record.stats || {};
    var b = st.before || {};
    var aft = st.after || {};
    var a = state.analysis;

    var rowsRemoved = Math.max((b.rows || 0) - (aft.rows || 0), 0);
    var dupsRemoved = Math.max((b.duplicates || 0) - (aft.duplicates || 0), 0);
    var missingHandled = Math.max((b.missing || 0) - (aft.missing || 0), 0);
    var colsRemoved = Math.max((b.cols || 0) - (aft.cols || 0), 0);

    var totalOutliers = 0;
    for (var i = 0; i < a.profile.columns.length; i++) {
      var col = a.profile.columns[i];
      if (col.outliers && col.outliers.count) totalOutliers += col.outliers.count;
    }

    var qBefore = typeof b.quality === 'number' ? b.quality : null;
    var qAfter = typeof aft.quality === 'number' ? aft.quality : null;

    var html = '';

    html += '<div class="health-card"><p class="health-label">Data Quality</p>' +
      '<p class="health-value hv-good">' +
      (qBefore === null ? '\u2014' : qBefore + '%') +
      ' <span class="hv-arrow">\u2192</span> ' +
      (qAfter === null ? '\u2014' : qAfter + '%') + '</p>' +
      '<div class="quality-track"><div class="quality-fill" style="width:' +
      (qAfter === null ? 0 : Math.min(qAfter, 100)) + '%"></div></div></div>';

    html += healthCard('Rows Removed', fmtInt(rowsRemoved),
      rowsRemoved ? 'empty / invalid rows' : 'nothing to remove');

    html += healthCard('Duplicates', dupsRemoved + ' removed',
      dupsRemoved ? 'first occurrence kept' : 'no duplicates found');

    html += healthCard('Missing Values', missingHandled + ' handled',
      missingHandled ? 'filled with medians / modes' : 'no gaps detected');

    if (colsRemoved > 0) {
      html += healthCard('Columns Removed', fmtInt(colsRemoved),
        'entirely empty columns');
    }

    html += healthCard('Potential Outliers', fmtInt(totalOutliers),
      totalOutliers ? 'flagged by IQR \u00B7 retained' : 'none flagged');

    host.innerHTML = html;
  }

  /* ============================================================
     KPIs + INSIGHTS — rendered by the Phase 4B builders
     ============================================================ */

  function renderKpisAndInsights() {
    var viz = window.DataLensXVIZ;
    if (!viz) return;

    try {
      if (typeof viz.buildKpis === 'function' && typeof viz.renderKpis === 'function') {
        viz.renderKpis(viz.buildKpis(state.ds, state.analysis));
      }
    } catch (err) {
      console.warn('[DataLensX] dashboard KPIs skipped:', err);
    }

    try {
      if (typeof viz.buildInsightCards === 'function' &&
          typeof viz.renderInsightCards === 'function') {
        viz.renderInsightCards(viz.buildInsightCards(state.analysis));
      }
    } catch (err) {
      console.warn('[DataLensX] dashboard insights skipped:', err);
    }
  }

  /* ============================================================
     IMPORTANT VISUALIZATIONS — top picks from the Phase 4B plan
     ============================================================ */

  function mountVisualizations() {
    var viz = window.DataLensXVIZ;
    var grid = $('viz-top-grid');
    if (!viz || !grid || typeof viz.buildChartPlan !== 'function' ||
        typeof viz.mountInto !== 'function') {
      return;
    }
    try {
      var plan = viz.buildChartPlan(state.ds, state.analysis);
      var picks = [];
      for (var i = 0; i < plan.length && picks.length < 6; i++) {
        if (plan[i].topPick) picks.push(plan[i]);
      }
      var rendered = viz.mountInto(grid, picks);
      if (!rendered && !plan.length) {
        var sec = $('sec-viz');
        if (sec) sec.style.display = 'none';
      }
    } catch (err) {
      console.warn('[DataLensX] dashboard visualizations skipped:', err);
    }
  }

  /* ============================================================
     STATISTICAL HIGHLIGHTS — compact blocks for primary variables
     ============================================================ */

  function renderStatHighlights() {
    var host = $('stats-grid');
    if (!host) return;
    var tops = state.analysis.executive.topNumeric;
    if (!tops.length) {
      var sec = $('sec-stats');
      if (sec) sec.style.display = 'none';
      return;
    }

    var html = '';
    for (var i = 0; i < Math.min(tops.length, 3); i++) {
      var col = tops[i];
      var s = col.stats;
      html += '<div class="stat-block">' +
        '<p class="stat-block-name">' + escapeHtml(col.name) + '</p>' +
        '<div class="stat-rows">' +
        statRow('Average', fmtNum(s.mean)) +
        statRow('Median', fmtNum(s.median)) +
        statRow('Std Dev', fmtNum(s.stdDev)) +
        statRow('Range', fmtNum(s.min) + ' \u2013 ' + fmtNum(s.max)) +
        '</div></div>';
    }
    host.innerHTML = html;
  }

  function statRow(k, v) {
    return '<div class="stat-row"><span class="k">' + k + '</span><span class="v">' +
      escapeHtml(v) + '</span></div>';
  }

  /* ============================================================
     RELATIONSHIP / TREND / OUTLIER SUMMARIES
     ============================================================ */

  function renderRelations() {
    var list = $('relations-list');
    if (!list) return;
    var usable = [];
    for (var i = 0; i < state.analysis.relationships.length && usable.length < 4; i++) {
      if (state.analysis.relationships[i].usable) usable.push(state.analysis.relationships[i]);
    }
    if (!usable.length) return;

    var html = '';
    for (i = 0; i < usable.length; i++) {
      var r = usable[i];
      html += '<li class="find-item">' +
        '<span class="find-pair">' + escapeHtml(r.varA) + ' \u2194 ' + escapeHtml(r.varB) + '</span>' +
        '<span class="find-r">r = ' + r.r.toFixed(2) + '</span>' +
        '<span class="' + (r.direction === 'positive' ? 'dir-up' : 'dir-down') + '">' +
        escapeHtml(capitalize(r.strength)) + ' ' + capitalize(r.direction) + '</span>' +
        '</li>';
    }
    list.innerHTML = html;
    var sec = $('sec-relations');
    if (sec) sec.hidden = false;
  }

  function renderTrendSummary() {
    var host = $('trend-summary');
    if (!host) return;
    var t = null;
    for (var i = 0; i < state.analysis.trends.length; i++) {
      if (state.analysis.trends[i].meaningful) { t = state.analysis.trends[i]; break; }
    }
    if (!t) return;

    var dirClass = t.direction === 'increasing' ? 'dir-up'
      : t.direction === 'decreasing' ? 'dir-down' : 'dir-flat';

    host.innerHTML =
      '<p style="font-size:0.95rem;color:var(--text-muted);line-height:1.6">' +
      '<strong style="color:var(--text)">' + escapeHtml(t.numCol) + '</strong> ' +
      (t.direction === 'increasing' ? 'increased' : t.direction === 'decreasing' ? 'decreased' : 'held stable') +
      ' by <strong class="' + dirClass + '">' + (t.changePct >= 0 ? '+' : '') +
      t.changePct.toFixed(1) + '%</strong> over the analyzed period (' +
      escapeHtml(t.nPoints) + ' ' + escapeHtml(t.granularity) + ' buckets from ' +
      escapeHtml(t.dateCol) + ').</p>';

    var sec = $('sec-trend');
    if (sec) sec.hidden = false;
  }

  function renderOutlierSummary() {
    var list = $('outlier-list');
    if (!list) return;
    var findings = state.analysis.executive.outlierFindings;
    if (!findings.length) return;

    var total = 0;
    for (var i = 0; i < findings.length; i++) total += findings[i].outliers.count;

    var html = '<li class="find-item"><span><strong>' + fmtInt(total) +
      ' potential outlier' + (total === 1 ? '' : 's') + ' detected</strong>' +
      (findings.length > 1 ? ' across ' + findings.length + ' variables.' : '.') +
      ' Flagged values are retained for review \u2014 nothing was deleted.</span></li>';
    for (i = 0; i < Math.min(findings.length, 3); i++) {
      var col = findings[i];
      html += '<li class="find-item">' +
        '<span class="find-pair">' + escapeHtml(col.name) + '</span>' +
        '<span class="find-r">' + fmtInt(col.outliers.count) + ' flagged</span>' +
        '<span class="find-detail">' + col.outliers.pct.toFixed(1) +
        '% outside IQR fences</span></li>';
    }
    list.innerHTML = html;
    var sec = $('sec-outliers');
    if (sec) sec.hidden = false;
  }

  /* ============================================================
     AUTOMATIC FINAL CONCLUSION — every sentence computed
     ============================================================ */

  function buildConclusionSentences() {
    var a = state.analysis;
    var c = a.profile.counts;
    var out = [];

    out.push(
      'The cleaned dataset contains ' + fmtInt(a.meta.rows) + ' records across ' +
      fmtInt(a.meta.cols) + ' variables (' + c.numeric + ' numeric, ' +
      (c.categorical + c.boolean) + ' categorical or text, and ' + c.date + ' date).'
    );

    var rel = null;
    for (var i = 0; i < a.relationships.length; i++) {
      if (a.relationships[i].usable) { rel = a.relationships[i]; break; }
    }
    if (rel) {
      out.push(
        capitalize(rel.varA) + ' and ' + capitalize(rel.varB) + ' show a ' +
        rel.strength + ' ' + rel.direction + ' association (r = ' + rel.r.toFixed(2) +
        '), meaning they tend to move together \u2014 an association, not a cause.'
      );
    } else {
      out.push('No strong linear associations emerged among the numeric variables.');
    }

    var tr = null;
    for (i = 0; i < a.trends.length; i++) {
      if (a.trends[i].meaningful) { tr = a.trends[i]; break; }
    }
    if (tr) {
      out.push(
        capitalize(tr.numCol) + ' moved ' + tr.direction + ' by ' +
        Math.abs(tr.changePct).toFixed(1) + '% over the analyzed period.'
      );
    } else if (a.groupComparisons.length && a.groupComparisons[0].meaningful) {
      var gc = a.groupComparisons[0];
      out.push(
        'Average ' + gc.varNum + ' differs most between the "' +
        gc.groups[0].label + '" and "' + gc.groups[gc.groupCount - 1].label +
        '" groups of ' + gc.varCat + '.'
      );
    }

    /* lowest relative variability among solid numerics */
    var lowVar = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      var col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.stats || col.stats.count < 10) continue;
      if (!(col.stats.mean > 0)) continue;
      var cv = col.stats.stdDev / col.stats.mean;
      if (!lowVar || cv < lowVar.cv) lowVar = { col: col, cv: cv };
    }
    if (lowVar) {
      out.push(
        capitalize(lowVar.col.name) + ' shows comparatively lower variability ' +
        '(std dev ' + fmtNum(lowVar.col.stats.stdDev) + '), making it the most stable metric analyzed.'
      );
    }

    var worst = null, total = 0;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.outliers || !col.outliers.count) continue;
      total += col.outliers.count;
      if (!worst || col.outliers.pct > worst.outliers.pct) worst = col;
    }
    if (total > 0) {
      out.push(
        fmtInt(total) + ' potential outliers were identified (mostly in ' + worst.name +
        ') and retained for review rather than deleted.'
      );
    }

    var dom = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (!col.topCategory || col.cardinality === 'constant' || col.cardinality === 'near-constant') continue;
      if (col.topCategory.pct < 55) continue;
      if (!dom || col.topCategory.pct > dom.topCategory.pct) dom = col;
    }
    if (dom) {
      out.push(
        '"' + String(dom.topCategory.label) + '" is the dominant category in ' + dom.name +
        ', covering ' + dom.topCategory.pct.toFixed(1) + '% of entries.'
      );
    }

    return out;
  }

  function renderConclusion() {
    var host = $('conclusion-body');
    if (!host) return;
    var sentences;
    try { sentences = buildConclusionSentences(); } catch (err) { sentences = []; }

    var html = '';
    for (var i = 0; i < sentences.length; i++) {
      html += '<p>' + escapeHtml(sentences[i]) + '</p>';
    }
    if (!sentences.length) {
      html = '<p>The dataset was too small or uniform for deeper conclusions; ' +
        'the statistics above summarize what it contains.</p>';
    }
    html += '<span class="conclusion-tag">\u2713 Generated automatically from your computed results</span>';
    host.innerHTML = html;
  }

  function capitalize(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /* ============================================================
     ANALYSIS REPORT PDF — real values only
     ============================================================ */

  var REPORT_CONTENT_W = 595.28 - 100; /* A4 width minus the PDF margins */

  function colNumbers(ds, idx) {
    var out = [];
    for (var r = 0; r < ds.rows.length; r++) {
      if (window.DataLensXEDA.isMissingValue(ds.rows[r][idx])) continue;
      var n = window.DataLensXEDA.parseNumberLike(ds.rows[r][idx]);
      if (!isNaN(n)) out.push(n);
    }
    return out;
  }

  /* ============================================================
     BUSINESS INSIGHTS — smart column detection + real metrics
     ============================================================ */

  var BIZ_PATTERNS = {
    sales:    /\b(sales?|revenue|amount|total.?amount|income|turnover|gross.?sales|net.?sales|billing)\b/i,
    profit:   /\b(profit|margin|earnings?|net.?income|gross.?profit|operating.?income)\b/i,
    quantity: /\b(quantity|qty|units?|count|volume|num.?sold)\b/i,
    category: /\b(category|cat|segment|type|group|department|class|subcategory|product.?type)\b/i,
    product:  /\b(product|item|sku|good|article|model|variant|brand)\b/i,
    region:   /\b(region|location|area|territory|zone|city|state|province|country|market|district|branch|store|outlet)\b/i,
    date:     /\b(date|time|period|month|quarter|year|day|week|fiscal|yr|qtr)\b/i,
    customer: /\b(customer|client|buyer|user|subscriber|account|member|patient|student)\b/i
  };

  function detectBusinessColumns() {
    var ds = state.ds;
    var a = state.analysis;
    var result = { sales: null, profit: null, quantity: null, category: null, product: null, region: null, date: null, customer: null };

    for (var c = 0; c < ds.headers.length; c++) {
      var name = ds.headers[c];
      for (var role in BIZ_PATTERNS) {
        if (!Object.prototype.hasOwnProperty.call(BIZ_PATTERNS, role)) continue;
        if (BIZ_PATTERNS[role].test(name)) {
          if (result[role] !== null) continue;
          var colProf = null;
          for (var p = 0; p < a.profile.columns.length; p++) {
            if (a.profile.columns[p].idx === c) { colProf = a.profile.columns[p]; break; }
          }
          result[role] = { idx: c, name: name, profile: colProf };
          break;
        }
      }
    }
    return result;
  }

  function buildBusinessInsights() {
    var ds = state.ds;
    var a = state.analysis;
    var biz = detectBusinessColumns();
    var items = [];

    function fmtCurrency(v) {
      if (v === null || v === undefined || isNaN(v)) return '\u2014';
      var abs = Math.abs(v);
      if (abs >= 1e9) return (v / 1e9).toFixed(2) + 'B';
      if (abs >= 1e6) return (v / 1e6).toFixed(2) + 'M';
      if (abs >= 1e4) return (v / 1e3).toFixed(1) + 'K';
      return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    }

    function catTopBottom(colIdx) {
      var freq = {};
      var total = 0;
      for (var r = 0; r < ds.rows.length; r++) {
        var v = ds.rows[r][colIdx];
        if (window.DataLensXEDA.isMissingValue(v)) continue;
        var k = String(v).trim();
        freq[k] = (freq[k] || 0) + 1;
        total++;
      }
      var sorted = [];
      for (var key in freq) {
        if (Object.prototype.hasOwnProperty.call(freq, key)) {
          sorted.push({ label: key, count: freq[key], pct: total ? (freq[key] / total) * 100 : 0 });
        }
      }
      sorted.sort(function (x, y) { return y.count - x.count; });
      return { top: sorted[0] || null, bottom: sorted[sorted.length - 1] || null, total: total, unique: sorted.length };
    }

    function numericAggregate(colIdx) {
      var nums = colNumbers(ds, colIdx);
      if (!nums.length) return null;
      var sum = 0, min = nums[0], max = nums[0];
      for (var i = 0; i < nums.length; i++) {
        sum += nums[i];
        if (nums[i] < min) min = nums[i];
        if (nums[i] > max) max = nums[i];
      }
      return { sum: sum, avg: sum / nums.length, min: min, max: max, count: nums.length };
    }

    function catNumericGroupAgg(catIdx, numIdx) {
      var groups = {};
      var groupCount = {};
      for (var r = 0; r < ds.rows.length; r++) {
        var cat = ds.rows[r][catIdx];
        var num = ds.rows[r][numIdx];
        if (window.DataLensXEDA.isMissingValue(cat)) continue;
        var catKey = String(cat).trim();
        var n = window.DataLensXEDA.parseNumberLike(num);
        if (isNaN(n)) continue;
        groups[catKey] = (groups[catKey] || 0) + n;
        groupCount[catKey] = (groupCount[catKey] || 0) + 1;
      }
      var result = [];
      for (var k in groups) {
        if (Object.prototype.hasOwnProperty.call(groups, k)) {
          result.push({ label: k, total: groups[k], count: groupCount[k], avg: groups[k] / groupCount[k] });
        }
      }
      result.sort(function (x, y) { return y.total - x.total; });
      return result;
    }

    function dateNumericTrend(dateIdx, numIdx) {
      var points = [];
      for (var r = 0; r < ds.rows.length; r++) {
        var d = ds.rows[r][dateIdx];
        var n = ds.rows[r][numIdx];
        if (window.DataLensXEDA.isMissingValue(d) || window.DataLensXEDA.isMissingValue(n)) continue;
        var nVal = window.DataLensXEDA.parseNumberLike(n);
        if (isNaN(nVal)) continue;
        points.push({ date: String(d).trim(), value: nVal });
      }
      if (points.length < 3) return null;
      points.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
      return points;
    }

    /* === SALES / REVENUE === */
    if (biz.sales && biz.sales.profile && biz.sales.profile.type === 'numeric') {
      var sAgg = numericAggregate(biz.sales.idx);
      if (sAgg) {
        items.push({
          label: 'Total ' + biz.sales.name,
          value: fmtCurrency(sAgg.sum),
          detail: 'Across ' + fmtInt(sAgg.count) + ' records. Average: ' + fmtCurrency(sAgg.avg) + '.',
          chart: null
        });
        items.push({
          label: 'Range of ' + biz.sales.name,
          value: fmtCurrency(sAgg.min) + ' \u2013 ' + fmtCurrency(sAgg.max),
          detail: 'Minimum: ' + fmtCurrency(sAgg.min) + '. Maximum: ' + fmtCurrency(sAgg.max) + '.',
          chart: null
        });

        /* best category by sales */
        if (biz.category && biz.category.profile) {
          var catSales = catNumericGroupAgg(biz.category.idx, biz.sales.idx);
          if (catSales.length >= 2) {
            var totalSales = 0;
            for (var ci = 0; ci < catSales.length; ci++) totalSales += catSales[ci].total;
            items.push({
              label: 'Top ' + biz.category.name + ' by ' + biz.sales.name,
              value: catSales[0].label,
              detail: catSales[0].label + ' generated ' + fmtCurrency(catSales[0].total) +
                ' (' + (totalSales ? ((catSales[0].total / totalSales) * 100).toFixed(1) : '0') +
                '% of total). Lowest: ' + catSales[catSales.length - 1].label + ' at ' +
                fmtCurrency(catSales[catSales.length - 1].total) + '.',
              chart: { type: 'bars', title: biz.sales.name + ' by ' + biz.category.name,
                items: catSales.slice(0, 8).map(function (g) { return { label: g.label, value: Math.round(g.total * 100) / 100 }; }),
                unit: '' }
            });
          }
        }

        /* best product by sales */
        if (biz.product && biz.product.profile && biz.product.profile.idx !== (biz.category ? biz.category.idx : -1)) {
          var prodSales = catNumericGroupAgg(biz.product.idx, biz.sales.idx);
          if (prodSales.length >= 2) {
            items.push({
              label: 'Top ' + biz.product.name + ' by ' + biz.sales.name,
              value: prodSales[0].label,
              detail: prodSales[0].label + ' leads with ' + fmtCurrency(prodSales[0].total) +
                ' in total ' + biz.sales.name.toLowerCase() + ' across ' +
                fmtInt(prodSales[0].count) + ' records.',
              chart: { type: 'bars', title: biz.sales.name + ' by ' + biz.product.name,
                items: prodSales.slice(0, 8).map(function (g) { return { label: g.label, value: Math.round(g.total * 100) / 100 }; }),
                unit: '' }
            });
          }
        }

        /* best region by sales */
        if (biz.region && biz.region.profile) {
          var regSales = catNumericGroupAgg(biz.region.idx, biz.sales.idx);
          if (regSales.length >= 2) {
            items.push({
              label: 'Top ' + biz.region.name + ' by ' + biz.sales.name,
              value: regSales[0].label,
              detail: regSales[0].label + ' recorded the highest ' + biz.sales.name.toLowerCase() +
                ' at ' + fmtCurrency(regSales[0].total) + ', followed by ' + regSales[1].label +
                ' at ' + fmtCurrency(regSales[1].total) + '.',
              chart: { type: 'bars', title: biz.sales.name + ' by ' + biz.region.name,
                items: regSales.slice(0, 8).map(function (g) { return { label: g.label, value: Math.round(g.total * 100) / 100 }; }),
                unit: '' }
            });
          }
        }

        /* sales over time */
        if (biz.date && biz.date.profile && biz.date.profile.type === 'date') {
          var trend = dateNumericTrend(biz.date.idx, biz.sales.idx);
          if (trend && trend.length >= 3) {
            var trendPoints = [];
            var bucketSize = Math.max(1, Math.floor(trend.length / 12));
            for (var ti = 0; ti < trend.length; ti += bucketSize) {
              var bucketSum = 0, bucketN = 0;
              for (var tj = ti; tj < Math.min(ti + bucketSize, trend.length); tj++) {
                bucketSum += trend[tj].value;
                bucketN++;
              }
              trendPoints.push({ label: trend[ti].date, value: Math.round((bucketSum / bucketN) * 100) / 100 });
            }
            var firstAvg = trendPoints[0].value;
            var lastAvg = trendPoints[trendPoints.length - 1].value;
            var trendPct = firstAvg ? (((lastAvg - firstAvg) / Math.abs(firstAvg)) * 100) : 0;
            items.push({
              label: biz.sales.name + ' Trend over Time',
              value: (trendPct >= 0 ? '+' : '') + trendPct.toFixed(1) + '%',
              detail: 'Average ' + biz.sales.name.toLowerCase() + ' ' +
                (trendPct >= 0 ? 'grew' : 'declined') + ' by ' + Math.abs(trendPct).toFixed(1) +
                '% from ' + trendPoints[0].label + ' to ' + trendPoints[trendPoints.length - 1].label + '.',
              chart: { type: 'line', title: 'Average ' + biz.sales.name + ' Over Time',
                points: trendPoints, unit: '' }
            });
          }
        }
      }
    }

    /* === PROFIT === */
    if (biz.profit && biz.profit.profile && biz.profit.profile.type === 'numeric') {
      var pAgg = numericAggregate(biz.profit.idx);
      if (pAgg) {
        items.push({
          label: 'Total ' + biz.profit.name,
          value: fmtCurrency(pAgg.sum),
          detail: 'Average: ' + fmtCurrency(pAgg.avg) + '. Range: ' + fmtCurrency(pAgg.min) + ' \u2013 ' + fmtCurrency(pAgg.max) + '.',
          chart: null
        });

        /* profit margin if both sales and profit exist */
        if (biz.sales && biz.sales.profile && biz.sales.profile.type === 'numeric') {
          var sTotal = numericAggregate(biz.sales.idx);
          if (sTotal && sTotal.sum > 0) {
            var margin = (pAgg.sum / sTotal.sum) * 100;
            items.push({
              label: 'Profit Margin',
              value: margin.toFixed(1) + '%',
              detail: 'Overall profit margin based on total ' + biz.profit.name.toLowerCase() +
                ' divided by total ' + biz.sales.name.toLowerCase() + '.',
              chart: null
            });
          }
        }

        /* best category by profit */
        if (biz.category && biz.category.profile) {
          var catProfit = catNumericGroupAgg(biz.category.idx, biz.profit.idx);
          if (catProfit.length >= 2) {
            items.push({
              label: 'Top ' + biz.category.name + ' by ' + biz.profit.name,
              value: catProfit[0].label,
              detail: catProfit[0].label + ' generated ' + fmtCurrency(catProfit[0].total) + ' in ' +
                biz.profit.name.toLowerCase() + '. Lowest: ' + catProfit[catProfit.length - 1].label +
                ' at ' + fmtCurrency(catProfit[catProfit.length - 1].total) + '.',
              chart: { type: 'bars', title: biz.profit.name + ' by ' + biz.category.name,
                items: catProfit.slice(0, 8).map(function (g) { return { label: g.label, value: Math.round(g.total * 100) / 100 }; }),
                unit: '' }
            });
          }
        }
      }
    }

    /* === QUANTITY === */
    if (biz.quantity && biz.quantity.profile && biz.quantity.profile.type === 'numeric') {
      var qAgg = numericAggregate(biz.quantity.idx);
      if (qAgg) {
        items.push({
          label: 'Total ' + biz.quantity.name,
          value: fmtInt(Math.round(qAgg.sum)),
          detail: 'Average: ' + fmtInt(Math.round(qAgg.avg)) + '. Range: ' + fmtInt(Math.round(qAgg.min)) + ' \u2013 ' + fmtInt(Math.round(qAgg.max)) + '.',
          chart: null
        });
      }
    }

    /* === CATEGORY breakdown === */
    if (biz.category && biz.category.profile && (!biz.sales || !items.some(function (it) { return it.label.indexOf(biz.category.name) >= 0 && it.label.indexOf('by') < 0; }))) {
      var catInfo = catTopBottom(biz.category.idx);
      if (catInfo.top && catInfo.unique >= 2) {
        items.push({
          label: biz.category.name + ' Distribution',
          value: catInfo.unique + ' unique values',
          detail: 'Most frequent: ' + catInfo.top.label + ' (' + catInfo.top.pct.toFixed(1) + '%). Least frequent: ' +
            catInfo.bottom.label + ' (' + catInfo.bottom.pct.toFixed(1) + '%).',
          chart: { type: 'bars', title: biz.category.name + ' Frequency',
            items: (function () {
              var freq = {};
              var total = 0;
              for (var r = 0; r < ds.rows.length; r++) {
                var v = ds.rows[r][biz.category.idx];
                if (window.DataLensXEDA.isMissingValue(v)) continue;
                var k = String(v).trim();
                freq[k] = (freq[k] || 0) + 1;
                total++;
              }
              var sorted = [];
              for (var key in freq) {
                if (Object.prototype.hasOwnProperty.call(freq, key)) sorted.push({ label: key, value: freq[key] });
              }
              sorted.sort(function (x, y) { return y.value - x.value; });
              return sorted.slice(0, 8);
            })(), unit: '' }
        });
      }
    }

    /* === REGION breakdown === */
    if (biz.region && biz.region.profile && (!biz.sales || !items.some(function (it) { return it.label.indexOf(biz.region.name) >= 0 && it.label.indexOf('by') < 0; }))) {
      var regInfo = catTopBottom(biz.region.idx);
      if (regInfo.top && regInfo.unique >= 2) {
        items.push({
          label: biz.region.name + ' Distribution',
          value: regInfo.unique + ' regions',
          detail: 'Most records from ' + regInfo.top.label + ' (' + regInfo.top.pct.toFixed(1) + '%). ' +
            'Fewest from ' + regInfo.bottom.label + ' (' + regInfo.bottom.pct.toFixed(1) + '%).',
          chart: { type: 'bars', title: biz.region.name + ' Distribution',
            items: (function () {
              var freq = {};
              for (var r = 0; r < ds.rows.length; r++) {
                var v = ds.rows[r][biz.region.idx];
                if (window.DataLensXEDA.isMissingValue(v)) continue;
                var k = String(v).trim();
                freq[k] = (freq[k] || 0) + 1;
              }
              var sorted = [];
              for (var key in freq) {
                if (Object.prototype.hasOwnProperty.call(freq, key)) sorted.push({ label: key, value: freq[key] });
              }
              sorted.sort(function (x, y) { return y.value - x.value; });
              return sorted.slice(0, 8);
            })(), unit: '' }
        });
      }
    }

    /* === GENERIC INSIGHTS (if no business metrics detected) === */
    if (items.length === 0) {
      var tops = a.executive.topNumeric;
      for (var t = 0; t < Math.min(tops.length, 3); t++) {
        var col = tops[t];
        var s = col.stats;
        items.push({
          label: col.name,
          value: 'Avg: ' + fmtNum(s.mean),
          detail: 'Range: ' + fmtNum(s.min) + ' \u2013 ' + fmtNum(s.max) +
            '. Median: ' + fmtNum(s.median) + '. Std Dev: ' + fmtNum(s.stdDev) + '.',
          chart: null
        });
      }

      var cats = a.executive.topCategorical;
      for (var ci2 = 0; ci2 < Math.min(cats.length, 2); ci2++) {
        var catCol = cats[ci2];
        if (catCol.topCategory) {
          items.push({
            label: catCol.name + ' (most frequent)',
            value: catCol.topCategory.label,
            detail: catCol.topCategory.label + ' appears in ' + catCol.topCategory.pct.toFixed(1) +
              '% of records (' + fmtInt(catCol.topCategory.count) + ' times). ' +
              catCol.unique + ' unique values.',
            chart: null
          });
        }
      }

      if (!items.length) {
        items.push({
          label: 'Dataset Summary',
          value: fmtInt(a.meta.rows) + ' records',
          detail: fmtInt(a.meta.cols) + ' variables (' + a.profile.counts.numeric + ' numeric, ' +
            a.profile.counts.categorical + ' categorical, ' + a.profile.counts.date + ' date).',
          chart: null
        });
      }
    }

    return items;
  }

  function renderBusinessInsights() {
    var host = $('business-insights-body');
    var sec = $('sec-business');
    if (!host || !sec) return;
    var items;
    try { items = buildBusinessInsights(); } catch (e) { items = []; }
    if (!items.length) { sec.hidden = true; return; }

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      html += '<div class="bi-card">' +
        '<p class="bi-label">' + escapeHtml(it.label) + '</p>' +
        '<p class="bi-value">' + escapeHtml(it.value) + '</p>' +
        '<p class="bi-detail">' + escapeHtml(it.detail) + '</p>' +
        '</div>';
    }
    host.innerHTML = html;
    sec.hidden = false;
  }

  function buildReportBlocks() {
    var a = state.analysis;
    var st = state.record.stats || {};
    var b = st.before || {};
    var aft = st.after || {};
    var blocks = [];

    /* 1. Dataset Overview */
    blocks.push({ type: 'h', text: 'Dataset Overview' });
    blocks.push({
      type: 'kv',
      pairs: [
        ['Records', fmtInt(a.meta.rows)],
        ['Variables', fmtInt(a.meta.cols)],
        ['Numeric Variables', String(a.profile.counts.numeric)],
        ['Categorical / Text', String(a.profile.counts.categorical + a.profile.counts.boolean)],
        ['Date Fields', String(a.profile.counts.date)],
        ['Analysis Completed', new Date().toLocaleString()]
      ]
    });

    /* 2. Data Quality */
    var rowsRemoved = Math.max((b.rows || 0) - (aft.rows || 0), 0);
    var dupsRemoved = Math.max((b.duplicates || 0) - (aft.duplicates || 0), 0);
    var missingHandled = Math.max((b.missing || 0) - (aft.missing || 0), 0);
    var colsRemoved = Math.max((b.cols || 0) - (aft.cols || 0), 0);
    var totalOutliers = 0;
    for (var i = 0; i < a.profile.columns.length; i++) {
      var c0 = a.profile.columns[i];
      if (c0.outliers && c0.outliers.count) totalOutliers += c0.outliers.count;
    }

    blocks.push({ type: 'h', text: 'Data Quality' });
    blocks.push({
      type: 'kv',
      pairs: [
        ['Quality Before Cleaning', (b.quality !== undefined ? b.quality : '-') + '%'],
        ['Quality After Cleaning', (aft.quality !== undefined ? aft.quality : '-') + '%'],
        ['Rows Removed', fmtInt(rowsRemoved)],
        ['Duplicates Removed', fmtInt(dupsRemoved)],
        ['Missing Values Handled', fmtInt(missingHandled)],
        ['Empty Columns Removed', fmtInt(colsRemoved)]
      ]
    });
    blocks.push({
      type: 'bullets',
      marker: '*',
      items: [fmtInt(totalOutliers) + ' potential outliers were detected by the IQR rule and retained for review (never deleted).']
    });

    /* 3. Executive Summary */
    blocks.push({ type: 'h', text: 'Executive Summary' });
    var sentences = buildConclusionSentences();
    blocks.push({ type: 'p', text: sentences.slice(0, 3).join(' ') });

    /* 3b. Business Insights */
    var biItems;
    try { biItems = buildBusinessInsights(); } catch (e) { biItems = []; }
    if (biItems.length) {
      blocks.push({ type: 'h', text: 'Business Insights' });
      for (var bi = 0; bi < biItems.length; bi++) {
        var biIt = biItems[bi];
        blocks.push({ type: 'kv', pairs: [[biIt.label, biIt.value]], cols: 1 });
        blocks.push({ type: 'p', text: biIt.detail });
        if (biIt.chart && biIt.chart.items && biIt.chart.items.length) {
          blocks.push(biIt.chart);
        }
      }
    }

    /* 4. Key Statistics */
    blocks.push({ type: 'h', text: 'Key Statistics' });
    var tops = a.executive.topNumeric;
    if (tops.length) {
      var rows = [];
      for (i = 0; i < tops.length; i++) {
        var s = tops[i].stats;
        rows.push([tops[i].name, fmtNum(s.mean), fmtNum(s.median),
          fmtNum(s.stdDev), fmtNum(s.min) + ' - ' + fmtNum(s.max)]);
      }
      blocks.push({
        type: 'table',
        headers: ['Variable', 'Mean', 'Median', 'Std Dev', 'Range'],
        rows: rows,
        widths: [REPORT_CONTENT_W * 0.32, REPORT_CONTENT_W * 0.17, REPORT_CONTENT_W * 0.17,
                 REPORT_CONTENT_W * 0.16, REPORT_CONTENT_W * 0.18]
      });
    } else {
      blocks.push({ type: 'bullets', items: ['No suitable numeric variables were available.'] });
    }

    /* 5. Key Relationships */
    blocks.push({ type: 'h', text: 'Key Relationships' });
    var rels = [];
    for (i = 0; i < a.relationships.length && rels.length < 4; i++) {
      if (a.relationships[i].usable) rels.push(a.relationships[i]);
    }
    if (rels.length) {
      var corrRowsData = [];
      for (i = 0; i < rels.length; i++) {
        var r = rels[i];
        corrRowsData.push([
          r.varA + ' <-> ' + r.varB,
          'r = ' + r.r.toFixed(2) + ' (n = ' + fmtInt(r.n) + ')',
          capitalize(r.strength) + ' ' + capitalize(r.direction)
        ]);
      }
      blocks.push({ type: 'corr', rows: corrRowsData });
      blocks.push({ type: 'p', text: 'Correlation describes association between variables; it does not imply causation.' });
    } else {
      blocks.push({ type: 'bullets', items: ['No relationships reached moderate strength (|r| >= 0.4).'] });
    }

    /* 6. Important Trends */
    blocks.push({ type: 'h', text: 'Important Trends' });
    var tr = null;
    for (i = 0; i < a.trends.length; i++) {
      if (a.trends[i].meaningful) { tr = a.trends[i]; break; }
    }
    if (tr) {
      blocks.push({
        type: 'line',
        title: tr.numCol + ' by ' + tr.dateCol + ' (' + tr.granularity + ')',
        points: tr.points,
        unit: ''
      });
      blocks.push({ type: 'p', text: tr.interpretation });
    } else {
      blocks.push({ type: 'bullets', items: ['No date-based trends with enough time points were found.'] });
    }

    /* 7. Key Insights */
    blocks.push({ type: 'h', text: 'Key Insights' });
    var insightLines = [];
    try {
      var cards = window.DataLensXVIZ.buildInsightCards(a);
      for (i = 0; i < cards.length; i++) {
        insightLines.push(cards[i].kicker.toLowerCase().replace(/_/g, ' ') + ': ' +
          cards[i].title + ' (' + cards[i].value + '). ' + cards[i].note);
      }
    } catch (e) { /* insights stay optional in the report */ }
    blocks.push({
      type: 'bullets',
      items: insightLines.length ? insightLines : ['No notable patterns beyond basic structure.']
    });

    /* 8. Important Visualizations (vector charts from real values) */
    blocks.push({ type: 'h', text: 'Important Visualizations' });
    var chartCount = 0;
    if (a.groupComparisons.length && a.groupComparisons[0].meaningful && chartCount < 2) {
      var gc = a.groupComparisons[0];
      blocks.push({
        type: 'bars',
        title: 'Average ' + gc.varNum + ' by ' + gc.varCat,
        items: gc.groups.map(function (g) { return { label: g.label, value: g.mean }; }),
        unit: ''
      });
      chartCount++;
    }
    for (i = 0; i < tops.length && chartCount < 3; i++) {
      var nums = colNumbers(state.ds, tops[i].idx);
      if (nums.length < 10) continue;
      var bins;
      try { bins = window.DataLensXVIZ.binValues(nums); } catch (e) { bins = []; }
      if (!bins.length) continue;
      blocks.push({
        type: 'bars',
        title: 'Distribution of ' + tops[i].name,
        items: bins.map(function (bin) {
          return { label: String(Math.round(bin.from * 100) / 100), value: bin.count };
        }),
        unit: ''
      });
      chartCount++;
    }
    if (!chartCount) {
      blocks.push({ type: 'bullets', items: ['Charts omitted: not enough structured data to plot meaningfully.'] });
    }

    /* 9. Final Conclusion */
    blocks.push({ type: 'h', text: 'Final Conclusion' });
    for (i = 0; i < sentences.length; i++) {
      blocks.push({ type: 'p', text: sentences[i] });
    }

    /* 10. Method Summary */
    blocks.push({ type: 'h', text: 'DataLensX Method Summary' });
    blocks.push({
      type: 'bullets',
      marker: '-',
      items: [
        'Uploaded data was profiled automatically (types, missing values, duplicates).',
        'Cleaning ran without user decisions: normalization, empty-row/column removal, strict type conversion, deduplication, median/mode imputation.',
        'A verification pass confirmed quality improved before analysis began.',
        'The analysis engine computed descriptive statistics, Pearson correlations, group comparisons, time trends and IQR outlier findings.',
        'Visualizations and their priorities were selected automatically from those results.',
        'Every figure in this report was computed locally from your dataset; nothing left your device.'
      ]
    });

    return blocks;
  }

  function generateReport() {
    var fileName = (state.record && state.record.fileName) || 'Cleaned Dataset';
    var ext = (fileName.match(/\.([^.]+)$/) || [])[1] || '';
    var model = {
      reportTitle: 'INTELLIGENT DATA ANALYSIS REPORT',
      fileName: fileName + ' \u00B7 ' + fmtInt(state.analysis.meta.rows) +
        ' records \u00B7 ' + fmtInt(state.analysis.meta.cols) + ' variables',
      fileType: ext ? ext.toUpperCase() + ' file' : 'CSV file',
      generatedLabel: 'Generated: ' + new Date().toLocaleString(),
      blocks: buildReportBlocks()
    };
    return window.DataLensXAnalysisPdf.generate(model);
  }

  function prepareReport() {
    var btn = $('btn-download-pdf');
    var statusEl = $('pdf-status');

    function markReady(blob) {
      state.pdfBlob = blob;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '\u2713 Analysis Report Ready \u2014 Download';
      }
    }

    setTimeout(function () {
      try {
        markReady(generateReport());
      } catch (err) {
        state.pdfFailed = true;
        console.warn('[DataLensX] report generation failed:', err);
        if (btn) {
          btn.disabled = false;
          btn.textContent = '\u21BB Retry Report Download';
        }
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.classList.add('pdf-error');
          statusEl.textContent =
            'The report could not be generated in this browser. The dashboard remains fully usable.';
        }
      }
    }, 350);
  }

  function wireDownload() {
    var btn = $('btn-download-pdf');
    if (!btn) return;
    btn.addEventListener('click', function () {
      try {
        var blob = state.pdfBlob;
        if (!blob) blob = generateReport();
        var url = URL.createObjectURL(blob);
        var link = document.createElement('a');
        link.href = url;
        link.download = 'datalensx_analysis_report.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        var statusEl = $('pdf-status');
        if (statusEl && !statusEl.classList.contains('pdf-error')) {
          statusEl.hidden = false;
          statusEl.textContent = '\u2713 Analysis Report downloaded.';
        }
      } catch (err) {
        console.warn('[DataLensX] report download failed:', err);
        var se = $('pdf-status');
        if (se) {
          se.hidden = false;
          se.classList.add('pdf-error');
          se.textContent = 'Download failed. Please retry \u2014 the dashboard itself is unaffected.';
        }
      }
    });
  }

  wireDownload();
  boot();

})();
