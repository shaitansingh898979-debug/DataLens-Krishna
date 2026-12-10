/* ============================================================
   DataLensX — analyzer.js  (PHASE 2 ANALYSIS ENGINE)
   ------------------------------------------------------------
   Pure frontend CSV analysis. No network calls, no backend.

   Exposed API:
     DataLensXAnalyzer.analyzeDataset(csvText, meta) -> payload | throws Error
       payload.data = { headers, rows } — full parsed dataset,
       consumed by the cleaning phase via the data store.

   Modular functions (backend-ready per architecture plan):
     chooseDelimiter(), parseCsv(), detectColumnTypes(),
     calculateStatistics(), calculateDataQuality(),
     generateInsights(), buildChartAggregates()
   ============================================================ */

(function () {
  'use strict';

  var MISSING_TOKENS = { '': 1, 'na': 1, 'n/a': 1, 'null': 1, 'nan': 1, 'none': 1, '-': 1 };
  var BOOLEAN_TOKENS = { 'true': 1, 'false': 1, 'yes': 1, 'no': 1 };

  var DATE_PATTERNS = [
    /^\d{4}-\d{1,2}-\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?Z?$/,
    /^\d{4}\/\d{1,2}\/\d{1,2}$/,
    /^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}$/,
    /^\d{1,2}[ \-]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ \-]\d{2,4}$/i,
    /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ \-]\d{1,2},?[ \-]+\d{2,4}$/i
  ];

  /* ---------------- helpers ---------------- */

  function isBlank(value) {
    return value === null || value === undefined || String(value).trim() === '';
  }

  function isMissingToken(raw) {
    if (raw === null || raw === undefined) return true;
    var s = String(raw).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(MISSING_TOKENS, s);
  }

  function isBooleanToken(raw) {
    return Object.prototype.hasOwnProperty.call(BOOLEAN_TOKENS, String(raw).trim().toLowerCase());
  }

  /* Accepts plain numbers plus light cleanup: $ prefix, % suffix,
     thousands separators ("1,234,567"). Returns Number or NaN. */
  function parseNumeric(raw) {
    var s = String(raw).trim();
    if (!s) return NaN;
    if (s.charAt(0) === '$') s = s.slice(1);
    if (s.slice(-1) === '%') s = s.slice(0, -1);
    s = s.trim();
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function isDateToken(raw) {
    var s = String(raw).trim();
    if (!s || s.length > 32) return false;
    for (var i = 0; i < DATE_PATTERNS.length; i++) {
      if (DATE_PATTERNS[i].test(s)) return true;
    }
    return false;
  }

  function looksBinary(text) {
    var sample = text.slice(0, 2000);
    var suspicious = 0;
    for (var i = 0; i < sample.length; i++) {
      var code = sample.charCodeAt(i);
      if (code === 0 || (code < 9 && code !== 0) || (code > 13 && code < 32)) suspicious++;
    }
    return suspicious / Math.max(sample.length, 1) > 0.05;
  }

  /* ---------------- delimiter sniffing ---------------- */

  function chooseDelimiter(text) {
    var firstLineEnd = text.indexOf('\n');
    var line = firstLineEnd === -1 ? text : text.slice(0, firstLineEnd);
    line = line.replace(/"[^"]*"/g, ''); /* ignore quoted segments */
    var candidates = [',', ';', '\t', '|'];
    var best = ',', bestCount = 0;
    candidates.forEach(function (candidate) {
      var count = line.split(candidate).length - 1;
      if (count > bestCount) { best = candidate; bestCount = count; }
    });
    return best;
  }

  /* ---------------- CSV parser (RFC-4180-ish) ---------------- */

  function parseCsv(text, delimiter) {
    text = text.replace(/^\uFEFF/, ''); /* strip BOM */
    var rows = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    var i, ch;

    for (i = 0; i < text.length; i++) {
      ch = text.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field); field = '';
      } else if (ch === '\n') {
        row.push(field); field = '';
        rows.push(row); row = [];
      } else if (ch !== '\r') {
        field += ch;
      }
    }
    if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }

    while (rows.length > 0 && rows[rows.length - 1].every(isBlank)) rows.pop();
    return rows;
  }

  function sanitizeHeaders(rawHeaders, width) {
    var seen = {};
    var headers = [];
    for (var c = 0; c < width; c++) {
      var name = String(rawHeaders[c] === undefined ? '' : rawHeaders[c]).trim();
      if (name === '') name = 'column_' + (c + 1);
      if (seen[name]) {
        var suffix = 2;
        while (seen[name + '_' + suffix]) suffix++;
        name = name + '_' + suffix;
      }
      seen[name] = 1;
      headers.push(name);
    }
    return headers;
  }

  /* ---------------- column typing ---------------- */
  /* detectColumnTypes(columns) -> array of 'numeric'|'text'|'date'|'boolean'|'unknown' */

  function detectColumnTypes(columns) {
    return columns.map(function (colValues) {
      var sawValue = false;
      var allBoolean = true;
      var allNumeric = true;
      var allDate = true;

      for (var r = 0; r < colValues.length; r++) {
        var raw = colValues[r];
        if (isBlank(raw) || isMissingToken(raw)) continue;
        sawValue = true;
        if (!isBooleanToken(raw)) allBoolean = false;
        if (isNaN(parseNumeric(raw))) allNumeric = false;
        if (!isDateToken(raw)) allDate = false;
        if (!allBoolean && !allNumeric && !allDate) break;
      }

      if (!sawValue) return 'unknown';
      if (allBoolean) return 'boolean';
      if (allNumeric) return 'numeric';
      if (allDate) return 'date';
      return 'text';
    });
  }

  /* ---------------- statistics ---------------- */
  /* calculateStatistics(values) -> summary object (values: numbers, no gaps) */

  function calculateStatistics(values) {
    var n = values.length;
    if (n === 0) return null;

    var sum = 0;
    for (var i = 0; i < n; i++) sum += values[i];
    var mean = sum / n;

    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var median = (n % 2 === 1)
      ? sorted[(n - 1) / 2]
      : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;

    var variance = 0;
    for (i = 0; i < n; i++) variance += (values[i] - mean) * (values[i] - mean);
    variance = n > 1 ? variance / (n - 1) : 0;

    return {
      count: n,
      mean: mean,
      median: median,
      min: sorted[0],
      max: sorted[n - 1],
      stdDev: Math.sqrt(variance)
    };
  }

  /* ---------------- data quality ---------------- */

  function calculateDataQuality(qualityParts) {
    var missRate = qualityParts.totalCells > 0 ? qualityParts.missingCells / qualityParts.totalCells : 0;
    var dupRate = qualityParts.totalRows > 0 ? qualityParts.duplicateRows / qualityParts.totalRows : 0;
    var emptyRate = qualityParts.totalCols > 0 ? qualityParts.emptyColumns.length / qualityParts.totalCols : 0;
    var constRate = qualityParts.totalCols > 0 ? qualityParts.constantColumns.length / qualityParts.totalCols : 0;
    var raggedRate = qualityParts.totalRows > 0 ? Math.min(qualityParts.raggedRows / qualityParts.totalRows, 1) : 0;

    var score = 100
      - missRate * 40
      - dupRate * 30
      - emptyRate * 15
      - constRate * 10
      - raggedRate * 5;

    return Math.max(0, Math.min(100, Math.round(score)));
  }

  /* ---------------- insights ---------------- */

  function generateInsights(ctx) {
    var insights = [];
    var q = ctx.quality;

    insights.push({
      severity: 'info',
      text: 'The dataset contains ' + ctx.rows.toLocaleString('en-US') +
            ' records across ' + ctx.cols + ' columns.'
    });

    if (q.totalCells > 0 && q.missingCells === 0) {
      insights.push({ severity: 'ok', text: 'No missing values were detected in any column.' });
    } else {
      ctx.worstMissing.forEach(function (col) {
        insights.push({
          severity: 'warn',
          text: 'The "' + col.name + '" column contains ' + col.missing.toLocaleString('en-US') +
                ' missing value' + (col.missing === 1 ? '' : 's') + ' (' + col.pct + '% of its cells).'
        });
      });
    }

    if (ctx.duplicateRows === 0) {
      insights.push({ severity: 'ok', text: 'No duplicate records were detected.' });
    } else {
      insights.push({
        severity: 'warn',
        text: ctx.duplicateRows.toLocaleString('en-US') + ' duplicate row' +
              (ctx.duplicateRows === 1 ? ' was' : 's were') + ' detected (' +
              q.duplicatePct.toFixed(1) + '% of the dataset).'
      });
    }

    ctx.categoryHighlights.forEach(function (item) {
      insights.push({
        severity: 'info',
        text: 'The "' + item.name + '" column contains ' + item.unique +
              ' unique categorie' + (item.unique === 1 ? 'y' : 's') + '.'
      });
    });

    ctx.identifierColumns.forEach(function (name) {
      insights.push({ severity: 'info', text: '"' + name + '" has a unique value on every row and looks like an identifier.' });
    });

    if (q.emptyColumns.length > 0) {
      insights.push({
        severity: 'warn',
        text: q.emptyColumns.length + ' column' + (q.emptyColumns.length === 1 ? '' : 's') +
              ' contain no data at all: ' + q.emptyColumns.join(', ') + '.'
      });
    }

    if (q.constantColumns.length > 0) {
      insights.push({
        severity: 'warn',
        text: q.constantColumns.length + ' column' + (q.constantColumns.length === 1 ? '' : 's') +
              ' hold a single constant value: ' + q.constantColumns.join(', ') + '.'
      });
    }

    if (ctx.dateRange) {
      insights.push({
        severity: 'info',
        text: 'Dates in "' + ctx.dateRange.name + '" span from ' + ctx.dateRange.from + ' to ' + ctx.dateRange.to + '.'
      });
    }

    return insights.slice(0, 9);
  }

  /* ---------------- chart aggregates ---------------- */

  function buildHistogram(values, min, max) {
    var n = values.length;
    var binsWanted = Math.max(8, Math.min(20, Math.ceil(1 + Math.log2(Math.max(n, 2)))));
    var span = max - min;
    var binCount = span > 0 ? binsWanted : 1;
    var width = span > 0 ? span / binCount : 1;
    var counts = new Array(binCount);
    for (var b = 0; b < binCount; b++) counts[b] = 0;

    for (var i = 0; i < n; i++) {
      var idx = span > 0 ? Math.floor((values[i] - min) / width) : 0;
      if (idx >= binCount) idx = binCount - 1;
      if (idx < 0) idx = 0;
      counts[idx]++;
    }

    var bins = [];
    for (b = 0; b < binCount; b++) {
      bins.push({
        from: min + b * width,
        to: min + (b + 1) * width,
        count: counts[b]
      });
    }
    return bins;
  }

  function topCategories(colValues, uniqueMap) {
    var entries = [];
    uniqueMap.forEach(function (count, label) {
      entries.push({ label: label, count: count });
    });
    entries.sort(function (a, b) { return b.count - a.count; });
    return entries.slice(0, 7);
  }

  function buildChartAggregates(cols, types, colMeta, rowCount) {
    var numericCharts = [];
    var categoricalCharts = [];

    for (var c = 0; c < cols.length && numericCharts.length < 3; c++) {
      if (types[c] !== 'numeric') continue;
      var values = [];
      for (var r = 0; r < rowCount; r++) {
        if (!isMissingToken(cols[c][r])) {
          var num = parseNumeric(cols[c][r]);
          if (!isNaN(num)) values.push(num);
        }
      }
      var stats = calculateStatistics(values);
      if (!stats || stats.count < 5 || stats.min === stats.max) continue;
      numericCharts.push({
        name: colMeta[c].name,
        n: stats.count,
        min: stats.min,
        max: stats.max,
        bins: buildHistogram(values, stats.min, stats.max)
      });
    }

    for (c = 0; c < cols.length && categoricalCharts.length < 3; c++) {
      var type = types[c];
      if (type !== 'text' && type !== 'boolean') continue;
      var meta = colMeta[c];
      if (meta.unique < 2 || meta.unique > 30 || meta.nonNull < 5) continue;
      var freq = new Map();
      for (r = 0; r < rowCount; r++) {
        var raw = cols[c][r];
        if (isBlank(raw) || isMissingToken(raw)) continue;
        var label = String(raw).trim();
        freq.set(label, (freq.get(label) || 0) + 1);
      }
      categoricalCharts.push({
        name: meta.name,
        totalUnique: meta.unique,
        items: topCategories(cols[c], freq)
      });
    }

    return { numeric: numericCharts, categorical: categoricalCharts };
  }

  /* ---------------- main entry point ---------------- */
  /* analyzeDataset(csvText, meta) -> payload object; throws Error on invalid input */

  function analyzeDataset(csvText, meta) {
    if (!csvText || !csvText.trim()) throw new Error('The file appears to be empty.');
    if (looksBinary(csvText)) throw new Error('The file does not look like a CSV text file.');

    var delimiter = chooseDelimiter(csvText);
    var parsedRows = parseCsv(csvText, delimiter);
    if (parsedRows.length === 0) throw new Error('No rows were found in this file.');

    var headers = parsedRows.shift();
    var W = headers.length;
    if (W === 0) throw new Error('No columns were found in this file.');
    headers = sanitizeHeaders(headers, W);

    var R = parsedRows.length;
    if (R === 0) throw new Error('This file contains a header row but no data records.');

    /* Normalize row widths */
    var raggedRows = 0;
    var rows = [];
    for (var r = 0; r < R; r++) {
      var src = parsedRows[r];
      if (src.length !== W) raggedRows++;
      var normalized = new Array(W);
      for (var c = 0; c < W; c++) {
        normalized[c] = c < src.length ? String(src[c]) : '';
      }
      rows.push(normalized);
    }

    /* Transpose for per-column passes */
    var cols = [];
    for (c = 0; c < W; c++) cols.push(new Array(R));
    for (r = 0; r < R; r++) {
      for (c = 0; c < W; c++) cols[c][r] = rows[r][c];
    }

    /* Types */
    var types = detectColumnTypes(cols);

    /* Per-column metadata */
    var colMeta = [];
    var totalCells = R * W;
    var missingCells = 0;
    for (c = 0; c < W; c++) {
      var missing = 0;
      var uniq = new Set();
      for (r = 0; r < R; r++) {
        var cell = cols[c][r];
        if (isMissingToken(cell)) { missing++; continue; }
        uniq.add(String(cell).trim());
      }
      missingCells += missing;
      colMeta.push({
        name: headers[c],
        type: types[c],
        nonNull: R - missing,
        missing: missing,
        missingPct: R > 0 ? (missing / R) * 100 : 0,
        unique: uniq.size
      });
    }

    /* Duplicate rows */
    var duplicateRows = 0;
    var rowSeen = new Set();
    for (r = 0; r < R; r++) {
      var key = rows[r].join('\u0001');
      if (rowSeen.has(key)) duplicateRows++;
      else rowSeen.add(key);
    }

    /* Column-level quality flags */
    var emptyColumns = [];
    var constantColumns = [];
    colMeta.forEach(function (metaCol) {
      if (metaCol.nonNull === 0) emptyColumns.push(metaCol.name);
      else if (metaCol.unique <= 1) constantColumns.push(metaCol.name);
    });

    /* Numeric statistics */
    var statsByColumn = {};
    for (c = 0; c < W; c++) {
      if (types[c] !== 'numeric') continue;
      var nums = [];
      for (r = 0; r < R; r++) {
        if (isMissingToken(cols[c][r])) continue;
        var val = parseNumeric(cols[c][r]);
        if (!isNaN(val)) nums.push(val);
      }
      var stat = calculateStatistics(nums);
      if (stat) statsByColumn[headers[c]] = stat;
    }

    /* Date ranges */
    var dateRangeInfo = null;
    for (c = 0; c < W && !dateRangeInfo; c++) {
      if (types[c] !== 'date') continue;
      var minTime = Infinity, maxTime = -Infinity, minRaw = '', maxRaw = '';
      for (r = 0; r < R; r++) {
        var rawDate = cols[c][r];
        if (isMissingToken(rawDate)) continue;
        var time = Date.parse(rawDate);
        if (isNaN(time)) continue;
        if (time < minTime) { minTime = time; minRaw = String(rawDate).trim(); }
        if (time > maxTime) { maxTime = time; maxRaw = String(rawDate).trim(); }
      }
      if (minRaw) dateRangeInfo = { name: headers[c], from: minRaw, to: maxRaw };
    }

    /* Quality roll-up */
    var missingPct = totalCells > 0 ? (missingCells / totalCells) * 100 : 0;
    var duplicatePct = R > 0 ? (duplicateRows / R) * 100 : 0;
    var quality = {
      missingCells: missingCells,
      totalCells: totalCells,
      missingPct: missingPct,
      duplicateRows: duplicateRows,
      duplicatePct: duplicatePct,
      emptyColumns: emptyColumns,
      constantColumns: constantColumns,
      raggedRows: raggedRows,
      totalRows: R,
      totalCols: W
    };
    var qualityScore = calculateDataQuality(quality);

    /* Insight inputs */
    var worstMissing = colMeta
      .filter(function (mCol) { return mCol.missing > 0; })
      .sort(function (a, b) { return b.missing - a.missing; })
      .slice(0, 2)
      .map(function (mCol) {
        return { name: mCol.name, missing: mCol.missing, pct: mCol.missingPct.toFixed(1) };
      });

    var categoryHighlights = [];
    var identifierColumns = [];
    colMeta.forEach(function (mCol) {
      if ((mCol.type === 'text' || mCol.type === 'boolean') &&
          mCol.unique >= 2 && mCol.unique <= 12 && mCol.nonNull > 0) {
        categoryHighlights.push({ name: mCol.name, unique: mCol.unique });
      }
      if (mCol.type === 'text' && mCol.nonNull > 10 && mCol.unique === mCol.nonNull) {
        identifierColumns.push(mCol.name);
      }
    });
    categoryHighlights = categoryHighlights.slice(0, 2);

    var insights = generateInsights({
      rows: R, cols: W, quality: quality,
      duplicateRows: duplicateRows,
      worstMissing: worstMissing,
      categoryHighlights: categoryHighlights,
      identifierColumns: identifierColumns.slice(0, 1),
      dateRange: dateRangeInfo
    });

    /* Chart aggregates */
    var charts = buildChartAggregates(cols, types, colMeta, R);

    /* Profile */
    var profile = {
      records: R,
      features: W,
      numeric: types.filter(function (t) { return t === 'numeric'; }).length,
      categorical: types.filter(function (t) { return t === 'text' || t === 'boolean'; }).length,
      date: types.filter(function (t) { return t === 'date'; }).length,
      unknown: types.filter(function (t) { return t === 'unknown'; }).length,
      missingCells: missingCells,
      duplicateRows: duplicateRows
    };

    /* Preview: first 10 rows only */
    var previewRows = rows.slice(0, 10);

    return {
      version: 2,
      engine: 'frontend-js',
      fileName: meta.fileName,
      fileSize: meta.fileSize,
      analyzedAt: new Date().toISOString(),
      overview: { rows: R, cols: W, colNames: headers },
      columns: colMeta,
      quality: quality,
      qualityScore: qualityScore,
      statsByColumn: statsByColumn,
      insights: insights,
      charts: charts,
      profile: profile,
      preview: { headers: headers, rows: previewRows },
      /* Full parsed dataset — used by the Phase 3 cleaning page */
      data: {
        headers: headers.slice(0),
        rows: rows.map(function (row) { return row.slice(0); })
      }
    };
  }

  window.DataLensXAnalyzer = {
    analyzeDataset: analyzeDataset,
    parseCsv: parseCsv,
    chooseDelimiter: chooseDelimiter,
    detectColumnTypes: detectColumnTypes,
    calculateStatistics: calculateStatistics,
    calculateDataQuality: calculateDataQuality,
    generateInsights: generateInsights,
    buildChartAggregates: buildChartAggregates
  };
})();
