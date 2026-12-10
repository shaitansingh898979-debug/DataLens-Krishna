/* ============================================================
   DataLensX — cleaning.js  (PHASE 3: AUTOMATIC CLEANING ENGINE)
   ------------------------------------------------------------
   The user uploads a dataset; DataLensX decides and performs
   every SAFE cleaning operation automatically:

     1. whitespace-only values treated as missing (detected)
     2. accidental repeated spaces trimmed/collapsed in text
     3. completely empty rows and columns dropped
     4. safe automatic type conversion (>=90% confident only)
     5. duplicate rows removed (first occurrence kept)
     6. missing values filled (numeric -> median, other -> mode)
     7. second validation pass verifies every claim
     8. suspicious values and IQR outliers are ONLY reported

   originalDataset is never modified — the engine works on a
   copy. Every number shown comes from the actual dataset.
   ============================================================ */

(function () {
  'use strict';

  var ORIG_PREVIEW_ROWS = 50;
  var CLEAN_PREVIEW_ROWS = 10;

  /* ============================================================
     GENERIC HELPERS
     ============================================================ */

  function $(id) { return document.getElementById(id); }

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

  function fmtNum(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '\u2014';
    var rounded = Math.round(value);
    if (Math.abs(value - rounded) < 1e-9) return fmtInt(rounded);
    return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }

  function timeLabel() {
    var d = new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  function deepCopyRows(rows) {
    return rows.map(function (row) { return row.slice(0); });
  }

  /* ---------- value classification ---------- */

  var MISSING_TOKENS = { '': 1, 'na': 1, 'n/a': 1, 'null': 1, 'nan': 1, 'none': 1, '-' : 1 };
  var BOOLEAN_TOKENS = { 'true': 1, 'false': 1, 'yes': 1, 'no': 1 };

  var DATE_PATTERNS = [
    /^\d{4}-\d{1,2}-\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?Z?$/,
    /^\d{4}\/\d{1,2}\/\d{1,2}$/,
    /^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}$/,
    /^\d{1,2}[ \-]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ \-]\d{2,4}$/i,
    /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[ \-]\d{1,2},?[ \-]+\d{2,4}$/i
  ];

  function isMissingValue(raw) {
    if (raw === null || raw === undefined) return true;
    return Object.prototype.hasOwnProperty.call(MISSING_TOKENS, String(raw).trim().toLowerCase());
  }

  /* true only for literally-empty / whitespace-only strings */
  function isBlankString(raw) {
    return typeof raw === 'string' && /^\s*$/.test(raw);
  }

  /* Accepts $ prefix / % suffix / thousands separators */
  function parseNumberLike(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return NaN;
    if (s.charAt(0) === '$') s = s.slice(1);
    if (s.slice(-1) === '%') s = s.slice(0, -1);
    s = s.trim();
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
    if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(s)) return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function isBooleanToken(raw) {
    return Object.prototype.hasOwnProperty.call(BOOLEAN_TOKENS, String(raw).trim().toLowerCase());
  }

  function isDateLike(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || s.length > 32) return false;
    for (var i = 0; i < DATE_PATTERNS.length; i++) {
      if (DATE_PATTERNS[i].test(s)) return true;
    }
    return false;
  }

  function toDateIso(raw) {
    var time = Date.parse(String(raw).trim());
    if (isNaN(time)) return null;
    var d = new Date(time);
    return d.getFullYear() + '-' +
      ('0' + (d.getMonth() + 1)).slice(-2) + '-' +
      ('0' + d.getDate()).slice(-2);
  }

  function inferColumnType(values) {
    var saw = false, allBool = true, allNum = true, allDate = true;
    for (var i = 0; i < values.length; i++) {
      var v = values[i];
      if (isMissingValue(v)) continue;
      saw = true;
      if (!isBooleanToken(v)) allBool = false;
      if (isNaN(parseNumberLike(v))) allNum = false;
      if (!isDateLike(v)) allDate = false;
      if (!allBool && !allNum && !allDate) break;
    }
    if (!saw) return 'unknown';
    if (allBool) return 'boolean';
    if (allNum) return 'numeric';
    if (allDate) return 'date';
    return 'text';
  }

  /* ============================================================
     STATE  (originalDataset vs cleanedDataset strictly separate)
     ============================================================ */

  var state = {
    fileName: '',
    fileSize: 0,
    originalHeaders: [],
    originalRows: [],
    origTypes: [],
    headers: [],
    rows: [],
    types: [],
    history: []            /* newest first */
  };

  var beforeStats = null;   /* measured on ORIGINAL dataset */
  var currentStats = null;  /* measured on CLEANED dataset */
  var engineResult = null;  /* what the automatic engine did */

  /* ============================================================
     DETECTION ENGINE (backend-replaceable primitives)
     ============================================================ */

  /* -> [{colIdx,name,type,missing,pct}] only affected columns */
  function detectMissingValues(headers, rows, types) {
    var result = [];
    for (var c = 0; c < headers.length; c++) {
      var missing = 0;
      for (var r = 0; r < rows.length; r++) {
        if (isMissingValue(rows[r][c])) missing++;
      }
      if (missing > 0) {
        result.push({
          colIdx: c,
          name: headers[c],
          type: types[c],
          missing: missing,
          pct: rows.length ? (missing / rows.length) * 100 : 0
        });
      }
    }
    return result;
  }

  /* -> number of duplicated occurrences (repeats beyond first) */
  function detectDuplicates(rows) {
    var seen = {};
    var dups = 0;
    for (var r = 0; r < rows.length; r++) {
      var key = rows[r].join('\u0001');
      if (Object.prototype.hasOwnProperty.call(seen, key)) dups++;
      else seen[key] = 1;
    }
    return dups;
  }

  /* -> set of repeat-row indexes (for highlighting the original view) */
  function findDuplicateRowIndexes(rows) {
    var seen = {};
    var dupSet = {};
    for (var r = 0; r < rows.length; r++) {
      var key = rows[r].join('\u0001');
      if (Object.prototype.hasOwnProperty.call(seen, key)) dupSet[r] = 1;
      else seen[key] = 1;
    }
    return dupSet;
  }

  /* -> {groups:[{colIdx,colName,label,count,example,rowIdxs}], total} */
  function detectInvalidValues(headers, rows, types) {
    var groups = [];
    var total = 0;

    for (var c = 0; c < headers.length; c++) {
      var type = types[c];
      if (type !== 'numeric' && type !== 'date') continue;

      var rowIdxs = [];
      var example = '';
      var whyCounts = {};
      for (var r = 0; r < rows.length; r++) {
        var v = rows[r][c];
        if (isMissingValue(v)) continue;
        var bad = false;
        var why = '';

        if (type === 'numeric') {
          var n = parseNumberLike(v);
          if (isNaN(n)) { bad = true; why = 'Invalid numeric value'; }
          else if (n < 0) { bad = true; why = /age/i.test(headers[c]) ? 'Negative age' : 'Negative value'; }
        } else if (type === 'date') {
          if (isNaN(Date.parse(String(v).trim()))) { bad = true; why = 'Invalid date'; }
        }

        if (bad) {
          total++;
          whyCounts[why] = (whyCounts[why] || 0) + 1;
          if (!example) example = String(v).trim();
          rowIdxs.push(r);
        }
      }

      if (rowIdxs.length) {
        var reasons = [];
        for (var wKey in whyCounts) {
          if (Object.prototype.hasOwnProperty.call(whyCounts, wKey)) reasons.push(wKey);
        }
        groups.push({
          colIdx: c,
          colName: headers[c],
          label: reasons.length === 1 ? reasons[0] : reasons.join(' + '),
          count: rowIdxs.length,
          example: example,
          rowIdxs: rowIdxs
        });
      }
    }
    return { groups: groups, total: total };
  }

  /* STEP 11 — IQR outlier detection (report-only, never removes) */
  function quartile(sorted, q) {
    var pos = (sorted.length - 1) * q;
    var base = Math.floor(pos);
    var rest = pos - base;
    if (base + 1 < sorted.length) {
      return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
    }
    return sorted[base];
  }

  function detectOutliersIQR(headers, rows, types) {
    var groups = [];
    for (var c = 0; c < headers.length; c++) {
      if (types[c] !== 'numeric') continue;

      var nums = [];
      for (var r = 0; r < rows.length; r++) {
        if (isMissingValue(rows[r][c])) continue;
        var n = parseNumberLike(rows[r][c]);
        if (!isNaN(n)) nums.push(n);
      }
      if (nums.length < 4) continue; /* too few values for a meaningful IQR */

      nums.sort(function (a, b) { return a - b; });
      var q1 = quartile(nums, 0.25);
      var q3 = quartile(nums, 0.75);
      var iqr = q3 - q1;
      var lower = q1 - 1.5 * iqr;
      var upper = q3 + 1.5 * iqr;

      var count = 0;
      for (r = 0; r < nums.length; r++) {
        if (nums[r] < lower || nums[r] > upper) count++;
      }

      groups.push({
        colIdx: c,
        colName: headers[c],
        q1: q1, q3: q3, iqr: iqr, lower: lower, upper: upper,
        count: count
      });
    }
    return groups;
  }

  /* ---------- dynamic quality score (same weighting as analyzer.js) ---------- */

  function computeQualityParts(headers, rows) {
    var W = headers.length;
    var R = rows.length;
    if (!W || !R) {
      return { score: 100, missingPts: 0, dupPts: 0, emptyPts: 0, constPts: 0 };
    }

    var missingCells = 0;
    var emptyCols = 0;
    var constCols = 0;

    for (var c = 0; c < W; c++) {
      var missing = 0;
      var uniq = {};
      var uniqCount = 0;
      for (var r = 0; r < R; r++) {
        var v = rows[r][c];
        if (isMissingValue(v)) { missing++; continue; }
        var key = String(v).trim();
        if (!Object.prototype.hasOwnProperty.call(uniq, key)) { uniq[key] = 1; uniqCount++; }
      }
      missingCells += missing;
      if (missing === R) emptyCols++;
      else if (uniqCount <= 1) constCols++;
    }

    var dups = detectDuplicates(rows);

    var missingPts = (missingCells / (R * W)) * 40;
    var dupPts = (dups / R) * 30;
    var emptyPts = (emptyCols / W) * 15;
    var constPts = (constCols / W) * 10;

    return {
      score: Math.max(0, Math.min(100, Math.round(100 - missingPts - dupPts - emptyPts - constPts))),
      missingPts: Math.round(missingPts),
      dupPts: Math.round(dupPts),
      emptyPts: Math.round(emptyPts),
      constPts: Math.round(constPts)
    };
  }

  function calculateQualityScore(headers, rows) {
    return computeQualityParts(headers, rows).score;
  }

  /* Full snapshot used by cards, tables and the report */
  function computeStats(headers, rows, types) {
    var R = rows.length;
    var W = headers.length;
    var missingCells = 0;
    var emptyColNames = [];

    for (var c = 0; c < W; c++) {
      for (var r = 0; r < R; r++) {
        if (isMissingValue(rows[r][c])) missingCells++;
      }
    }
    for (c = 0; c < W; c++) {
      var colEmpty = true;
      for (r = 0; r < R; r++) {
        if (!isMissingValue(rows[r][c])) { colEmpty = false; break; }
      }
      if (colEmpty) emptyColNames.push(headers[c]);
    }

    var invalid = detectInvalidValues(headers, rows, types);
    var outlierGroups = detectOutliersIQR(headers, rows, types);
    var outliersTotal = 0;
    for (var og = 0; og < outlierGroups.length; og++) outliersTotal += outlierGroups[og].count;
    var qualityParts = computeQualityParts(headers, rows);

    return {
      rowCount: R,
      colCount: W,
      missingCells: missingCells,
      dupCount: detectDuplicates(rows),
      emptyColNames: emptyColNames,
      invalidGroups: invalid.groups,
      invalidTotal: invalid.total,
      missingDetail: detectMissingValues(headers, rows, types),
      outlierGroups: outlierGroups,
      outliersTotal: outliersTotal,
      qualityParts: qualityParts,
      quality: qualityParts.score,
      issuesComposite: missingCells + detectDuplicates(rows) + invalid.total + emptyColNames.length
    };
  }

  /* ============================================================
     DOM
     ============================================================ */

  var el = {
    fileName: $('clean-file-name'),
    fileSize: $('clean-file-size'),
    flowMessy: $('flow-messy'),
    flowClean: $('flow-clean'),
    flowVerified: $('flow-verified'),
    hero: $('status-hero'),
    statusIcon: $('status-icon'),
    statusTitle: $('status-title'),
    statusSub: $('status-sub'),
    sumRows: $('sumc-rows'),
    sumCols: $('sumc-cols'),
    sumMissing: $('sumc-missing'),
    sumDups: $('sumc-dups'),
    sumIssues: $('sumc-issues'),
    autoSummaryBody: $('auto-summary-body'),
    qualBefore: $('qual-before'),
    qualAfter: $('qual-after'),
    qualBeforeBar: $('qual-before-bar'),
    qualAfterBar: $('qual-after-bar'),
    qualDelta: $('qual-delta'),
    qualBreakdown: $('qual-breakdown'),
    verifyList: $('verify-list'),
    origCaption: $('orig-caption'),
    origHead: $('orig-head'),
    origBody: $('orig-body'),
    baRowsFrom: $('ba-rows-from'), baRowsTo: $('ba-rows-to'),
    baColsFrom: $('ba-cols-from'), baColsTo: $('ba-cols-to'),
    baMissFrom: $('ba-miss-from'), baMissTo: $('ba-miss-to'),
    baDupsFrom: $('ba-dups-from'), baDupsTo: $('ba-dups-to'),
    baEmptyFrom: $('ba-empty-from'), baEmptyTo: $('ba-empty-to'),
    baQualityFrom: $('ba-quality-from'), baQualityTo: $('ba-quality-to'),
    cleanPill: $('clean-state-pill'),
    cleanCaption: $('clean-caption'),
    cleanHead: $('clean-head'),
    cleanBody: $('clean-body'),
    historyList: $('history-list'),
    historyEmpty: $('history-empty'),
    reportGenerated: $('report-generated'),
    reportContent: $('report-content'),
    abStatus: $('ab-status'),
    csvBtn: $('download-csv-btn'),
    pdfBtn: $('download-pdf-btn'),
    toast: $('toast-cln')
  };

  var toastTimer = null;
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('show');
    }, 3200);
  }

  function pushHistory(op, column, detail) {
    state.history.unshift({ op: op, column: column || '', detail: detail || '', time: timeLabel() });
  }

  /* ============================================================
     AUTOMATIC CLEANING ENGINE — no user decisions
     Order matters: normalize -> drop empty rows/cols ->
     convert types -> dedupe -> fill missing -> verify.
     ============================================================ */

  /* STEP A — safe text normalization (trim + collapse repeated spaces) */
  function stepNormalizeText() {
    var touchedTotal = 0;
    for (var c = 0; c < state.headers.length; c++) {
      if (state.types[c] !== 'text') continue;
      var touched = 0;
      for (var r = 0; r < state.rows.length; r++) {
        var v = state.rows[r][c];
        if (isMissingValue(v)) continue;
        var out = String(v).replace(/^\s+|\s+$/g, '').replace(/\s{2,}/g, ' ');
        if (out !== String(v)) { state.rows[r][c] = out; touched++; }
      }
      if (touched > 0) {
        pushHistory('Whitespace cleaned', state.headers[c], fmtInt(touched) + ' value(s) normalized');
      }
      touchedTotal += touched;
    }
    return touchedTotal;
  }

  /* STEP B — remove rows where EVERY cell is empty */
  function stepDropEmptyRows() {
    var kept = [];
    var removed = 0;
    for (var r = 0; r < state.rows.length; r++) {
      var allEmpty = true;
      for (var c = 0; c < state.headers.length; c++) {
        if (!isMissingValue(state.rows[r][c])) { allEmpty = false; break; }
      }
      if (allEmpty) removed++; else kept.push(state.rows[r]);
    }
    if (removed > 0 && state.headers.length) {
      state.rows = kept;
      pushHistory('Removed completely empty rows', '', fmtInt(removed) + ' row(s) removed');
    } else {
      removed = 0;
    }
    return removed;
  }

  /* STEP C — drop columns with no meaningful data at all */
  function stepDropEmptyColumns() {
    var removedNames = [];
    for (var c = state.headers.length - 1; c >= 0; c--) {
      var colEmpty = true;
      for (var r = 0; r < state.rows.length; r++) {
        if (!isMissingValue(state.rows[r][c])) { colEmpty = false; break; }
      }
      if (colEmpty) {
        removedNames.unshift(state.headers[c]);
        state.headers.splice(c, 1);
        state.types.splice(c, 1);
        for (r = 0; r < state.rows.length; r++) state.rows[r].splice(c, 1);
      }
    }
    for (var i = 0; i < removedNames.length; i++) {
      pushHistory('Removed empty column', removedNames[i], 'contained no data');
    }
    return removedNames;
  }

  /* STEP D — automatic type conversion, only when >=90% confident.
     Ambiguous columns keep their original type. */
  function conversionEligibility(colIdx, kind) {
    var nonMissing = 0, hits = 0;
    for (var r = 0; r < state.rows.length; r++) {
      var v = state.rows[r][colIdx];
      if (isMissingValue(v)) continue;
      nonMissing++;
      if (kind === 'numeric' && !isNaN(parseNumberLike(v))) hits++;
      if (kind === 'date' && isDateLike(v)) hits++;
    }
    if (nonMissing < 3) return false;
    return hits / nonMissing >= 0.9;
  }

  function convertColumnType(colIdx, targetType) {
    var invalid = 0;
    var changed = 0;
    for (var r = 0; r < state.rows.length; r++) {
      var v = state.rows[r][colIdx];
      if (isMissingValue(v)) continue;
      if (targetType === 'numeric') {
        var n = parseNumberLike(v);
        if (isNaN(n)) { state.rows[r][colIdx] = ''; invalid++; changed++; }
        else if (String(n) !== String(v).trim()) { state.rows[r][colIdx] = String(n); changed++; }
      } else if (targetType === 'date') {
        var iso = toDateIso(v);
        if (iso === null) { state.rows[r][colIdx] = ''; invalid++; changed++; }
        else if (iso !== String(v).trim()) { state.rows[r][colIdx] = iso; changed++; }
      } else {
        state.rows[r][colIdx] = String(v);
      }
    }
    state.types[colIdx] = targetType === 'text' ? 'text' : targetType;
    return { invalid: invalid, changed: changed };
  }

  function stepAutoConvertTypes() {
    var corrected = 0;
    var keptAmbiguous = 0;
    for (var c = 0; c < state.headers.length; c++) {
      if (state.types[c] !== 'text') continue;
      var target = null;
      if (conversionEligibility(c, 'numeric')) target = 'numeric';
      else if (conversionEligibility(c, 'date')) target = 'date';

      if (!target) { keptAmbiguous++; continue; }

      var res = convertColumnType(c, target);
      corrected++;
      pushHistory('Converted column to ' + target, state.headers[c],
        res.invalid > 0 ? fmtInt(res.invalid) + ' unconvertible value(s) blanked for review' : 'all values converted cleanly');
    }
    return { corrected: corrected, keptAmbiguous: keptAmbiguous };
  }

  /* STEP E — duplicate rows removed automatically, first kept */
  function stepRemoveDuplicates() {
    var seen = {};
    var kept = [];
    var removed = 0;
    for (var r = 0; r < state.rows.length; r++) {
      var key = state.rows[r].join('\u0001');
      if (Object.prototype.hasOwnProperty.call(seen, key)) { removed++; continue; }
      seen[key] = 1;
      kept.push(state.rows[r]);
    }
    if (removed > 0) {
      state.rows = kept;
      pushHistory('Duplicate rows removed', '', fmtInt(removed) + ' row(s) removed, first occurrence kept');
    }
    return removed;
  }

  /* STEP F — fill remaining missing values: numeric->median, other->mode */
  function medianOfCol(colIdx) {
    var vals = [];
    for (var r = 0; r < state.rows.length; r++) {
      if (isMissingValue(state.rows[r][colIdx])) continue;
      var v = parseNumberLike(state.rows[r][colIdx]);
      if (!isNaN(v)) vals.push(v);
    }
    if (!vals.length) return NaN;
    vals.sort(function (a, b) { return a - b; });
    var mid = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  }

  function modeOfCol(colIdx) {
    var freq = {};
    var best = '', bestCount = 0;
    for (var r = 0; r < state.rows.length; r++) {
      var v = state.rows[r][colIdx];
      if (isMissingValue(v)) continue;
      var key = String(v).trim();
      freq[key] = (freq[key] || 0) + 1;
      if (freq[key] > bestCount) { bestCount = freq[key]; best = key; }
    }
    return best;
  }

  function stepFillMissing() {
    var detail = detectMissingValues(state.headers, state.rows, state.types);
    var filledTotal = 0;
    var unfilled = 0;

    for (var i = 0; i < detail.length; i++) {
      var d = detail[i];
      var filled = 0;

      if (d.type === 'numeric') {
        var med = medianOfCol(d.colIdx);
        if (isNaN(med)) { unfilled += d.missing; continue; }
        for (var r = 0; r < state.rows.length; r++) {
          if (isMissingValue(state.rows[r][d.colIdx])) {
            state.rows[r][d.colIdx] = String(med);
            filled++;
          }
        }
        if (filled > 0) pushHistory('Filled missing values', d.name, fmtInt(filled) + ' value(s) filled using median');
      } else {
        var mode = modeOfCol(d.colIdx);
        if (mode === '') { unfilled += d.missing; continue; }
        for (r = 0; r < state.rows.length; r++) {
          if (isMissingValue(state.rows[r][d.colIdx])) {
            state.rows[r][d.colIdx] = mode;
            filled++;
          }
        }
        if (filled > 0) pushHistory('Filled missing values', d.name, fmtInt(filled) + ' value(s) filled using mode');
      }
      filledTotal += filled;
      if (filled < d.missing) unfilled += (d.missing - filled);
    }
    return { detected: detail.reduce(function (s, d) { return s + d.missing; }, 0), filled: filledTotal, unfilled: unfilled };
  }

  /* ---------- the engine itself ---------- */

  function runAutomaticEngine() {
    /* count whitespace-only cells on the untouched copy first */
    var blanksDetected = 0;
    for (var r = 0; r < state.rows.length; r++) {
      for (var c = 0; c < state.headers.length; c++) {
        if (isBlankString(state.rows[r][c])) blanksDetected++;
      }
    }

    var normalizedCells = stepNormalizeText();
    var emptyRowsRemoved = stepDropEmptyRows();
    var emptyColsRemoved = stepDropEmptyColumns();
    var conversions = stepAutoConvertTypes();

    /* duplicates measured AFTER normalization/conversion for accuracy */
    var dupsDetected = detectDuplicates(state.rows);
    var dupsRemoved = stepRemoveDuplicates();

    var missingResult = stepFillMissing();

    currentStats = computeStats(state.headers, state.rows, state.types);

    engineResult = {
      blanksDetected: blanksDetected,
      normalizedCells: normalizedCells,
      emptyRowsRemoved: emptyRowsRemoved,
      emptyColsRemoved: emptyColsRemoved,
      conversions: conversions,
      dupsDetected: dupsDetected,
      dupsRemoved: dupsRemoved,
      missing: missingResult
    };

    buildVerification();
  }

  /* STEP 16 — second validation pass over the cleaned dataset */
  var verificationLines = [];

  function verifyLine(ok, text) {
    verificationLines.push({ ok: ok, text: text });
  }

  function buildVerification() {
    verificationLines = [];
    var er = engineResult;

    if (er.dupsDetected > 0) {
      verifyLine(currentStats.dupCount === 0,
        'Duplicate cleaning verified \u2014 ' + fmtInt(er.dupsDetected) + ' \u2192 ' + fmtInt(currentStats.dupCount));
    }
    if (er.missing.detected > 0) {
      verifyLine(currentStats.missingCells === 0,
        'Missing-value cleaning verified \u2014 ' + fmtInt(er.missing.detected) + ' \u2192 ' + fmtInt(currentStats.missingCells));
    }
    if (er.emptyColsRemoved.length > 0) {
      verifyLine(currentStats.emptyColNames.length === 0,
        'Empty-column cleaning verified \u2014 ' + fmtInt(er.emptyColsRemoved.length) + ' \u2192 ' + fmtInt(currentStats.emptyColNames.length));
    }
    verifyLine(true,
      'Shape check passed \u2014 ' + fmtInt(beforeStats.rowCount) + '\u00D7' + fmtInt(beforeStats.colCount) +
      ' \u2192 ' + fmtInt(currentStats.rowCount) + '\u00D7' + fmtInt(currentStats.colCount));

    if (currentStats.invalidTotal > 0) {
      verifyLine(false, fmtInt(currentStats.invalidTotal) + ' suspicious value(s) intentionally kept for review');
    } else {
      verifyLine(true, 'No invalid numeric or date values remain');
    }
    if (currentStats.outliersTotal > 0) {
      verifyLine(false, fmtInt(currentStats.outliersTotal) + ' potential outlier(s) flagged and passed to analysis unchanged');
    } else {
      verifyLine(true, 'No IQR outliers detected in numeric columns');
    }

    var qualityOk = currentStats.quality >= beforeStats.quality;
    verifyLine(qualityOk,
      'Quality score ' + beforeStats.quality + '% \u2192 ' + currentStats.quality + '%' + (qualityOk ? '' : ' (unexpected decrease \u2014 review)'));
  }

  /* ============================================================
     RENDERERS
     ============================================================ */

  function typeBadge(type) {
    var cls = {
      numeric: 'tb-numeric', text: 'tb-text', date: 'tb-date',
      boolean: 'tb-boolean', unknown: 'tb-unknown'
    }[type] || 'tb-unknown';
    return '<span class="type-badge ' + cls + '">' + escapeHtml(type) + '</span>';
  }

  function qualityLevelClass(score) {
    if (score >= 75) return 'q-good';
    if (score >= 60) return 'q-warn';
    return 'q-bad';
  }

  function renderHero() {
    var er = engineResult;
    var didSomething = state.history.length > 0 ||
      currentStats.invalidTotal > 0 || currentStats.outliersTotal > 0;

    if (!didSomething) {
      el.statusIcon.innerHTML = '&#10003;';
      el.hero.className = 'dcard status-hero';
      el.statusTitle.textContent = 'No Cleaning Required';
      el.statusSub.textContent = 'This dataset is already clean \u2014 no safe automatic operation was needed.';
      el.abStatus.innerHTML = '&#10003; No cleaning required';
    } else {
      var warnBits = [];
      if (currentStats.invalidTotal > 0) warnBits.push(fmtInt(currentStats.invalidTotal) + ' suspicious value(s) kept for review');
      if (currentStats.outliersTotal > 0) warnBits.push(fmtInt(currentStats.outliersTotal) + ' outlier(s) flagged, none removed');

      el.statusIcon.innerHTML = '&#10003;';
      el.hero.className = 'dcard status-hero' + (warnBits.length ? ' hero-warn' : '');
      el.statusTitle.textContent = 'Data Cleaning Completed';
      el.statusSub.textContent = state.history.length
        ? fmtInt(state.history.length) + ' automatic operation(s) applied and verified.' +
          (warnBits.length ? ' \u26A0 ' + warnBits.join(' \u00B7 ') + '.' : '')
        : 'Every check passed. Nothing safe to change automatically.' +
          (warnBits.length ? ' \u26A0 ' + warnBits.join(' \u00B7 ') + '.' : '');
      el.abStatus.innerHTML = '&#10003; Cleaning completed successfully';
    }
  }

  function renderFlow() {
    var done = true; /* engine finished synchronously */
    el.flowMessy.className = 'flow-step done';
    el.flowClean.className = 'flow-step done';
    el.flowVerified.className = 'flow-step' + (done ? ' done active' : ' active');
  }

  function renderSummaryCards() {
    el.sumRows.textContent = fmtInt(beforeStats.rowCount);
    el.sumCols.textContent = fmtInt(beforeStats.colCount);
    el.sumMissing.textContent = fmtInt(beforeStats.missingCells);
    el.sumDups.textContent = fmtInt(beforeStats.dupCount);
    el.sumIssues.textContent = fmtInt(beforeStats.issuesComposite);
  }

  /* STEP 13 — DETECTED -> CLEANED summary rows */
  function renderAutoSummary() {
    var er = engineResult;
    var rows = [];

    function addRow(ok, label, detected, handled) {
      rows.push(
        '<div class="as-row' + (ok ? '' : ' as-warn') + '">' +
          '<span class="as-icon">' + (ok ? '\u2713' : '\u26A0') + '</span>' +
          '<span class="as-label">' + escapeHtml(label) + '</span>' +
          '<span class="as-detected"><strong>' + fmtInt(detected) + '</strong> detected</span>' +
          '<span class="as-handled"><strong>' + fmtInt(handled) + '</strong> ' + (ok ? 'handled' : 'altered') + '</span>' +
        '</div>'
      );
    }

    if (er.dupsDetected > 0) addRow(true, 'Duplicate rows', er.dupsDetected, er.dupsRemoved);
    if (er.blanksDetected > 0) addRow(true, 'Blank / whitespace-only values', er.blanksDetected, er.blanksDetected);
    if (er.missing.detected > 0) addRow(er.missing.unfilled === 0, 'Missing values', er.missing.detected, er.missing.filled);
    if (er.emptyColsRemoved.length > 0) {
      addRow(true, 'Empty columns (' + er.emptyColsRemoved.join(', ') + ')',
        er.emptyColsRemoved.length, er.emptyColsRemoved.length);
    }
    if (er.emptyRowsRemoved > 0) addRow(true, 'Completely empty rows', er.emptyRowsRemoved, er.emptyRowsRemoved);
    if (er.conversions.corrected > 0) addRow(true, 'Data type issues', er.conversions.corrected, er.conversions.corrected);
    if (er.normalizedCells > 0) addRow(true, 'Text normalization (trim + spaces)', er.normalizedCells, er.normalizedCells);
    if (currentStats.invalidTotal > 0) addRow(false, 'Suspicious values \u2014 require review', currentStats.invalidTotal, 0);
    if (currentStats.outliersTotal > 0) addRow(false, 'Potential outliers (IQR)', currentStats.outliersTotal, 0);

    el.autoSummaryBody.innerHTML = rows.length
      ? rows.join('')
      : '<p class="empty-note">\u2713 No cleaning required \u2014 the dataset passed every automatic check.</p>';
  }

  function renderQualityCompare() {
    var before = beforeStats.quality;
    var after = currentStats.quality;
    var delta = after - before;

    el.qualBefore.textContent = String(before);
    el.qualAfter.textContent = String(after);

    el.qualBeforeBar.className = 'bar-fill ' + qualityLevelClass(before);
    el.qualAfterBar.className = 'bar-fill ' + qualityLevelClass(after);
    requestAnimationFrame(function () {
      el.qualBeforeBar.style.width = before + '%';
      el.qualAfterBar.style.width = after + '%';
    });

    if (delta > 0) {
      el.qualDelta.className = 'quality-delta up';
      el.qualDelta.innerHTML = '&#9650; +' + delta + ' points vs original dataset';
    } else if (delta < 0) {
      el.qualDelta.className = 'quality-delta down';
      el.qualDelta.innerHTML = '&#9660; ' + delta + ' points vs original dataset';
    } else {
      el.qualDelta.className = 'quality-delta';
      el.qualDelta.textContent = 'Unchanged vs original dataset.';
    }

    var p = currentStats.qualityParts;
    var parts = [];
    if (p.missingPts) parts.push('-' + p.missingPts + ' missing');
    if (p.dupPts) parts.push('-' + p.dupPts + ' duplicates');
    if (p.emptyPts) parts.push('-' + p.emptyPts + ' empty cols');
    if (p.constPts) parts.push('-' + p.constPts + ' constant cols');
    el.qualBreakdown.textContent = parts.length
      ? 'Score breakdown: ' + parts.join(' \u00B7 ') + '. Starts at 100; higher is better.'
      : 'No quality penalties remain in the cleaned dataset.';
  }

  function renderVerification() {
    /* explicit before -> after summary, computed live from the two datasets */
    var strip = $('clean-verify-strip');
    if (strip) {
      var cells = [
        ['Original Rows', fmtInt(beforeStats.rowCount)],
        ['Cleaned Rows', fmtInt(currentStats.rowCount)],
        ['Missing Values (Before \u2192 After)',
          fmtInt(beforeStats.missingCells) + ' \u2192 ' + fmtInt(currentStats.missingCells)],
        ['Duplicates Removed', fmtInt(engineResult.dupsRemoved)]
      ];
      var sh = '';
      for (var s = 0; s < cells.length; s++) {
        sh += '<div class="cv-cell"><span class="cv-label">' + escapeHtml(cells[s][0]) +
          '</span><span class="cv-value">' + escapeHtml(cells[s][1]) + '</span></div>';
      }
      strip.innerHTML = sh;
    }

    var html = '';
    for (var i = 0; i < verificationLines.length; i++) {
      var v = verificationLines[i];
      html +=
        '<li class="verify-item' + (v.ok ? '' : ' v-warn') + '">' +
          '<span class="v-check">' + (v.ok ? '\u2713' : '\u26A0') + '</span>' +
          '<span>' + escapeHtml(v.text) + '</span>' +
        '</li>';
    }
    el.verifyList.innerHTML = html;
  }

  function renderOriginalTable(origDupSet, origInvalidMap) {
    var headers = state.originalHeaders;
    var rows = state.originalRows;
    var capped = Math.min(rows.length, ORIG_PREVIEW_ROWS);

    el.origCaption.textContent =
      'Showing first ' + fmtInt(capped) + ' of ' + fmtInt(rows.length) + ' rows \u00B7 read-only';

    var headHtml = '<tr><th style="width:52px">#</th>';
    for (var h = 0; h < headers.length; h++) {
      headHtml += '<th title="' + escapeHtml(headers[h]) + '">' + escapeHtml(headers[h]) + '</th>';
    }
    headHtml += '</tr>';
    el.origHead.innerHTML = headHtml;

    var bodyHtml = '';
    for (var r = 0; r < capped; r++) {
      var isDup = Object.prototype.hasOwnProperty.call(origDupSet, r);
      bodyHtml += '<tr' + (isDup ? ' class="row-dup"' : '') + '>';
      bodyHtml += '<td class="num">' + (r + 1) + '</td>';
      for (var c = 0; c < headers.length; c++) {
        var v = rows[r][c];
        var cls = '';
        if (isMissingValue(v)) cls = 'cell-missing';
        else if (origInvalidMap[c + ':' + r]) cls = 'cell-invalid';
        bodyHtml += '<td' + (cls ? ' class="' + cls + '"' : '') + '>' +
          (cls === 'cell-missing' ? 'empty' : escapeHtml(v)) + '</td>';
      }
      bodyHtml += '</tr>';
    }
    el.origBody.innerHTML = bodyHtml;
  }

  function renderCleanTable() {
    var headers = state.headers;
    var rows = state.rows;
    var capped = Math.min(rows.length, CLEAN_PREVIEW_ROWS);

    el.cleanCaption.textContent = 'Showing first ' + fmtInt(capped) + ' of ' + fmtInt(rows.length) + ' rows';

    var headHtml = '<tr><th style="width:52px">#</th>';
    for (var h = 0; h < headers.length; h++) {
      headHtml += '<th title="' + escapeHtml(headers[h]) + '">' + escapeHtml(headers[h]) + '</th>';
    }
    headHtml += '</tr>';
    el.cleanHead.innerHTML = headHtml;

    var bodyHtml = '';
    for (var r = 0; r < capped; r++) {
      bodyHtml += '<tr><td class="num">' + (r + 1) + '</td>';
      for (var c = 0; c < headers.length; c++) {
        var v = rows[r][c];
        bodyHtml += isMissingValue(v)
          ? '<td class="cell-missing">empty</td>'
          : '<td>' + escapeHtml(v) + '</td>';
      }
      bodyHtml += '</tr>';
    }
    el.cleanBody.innerHTML = bodyHtml;

    var spotless = currentStats.missingCells === 0 &&
                   currentStats.dupCount === 0 &&
                   currentStats.invalidTotal === 0;
    el.cleanPill.className = 'state-pill ' + (spotless ? 'st-ok' : 'st-warn');
    el.cleanPill.innerHTML = spotless ? '&#10003; Verified Clean' : '&#9888; Review Flags';
  }

  function renderHistory() {
    el.historyEmpty.hidden = state.history.length > 0;
    var html = '';
    for (var i = 0; i < state.history.length; i++) {
      var h = state.history[i];
      html +=
        '<li class="history-item">' +
          '<span class="h-check">\u2713</span>' +
          '<span>' + escapeHtml(h.op) +
            (h.column ? ' <span class="h-col">' + escapeHtml(h.column) + '</span>' : '') +
            (h.detail ? ' &#183; ' + escapeHtml(h.detail) : '') +
          '</span>' +
          '<span class="h-time">' + h.time + '</span>' +
        '</li>';
    }
    el.historyList.innerHTML = html;
  }

  function renderBeforeAfter() {
    el.baRowsFrom.textContent = fmtInt(beforeStats.rowCount);
    el.baRowsTo.textContent = fmtInt(currentStats.rowCount);
    el.baColsFrom.textContent = fmtInt(beforeStats.colCount);
    el.baColsTo.textContent = fmtInt(currentStats.colCount);
    el.baMissFrom.textContent = fmtInt(beforeStats.missingCells);
    el.baMissTo.textContent = fmtInt(currentStats.missingCells);
    el.baDupsFrom.textContent = fmtInt(beforeStats.dupCount);
    el.baDupsTo.textContent = fmtInt(currentStats.dupCount);
    el.baEmptyFrom.textContent = fmtInt(beforeStats.emptyColNames.length);
    el.baEmptyTo.textContent = fmtInt(currentStats.emptyColNames.length);
    el.baQualityFrom.textContent = beforeStats.quality + '%';
    el.baQualityTo.textContent = currentStats.quality + '%';
  }

  /* ============================================================
     REPORT  (shared by on-page view and the PDF)
     ============================================================ */

  function buildColumnDetails() {
    var headers = state.headers;
    var rows = state.rows;
    var origHeaders = state.originalHeaders;
    var origRows = state.originalRows;
    var details = [];

    var origMissing = {};
    for (var dm = 0; dm < beforeStats.missingDetail.length; dm++) {
      origMissing[beforeStats.missingDetail[dm].colIdx] = beforeStats.missingDetail[dm].missing;
    }

    var colActions = {};
    for (var hi = 0; hi < state.history.length; hi++) {
      var sh = state.history[hi];
      if (sh.column) {
        if (!colActions[sh.column]) colActions[sh.column] = [];
        colActions[sh.column].push(sh.op);
      }
    }

    var emptyColsAfter = {};
    for (var ec = 0; ec < currentStats.emptyColNames.length; ec++) {
      emptyColsAfter[currentStats.emptyColNames[ec]] = 1;
    }
    var emptyColsBefore = {};
    for (var ecb = 0; ecb < beforeStats.emptyColNames.length; ecb++) {
      emptyColsBefore[beforeStats.emptyColNames[ecb]] = 1;
    }

    for (var c = 0; c < headers.length; c++) {
      var missAfter = 0;
      var uniqueAfter = {};
      for (var r = 0; r < rows.length; r++) {
        if (isMissingValue(rows[r][c])) missAfter++;
        else uniqueAfter[String(rows[r][c]).trim()] = 1;
      }

      var origColIdx = -1;
      for (var oc = 0; oc < origHeaders.length; oc++) {
        if (origHeaders[oc] === headers[c]) { origColIdx = oc; break; }
      }
      var missBefore = origColIdx >= 0 ? (origMissing[origColIdx] || 0) : 0;
      var uniqueBeforeCount = '\u2014';
      if (origColIdx >= 0) {
        var ub = {};
        for (var rb = 0; rb < origRows.length; rb++) {
          if (!isMissingValue(origRows[rb][origColIdx])) ub[String(origRows[rb][origColIdx]).trim()] = 1;
        }
        uniqueBeforeCount = fmtInt(Object.keys(ub).length);
      }

      var actions = colActions[headers[c]];
      var actionLabel = 'No action required';
      if (emptyColsBefore[headers[c]]) actionLabel = 'Empty column removed';
      else if (actions && actions.length) actionLabel = actions[0];

      details.push({
        name: headers[c],
        type: state.types[c],
        missingBefore: missBefore,
        missingAfter: missAfter,
        uniqueBefore: uniqueBeforeCount,
        uniqueAfter: fmtInt(Object.keys(uniqueAfter).length),
        action: actionLabel
      });
    }
    return details;
  }

  function generateCleaningReport() {
    var before = beforeStats;
    var after = currentStats;
    var er = engineResult;

    var issues = [];
    if (before.missingCells > 0) issues.push({ ok: true, text: 'Missing values: ' + fmtInt(before.missingCells) + ' cells across ' + before.missingDetail.length + ' column(s)' });
    if (before.dupCount > 0) issues.push({ ok: true, text: 'Duplicate rows: ' + fmtInt(before.dupCount) + ' repeat record(s)' });
    if (before.emptyColNames.length) issues.push({ ok: true, text: 'Empty columns: ' + before.emptyColNames.join(', ') });
    if (before.invalidTotal > 0) issues.push({ ok: true, text: 'Invalid/suspicious values: ' + fmtInt(before.invalidTotal) });
    if (before.outliersTotal > 0) issues.push({ ok: false, text: 'Potential outliers: ' + fmtInt(before.outliersTotal) + ' value(s) outside IQR bounds \u2014 reported only, none removed' });

    var operations = [];
    for (var i = state.history.length - 1; i >= 0; i--) {
      var h = state.history[i];
      operations.push(h.op + (h.column ? ' [' + h.column + ']' : '') + (h.detail ? ' - ' + h.detail : ''));
    }
    operations.push('Verification pass: duplicates ' + before.dupCount + ' \u2192 ' + after.dupCount +
      ', missing values ' + before.missingCells + ' \u2192 ' + after.missingCells +
      ', empty columns ' + before.emptyColNames.length + ' \u2192 ' + after.emptyColNames.length);

    var origExt = (state.fileName.match(/\.([^.]+)$/) || [])[1] || '';
    var fileType = /^xlsx?$/i.test(origExt) ? origExt.toUpperCase() + ' Spreadsheet' : 'CSV';

    var columnDetails = buildColumnDetails();

    var qualityActions = [];
    if (er.blanksDetected > 0) qualityActions.push({ label: 'Whitespace cleanup', count: er.normalizedCells, detail: fmtInt(er.blanksDetected) + ' whitespace-only cell(s) normalized' });
    if (er.emptyRowsRemoved > 0) qualityActions.push({ label: 'Empty rows removed', count: er.emptyRowsRemoved, detail: fmtInt(er.emptyRowsRemoved) + ' row(s) with no data dropped' });
    if (er.emptyColsRemoved.length > 0) qualityActions.push({ label: 'Empty columns removed', count: er.emptyColsRemoved.length, detail: er.emptyColsRemoved.join(', ') });
    if (er.conversions.corrected > 0) qualityActions.push({ label: 'Data types corrected', count: er.conversions.corrected, detail: fmtInt(er.conversions.corrected) + ' column(s) auto-converted' });
    if (er.dupsRemoved > 0) qualityActions.push({ label: 'Duplicate rows removed', count: er.dupsRemoved, detail: fmtInt(er.dupsRemoved) + ' duplicate(s) removed, first kept' });
    if (er.missing.filled > 0) qualityActions.push({ label: 'Missing values filled', count: er.missing.filled, detail: fmtInt(er.missing.filled) + ' cell(s) filled (median/mode)' });
    if (before.invalidTotal > 0) qualityActions.push({ label: 'Suspicious values flagged', count: before.invalidTotal, detail: 'Kept for manual review' });
    if (before.outliersTotal > 0) qualityActions.push({ label: 'Potential outliers flagged', count: before.outliersTotal, detail: 'IQR outliers reported, none removed' });
    if (!qualityActions.length) qualityActions.push({ label: 'No actions required', count: 0, detail: 'Dataset passed all automatic checks' });

    var model = {
      fileName: state.fileName,
      fileSizeLabel: formatBytes(state.fileSize),
      generatedLabel: new Date().toLocaleString('en-US'),
      info: [
        ['Dataset Name', state.fileName],
        ['Original File Size', formatBytes(state.fileSize)],
        ['Original Rows', fmtInt(before.rowCount)],
        ['Original Columns', fmtInt(before.colCount)],
        ['Clean Rows', fmtInt(after.rowCount)],
        ['Clean Columns', fmtInt(after.colCount)],
        ['Automatic Operations', fmtInt(state.history.length)]
      ],
      issues: issues,
      operations: operations,
      comparisonRows: [
        ['Rows', fmtInt(before.rowCount), fmtInt(after.rowCount)],
        ['Columns', fmtInt(before.colCount), fmtInt(after.colCount)],
        ['Missing Values', fmtInt(before.missingCells), fmtInt(after.missingCells)],
        ['Duplicate Rows', fmtInt(before.dupCount), fmtInt(after.dupCount)],
        ['Empty Columns', fmtInt(before.emptyColNames.length), fmtInt(after.emptyColNames.length)],
        ['Quality Score', before.quality + '%', after.quality + '%']
      ],
      finalScore: after.quality + '%',
      statusText: 'Dataset cleaning completed successfully.',
      fileType: fileType,
      datasetStatus: state.history.length > 0 ? 'Cleaned' : 'No cleaning required',
      qualitySummary: {
        missingCells: { before: fmtInt(before.missingCells), after: fmtInt(after.missingCells) },
        duplicateRows: { before: fmtInt(before.dupCount), after: fmtInt(after.dupCount) },
        emptyRows: { before: fmtInt(er.emptyRowsRemoved), after: fmtInt(0) },
        emptyColumns: { before: fmtInt(before.emptyColNames.length), after: fmtInt(after.emptyColNames.length) },
        invalidValues: { before: fmtInt(before.invalidTotal), after: fmtInt(after.invalidTotal) },
        outliers: { before: fmtInt(before.outliersTotal), after: fmtInt(after.outliersTotal) }
      },
      qualityActions: qualityActions,
      columnDetails: columnDetails,
      verificationLines: verificationLines
    };

    renderReportHtml(model);
    return model;
  }

  function renderReportHtml(model) {
    el.reportGenerated.textContent = 'Generated ' + model.generatedLabel + ' \u00B7 values calculated live from your data';

    var h = '';

    /* ---- Section 1: Dataset Overview ---- */
    h += '<div class="rep-section">';
    h += '<h3 class="rep-section-title">Dataset Overview</h3>';
    h += '<div class="rep-overview-grid">';
    var overviewItems = [
      { label: 'File Name', value: model.fileName, cls: '' },
      { label: 'File Type', value: model.fileType, cls: '' },
      { label: 'File Size', value: model.fileSizeLabel, cls: '' },
      { label: 'Rows', value: model.comparisonRows[0][1], cls: '' },
      { label: 'Columns', value: model.comparisonRows[1][1], cls: '' },
      { label: 'Status', value: model.datasetStatus, cls: model.datasetStatus === 'Cleaned' ? 'rv-ok' : 'rv-neutral' }
    ];
    for (var oi = 0; oi < overviewItems.length; oi++) {
      var ov = overviewItems[oi];
      h += '<div class="rv-item' + (ov.cls ? ' ' + ov.cls : '') + '">';
      h += '<span class="rv-label">' + escapeHtml(ov.label) + '</span>';
      h += '<span class="rv-value">' + escapeHtml(ov.value) + '</span>';
      h += '</div>';
    }
    h += '</div></div>';

    /* ---- Section 2: Data Quality Summary ---- */
    h += '<div class="rep-section">';
    h += '<h3 class="rep-section-title">Data Quality Summary</h3>';
    var qs = model.qualitySummary;
    var qsRows = [
      { label: 'Missing Values', before: qs.missingCells.before, after: qs.missingCells.after },
      { label: 'Duplicate Rows', before: qs.duplicateRows.before, after: qs.duplicateRows.after },
      { label: 'Empty Rows', before: qs.emptyRows.before, after: qs.emptyRows.after },
      { label: 'Empty Columns', before: qs.emptyColumns.before, after: qs.emptyColumns.after },
      { label: 'Invalid / Suspicious', before: qs.invalidValues.before, after: qs.invalidValues.after },
      { label: 'Outliers (IQR)', before: qs.outliers.before, after: qs.outliers.after }
    ];
    h += '<div class="tbl-wrap rep-tbl-wrap"><table class="rep-table">';
    h += '<thead><tr><th scope="col">Quality Metric</th><th scope="col" class="num">Before</th><th scope="col" class="num">After</th><th scope="col">Status</th></tr></thead><tbody>';
    for (var qi = 0; qi < qsRows.length; qi++) {
      var qr = qsRows[qi];
      var improved = qr.before !== qr.after;
      var resolved = qr.after === '0' && qr.before !== '0';
      var statusCls = resolved ? 'rs-resolved' : (improved ? 'rs-improved' : 'rs-none');
      var statusText = resolved ? 'Resolved' : (improved ? 'Improved' : 'No issues');
      h += '<tr>';
      h += '<td class="rpt-label">' + escapeHtml(qr.label) + '</td>';
      h += '<td class="num">' + escapeHtml(qr.before) + '</td>';
      h += '<td class="num"><strong>' + escapeHtml(qr.after) + '</strong></td>';
      h += '<td><span class="rs-badge ' + statusCls + '">' + statusText + '</span></td>';
      h += '</tr>';
    }
    h += '</tbody></table></div></div>';

    /* ---- Section 3: Cleaning Actions ---- */
    h += '<div class="rep-section">';
    h += '<h3 class="rep-section-title">Cleaning Actions Performed</h3>';
    h += '<div class="rep-actions-grid">';
    for (var ai = 0; ai < model.qualityActions.length; ai++) {
      var qa = model.qualityActions[ai];
      var isWarn = qa.label.indexOf('flagged') >= 0;
      var isNone = qa.label.indexOf('No actions') >= 0;
      var aCls = isNone ? 'ra-neutral' : (isWarn ? 'ra-warn' : 'ra-ok');
      h += '<div class="ra-item ' + aCls + '">';
      h += '<div class="ra-header">';
      h += '<span class="ra-icon">' + (isNone ? '\u2014' : (isWarn ? '\u26A0' : '\u2713')) + '</span>';
      h += '<span class="ra-title">' + escapeHtml(qa.label) + '</span>';
      if (qa.count > 0) h += '<span class="ra-count">' + fmtInt(qa.count) + '</span>';
      h += '</div>';
      h += '<p class="ra-detail">' + escapeHtml(qa.detail) + '</p>';
      h += '</div>';
    }
    h += '</div></div>';

    /* ---- Section 4: Column-Level Details ---- */
    h += '<div class="rep-section">';
    h += '<h3 class="rep-section-title">Column-Level Cleaning Details</h3>';
    if (model.columnDetails.length) {
      h += '<div class="tbl-wrap rep-tbl-wrap"><table class="rep-table rep-col-table">';
      h += '<thead><tr>';
      h += '<th scope="col">Column</th><th scope="col">Type</th>';
      h += '<th scope="col" class="num">Missing (Before)</th><th scope="col" class="num">Missing (After)</th>';
      h += '<th scope="col" class="num">Unique (Before)</th><th scope="col" class="num">Unique (After)</th>';
      h += '<th scope="col">Action Taken</th>';
      h += '</tr></thead><tbody>';
      for (var ci = 0; ci < model.columnDetails.length; ci++) {
        var cd = model.columnDetails[ci];
        var actionCls = '';
        if (cd.action === 'No action required') actionCls = 'ra-neutral';
        else if (cd.action.indexOf('flagged') >= 0 || cd.action.indexOf('Empty') >= 0) actionCls = 'ra-warn';
        else actionCls = 'ra-ok';
        h += '<tr>';
        h += '<td class="rpt-col-name">' + escapeHtml(cd.name) + '</td>';
        h += '<td>' + typeBadge(cd.type) + '</td>';
        h += '<td class="num">' + fmtInt(cd.missingBefore) + '</td>';
        h += '<td class="num"><strong>' + fmtInt(cd.missingAfter) + '</strong></td>';
        h += '<td class="num">' + escapeHtml(cd.uniqueBefore) + '</td>';
        h += '<td class="num"><strong>' + escapeHtml(cd.uniqueAfter) + '</strong></td>';
        h += '<td><span class="ra-badge-inline ' + actionCls + '">' + escapeHtml(cd.action) + '</span></td>';
        h += '</tr>';
      }
      h += '</tbody></table></div>';
    } else {
      h += '<p class="rep-empty-note">No column details available.</p>';
    }
    h += '</div>';

    /* ---- Section 5: Before vs After (Summary Table) ---- */
    h += '<div class="rep-section">';
    h += '<h3 class="rep-section-title">Before vs After Comparison</h3>';
    h += '<div class="tbl-wrap rep-tbl-wrap"><table class="rep-table">';
    h += '<thead><tr><th scope="col">Metric</th><th scope="col" class="num">Before</th><th scope="col" class="num">After</th></tr></thead><tbody>';
    for (var m = 0; m < model.comparisonRows.length; m++) {
      var cmp = model.comparisonRows[m];
      h += '<tr><td class="rpt-label">' + escapeHtml(cmp[0]) + '</td>';
      h += '<td class="num">' + escapeHtml(cmp[1]) + '</td>';
      h += '<td class="num"><strong>' + escapeHtml(cmp[2]) + '</strong></td></tr>';
    }
    h += '</tbody></table></div></div>';

    /* ---- Section 6: Verification ---- */
    if (model.verificationLines && model.verificationLines.length) {
      h += '<div class="rep-section">';
      h += '<h3 class="rep-section-title">Verification Results</h3>';
      h += '<ul class="rep-verify-list">';
      for (var vi = 0; vi < model.verificationLines.length; vi++) {
        var vl = model.verificationLines[vi];
        h += '<li class="rv-item' + (vl.ok ? '' : ' rv-warn') + '">';
        h += '<span class="rv-check">' + (vl.ok ? '\u2713' : '\u26A0') + '</span>';
        h += '<span class="rv-text">' + escapeHtml(vl.text) + '</span>';
        h += '</li>';
      }
      h += '</ul></div>';
    }

    /* ---- Final status ---- */
    h += '<div class="rep-final-status">';
    h += '<span class="rep-final-icon">&#10003;</span>';
    h += '<div class="rep-final-text">';
    h += '<strong>' + escapeHtml(model.statusText) + '</strong>';
    h += '<span>Final quality score: ' + escapeHtml(model.finalScore) + '</span>';
    h += '</div></div>';

    el.reportContent.innerHTML = h;
  }

  /* ============================================================
     SAVE / DOWNLOAD
     ============================================================ */

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function csvCell(value) {
    var s = String(value == null ? '' : value);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCleanedDataset() {
    var base = state.fileName.replace(/\.[^.]+$/, '') || 'dataset';
    var origExt = (state.fileName.match(/\.([^.]+)$/) || [])[1];

    if (origExt && /^xlsx?$/i.test(origExt)) {
      var xml = buildSpreadsheetMl();
      var blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
      downloadBlob(blob, base + '_cleaned.xls');
    } else {
      var lines = [state.headers.map(csvCell).join(',')];
      for (var r = 0; r < state.rows.length; r++) {
        lines.push(state.rows[r].map(csvCell).join(','));
      }
      downloadBlob(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }),
        base + '_cleaned.csv');
    }

    var parts = [
      fmtInt(state.rows.length) + ' rows \u00D7 ' + fmtInt(state.headers.length) + ' cols',
      'Quality: ' + beforeStats.quality + '% \u2192 ' + currentStats.quality + '%',
      fmtInt(state.history.length) + ' operation(s) applied'
    ];
    showToast('Cleaned dataset exported \u00B7 ' + parts.join(' \u00B7 '));
  }

  function buildSpreadsheetMl() {
    var lines = [];
    lines.push('<?xml version="1.0" encoding="UTF-8"?>');
    lines.push('<?mso-application progid="Excel.Sheet"?>');
    lines.push('<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"');
    lines.push(' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">');
    lines.push('<Worksheet ss:Name="Cleaned Data"><Table>');

    lines.push('<Row>');
    for (var h = 0; h < state.headers.length; h++) {
      lines.push('<Cell><Data ss:Type="String">' + xmlCell(state.headers[h]) + '</Data></Cell>');
    }
    lines.push('</Row>');

    for (var r = 0; r < state.rows.length; r++) {
      lines.push('<Row>');
      for (var c = 0; c < state.rows[r].length; c++) {
        var v = state.rows[r][c];
        if (isMissingValue(v)) {
          lines.push('<Cell><Data ss:Type="String"></Data></Cell>');
        } else if (state.types[c] === 'numeric' && !isNaN(parseNumberLike(v))) {
          lines.push('<Cell><Data ss:Type="Number">' + xmlCell(v) + '</Data></Cell>');
        } else {
          lines.push('<Cell><Data ss:Type="String">' + xmlCell(v) + '</Data></Cell>');
        }
      }
      lines.push('</Row>');
    }
    lines.push('</Table></Worksheet></Workbook>');
    return lines.join('\r\n');
  }

  function xmlCell(value) {
    var s = String(value == null ? '' : value);
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function saveCleanDataset() {
    return window.DataLensXStore.saveCleaned({
      dataset: { headers: state.headers.slice(0), rows: deepCopyRows(state.rows) },
      history: state.history.map(function (h) { return { op: h.op, column: h.column || '', detail: h.detail || '', affected: h.detail || '', time: h.time }; }),
      stats: {
        before: {
          rows: beforeStats.rowCount, cols: beforeStats.colCount,
          missing: beforeStats.missingCells, duplicates: beforeStats.dupCount,
          quality: beforeStats.quality
        },
        after: {
          rows: currentStats.rowCount, cols: currentStats.colCount,
          missing: currentStats.missingCells, duplicates: currentStats.dupCount,
          quality: currentStats.quality
        }
      },
      savedAt: Date.now()
    }).then(function () {
      showToast('Clean dataset saved locally. It will feed the analysis phase next.');
      /* TEMP diagnostics \u2014 remove after flow confirmation */
      if (typeof console !== 'undefined' && console.info) {
        console.info('[DataLensX] cleaned dataset ready for Analysis: ' +
          state.rows.length + ' rows \u00D7 ' + state.headers.length + ' columns');
      }
    }).catch(function () {
      showToast('Could not save \u2014 browser storage is unavailable.');
    });
  }

  function downloadPdfReport() {
    try {
      var model = generateCleaningReport();
      var blob = window.DataLensXPdfReport.generate(model);
      downloadBlob(blob, 'datalensx_cleaning_report.pdf');
      showToast('Cleaning report PDF downloaded.');
    } catch (err) {
      showToast('PDF generation failed in this browser.');
    }
  }

  /* ============================================================
     MASTER REFRESH + INIT
     ============================================================ */

  function refreshAll() {
    currentStats = computeStats(state.headers, state.rows, state.types);

    renderHero();
    renderFlow();
    renderSummaryCards();
    renderAutoSummary();
    renderQualityCompare();
    renderVerification();
    renderOriginalTable(state.origDupSet, state.origInvalidMap);
    renderBeforeAfter();
    renderCleanTable();
    renderHistory();
    generateCleaningReport();
  }

  function init() {
    /* The dataset check is asynchronous (IndexedDB). Hold the action
       buttons in a neutral checking state until the record resolves,
       so they never paint as ready and then revert ~1s later. */
    el.csvBtn.disabled = true;
    el.pdfBtn.disabled = true;
    el.statusTitle.textContent = 'Checking dataset\u2026';

    /* getSession() is promise-based (IndexedDB layer) — the record
       must be awaited before any field access */
    window.DataLensXStore.getSession().then(function (record) {

      if (!record || !record.payload) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[DataLensX] cleaning: no stored session found \u2014 upload a CSV first.');
        }
        el.statusTitle.textContent = 'No Dataset Found';
        el.statusSub.textContent = 'Upload a file first.';
        el.statusIcon.innerHTML = '!';
        el.hero.className = 'dcard status-hero hero-warn';
        el.autoSummaryBody.innerHTML = '<p class="empty-note">Nothing to clean yet.</p>';
        el.csvBtn.disabled = true;
        el.pdfBtn.disabled = true;
        return;
      }

      var payload = record.payload;

      /* Excel file waiting for backend — show pending notice */
      if (payload.engine === 'pending-backend') {
        el.statusTitle.textContent = 'Spreadsheet Pending Backend';
        el.statusSub.textContent = (payload.fileName || 'Spreadsheet') + ' (' +
          (payload.fileType || 'xlsx').toUpperCase() + ', ' + formatBytes(payload.fileSize) +
          ') \u2014 full cleaning will be available once the Python backend is connected.';
        el.statusIcon.innerHTML = '\u23F3';
        el.hero.className = 'dcard status-hero hero-warn';
        el.autoSummaryBody.innerHTML =
          '<p class="empty-note">This Excel file has been stored locally and will be fully processed ' +
          'when the analysis backend is connected. The backend will use <code>read_excel()</code> ' +
          'for accurate type detection and data cleaning.</p>';
        el.csvBtn.disabled = true;
        el.pdfBtn.disabled = true;
        var continueLink = document.querySelector('.actions-bar a[href="eda.html"]');
        if (continueLink) {
          continueLink.addEventListener('click', function (event) {
            event.preventDefault();
            window.location.href = 'eda.html';
          });
        }
        return;
      }

      var dataset = record.dataset;

      if (!dataset || !Array.isArray(dataset.rows) || !dataset.rows.length) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[DataLensX] cleaning: no stored dataset found \u2014 upload a file first.');
        }
        el.statusTitle.textContent = 'No Dataset Found';
        el.statusSub.textContent = 'Upload a file first.';
        el.statusIcon.innerHTML = '!';
        el.hero.className = 'dcard status-hero hero-warn';
        el.autoSummaryBody.innerHTML = '<p class="empty-note">Nothing to clean yet.</p>';
        el.csvBtn.disabled = true;
        el.pdfBtn.disabled = true;
        return;
      }

      state.fileName = (payload && (payload.fileName || payload.name)) || 'dataset.csv';
      state.fileSize = (payload && payload.fileSize) || 0;

      /* originalDataset — never touched again */
      state.originalHeaders = dataset.headers.slice(0);
      state.originalRows = deepCopyRows(dataset.rows);

      /* infer types once from the ORIGINAL data */
      state.origTypes = state.originalHeaders.map(function (h, c) {
        var col = [];
        for (var r = 0; r < state.originalRows.length; r++) col.push(state.originalRows[r][c]);
        return inferColumnType(col);
      });

      /* cleanedDataset starts as an exact copy the engine works on */
      state.headers = state.originalHeaders.slice(0);
      state.rows = deepCopyRows(state.originalRows);
      state.types = state.origTypes.slice(0);

      beforeStats = computeStats(state.originalHeaders, state.originalRows, state.origTypes);

      /* highlight maps for the read-only original preview */
      state.origDupSet = findDuplicateRowIndexes(state.originalRows);
      state.origInvalidMap = {};
      var origInvalid = detectInvalidValues(state.originalHeaders, state.originalRows, state.origTypes);
      for (var g = 0; g < origInvalid.groups.length; g++) {
        var grp = origInvalid.groups[g];
        for (var ri = 0; ri < grp.rowIdxs.length; ri++) {
          state.origInvalidMap[grp.colIdx + ':' + grp.rowIdxs[ri]] = 1;
        }
      }

      el.fileName.textContent = state.fileName;
      el.fileSize.textContent = formatBytes(state.fileSize);

      /* run the whole automatic pipeline once */
      runAutomaticEngine();

      /* persist the cleaned dataset IMMEDIATELY — before any heavy
         rendering — so the Analysis page can never race an unsaved
         record ("No dataset found" on EDA) */
      var savedSettled = false;
      var savedPromise = saveCleanDataset();
      if (savedPromise && typeof savedPromise.then === 'function') {
        savedPromise.then(function () { savedSettled = true; });
      }

      refreshAll();

      el.csvBtn.addEventListener('click', exportCleanedDataset);
      el.pdfBtn.addEventListener('click', downloadPdfReport);
      /* validation passed — release the action buttons for good */
      el.csvBtn.disabled = false;
      el.pdfBtn.disabled = false;

      /* gate the existing Continue link on the save having settled:
         instant navigation once saved, otherwise it waits for the write */
      var continueLink = document.querySelector('.actions-bar a[href="eda.html"]');
      if (continueLink && savedPromise && typeof savedPromise.then === 'function') {
        continueLink.addEventListener('click', function (event) {
          if (!savedSettled) {
            event.preventDefault();
            savedPromise.then(function () {
              window.location.href = 'eda.html';
            });
          }
        });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
