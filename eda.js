/* ============================================================
   DataLensX — eda.js  (PHASE 4A: INTELLIGENT ANALYSIS ENGINE)
   ------------------------------------------------------------
   Loads the CLEANED dataset produced by Phase 3 (read-only)
   and automatically decides what is worth analyzing:

     - dataset profiling (types, cardinality, missingness)
     - numeric statistics (count/mean/median/min/max/range/
       std dev/variance/Q1/Q3/IQR/mode/skewness)
     - categorical frequencies and shares
     - date ranges and granularity
     - Pearson correlation relationships (numeric pairs)
     - categorical vs numeric group comparisons
     - date vs numeric time trends with auto granularity
     - IQR outlier findings (report-only, never removed)
     - ranked analysis recommendations with priority scores
     - executive summary + insight candidates

   Everything is computed from the actual dataset — nothing is
   hardcoded, nothing requires user commands. Charts themselves
   arrive in Phase 4B; this phase prepares the data for them.
   ============================================================ */

(function () {
  'use strict';

  /* ============================================================
     GENERIC HELPERS
     ============================================================ */

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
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

  function fmtPct(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return '0.0%';
    return value.toFixed(1) + '%';
  }

  /* Stage guard: an optional analysis step that fails is SKIPPED, not fatal.
     Logs the stage name + stack so the exact failing function is identifiable. */
  function stageGuard(name, fn) {
    try {
      return fn();
    } catch (err) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[DataLensX] analysis stage "' + name + '" failed \u2014 skipping it.', err);
      }
      return undefined;
    }
  }

  /* ============================================================
     VALUE CLASSIFICATION (mirrors proven Phase 3 primitives)
     ============================================================ */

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

  function parseDateTs(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s || !isDateLike(s)) return NaN;
    var t = Date.parse(s);
    return isNaN(t) ? NaN : t;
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

  /* Classify every column from the actual values */
  function classifyColumns(headers, rows) {
    var types = [];
    for (var c = 0; c < headers.length; c++) {
      var saw = false, allBool = true, allNum = true, allDate = true;
      for (var r = 0; r < rows.length; r++) {
        var v = rows[r][c];
        if (isMissingValue(v)) continue;
        saw = true;
        if (!isBooleanToken(v)) allBool = false;
        if (isNaN(parseNumberLike(v))) allNum = false;
        if (!isDateLike(v)) allDate = false;
        if (!allBool && !allNum && !allDate) break;
      }
      if (!saw) types.push('unknown');
      else if (allBool) types.push('boolean');
      else if (allNum) types.push('numeric');
      else if (allDate) types.push('date');
      else types.push('text');
    }
    return types;
  }

  /* ============================================================
     NUMERIC STATISTICS
     ============================================================ */

  function quartile(sorted, q) {
    var pos = (sorted.length - 1) * q;
    var base = Math.floor(pos);
    var rest = pos - base;
    if (base + 1 < sorted.length) {
      return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
    }
    return sorted[base];
  }

  /* Full descriptive block for one column's valid numbers */
  function numericStats(values) {
    var n = values.length;
    if (!n) return null;

    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var min = sorted[0];
    var max = sorted[n - 1];

    var sum = 0;
    for (var i = 0; i < n; i++) sum += values[i];
    var mean = sum / n;

    var mid = Math.floor(n / 2);
    var median = n % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

    var sqDiff = 0;
    for (i = 0; i < n; i++) {
      var d = values[i] - mean;
      sqDiff += d * d;
    }
    var variance = sqDiff / n;
    var stdDev = Math.sqrt(variance);

    var q1 = quartile(sorted, 0.25);
    var q3 = quartile(sorted, 0.75);
    var iqr = q3 - q1;

    /* mode — only meaningful when a value actually repeats */
    var freq = {};
    var modeVal = null, modeCount = 0;
    for (i = 0; i < n; i++) {
      var k = String(values[i]);
      freq[k] = (freq[k] || 0) + 1;
      if (freq[k] > modeCount) { modeCount = freq[k]; modeVal = values[i]; }
    }
    var hasMeaningfulMode = modeCount >= 2;

    /* skewness (population moment coefficient) */
    var m2 = variance;
    var m3 = 0;
    for (i = 0; i < n; i++) {
      d = values[i] - mean;
      m3 += d * d * d;
    }
    m3 /= n;
    var skewness = m2 > 0 ? m3 / Math.pow(m2, 1.5) : 0;

    return {
      count: n,
      min: min,
      max: max,
      range: max - min,
      mean: mean,
      median: median,
      variance: variance,
      stdDev: stdDev,
      q1: q1,
      q3: q3,
      iqr: iqr,
      mode: hasMeaningfulMode ? modeVal : null,
      modeCount: hasMeaningfulMode ? modeCount : 0,
      skewness: skewness
    };
  }

  /* Pearson correlation over jointly-valid row pairs */
  function pearson(pairs) {
    var n = pairs.length;
    if (n < 3) return NaN;

    var sumA = 0, sumB = 0;
    for (var i = 0; i < n; i++) {
      sumA += pairs[i][0];
      sumB += pairs[i][1];
    }
    var meanA = sumA / n;
    var meanB = sumB / n;

    var cov = 0, varA = 0, varB = 0;
    for (i = 0; i < n; i++) {
      var da = pairs[i][0] - meanA;
      var dbv = pairs[i][1] - meanB;
      cov += da * dbv;
      varA += da * da;
      varB += dbv * dbv;
    }
    if (varA <= 0 || varB <= 0) return NaN;
    return cov / Math.sqrt(varA * varB);
  }

  function correlationStrength(absR) {
    if (absR >= 0.8) return 'very strong';
    if (absR >= 0.6) return 'strong';
    if (absR >= 0.4) return 'moderate';
    if (absR >= 0.2) return 'weak';
    return 'very weak';
  }

  /* ============================================================
     DATASET PROFILING
     ============================================================ */

  function cardinalityLabel(unique, rows, topShare) {
    if (unique <= 1) return 'constant';
    if (rows >= 15 && topShare >= 0.98) return 'near-constant';
    if (unique <= 10) return 'low';
    if (unique <= 30) return 'medium';
    return 'high';
  }

  function profileColumns(headers, rows, types) {
    var profiles = [];
    var counts = { numeric: 0, categorical: 0, date: 0, boolean: 0, constant: 0 };

    for (var c = 0; c < headers.length; c++) {
      var type = types[c];
      var missing = 0;
      var uniqMap = {};
      var uniqCount = 0;
      var nums = [];
      var dateTs = [];
      var catFreq = {};
      var topShare = 0;
      var topLabel = '';
      var leastLabel = '';
      var leastCount = Infinity;

      for (var r = 0; r < rows.length; r++) {
        var v = rows[r][c];
        if (isMissingValue(v)) { missing++; continue; }
        var key = String(v).trim();
        if (!Object.prototype.hasOwnProperty.call(uniqMap, key)) {
          uniqMap[key] = 1;
          uniqCount++;
        }
        if (type === 'numeric') {
          var n = parseNumberLike(v);
          if (!isNaN(n)) nums.push(n);
        } else if (type === 'date') {
          var ts = parseDateTs(v);
          if (!isNaN(ts)) dateTs.push(ts);
        }
        if (type === 'text' || type === 'boolean' || type === 'unknown') {
          catFreq[key] = (catFreq[key] || 0) + 1;
        }
      }

      var prof = {
        idx: c,
        name: headers[c],
        type: type,
        missing: missing,
        missingPct: rows.length ? (missing / rows.length) * 100 : 0,
        unique: uniqCount,
        cardinality: '',
        notes: []
      };
      /* top/least share computed from the frequency map when categorical */
      if (type === 'text' || type === 'boolean' || type === 'unknown') {
        var k;
        for (k in catFreq) {
          if (Object.prototype.hasOwnProperty.call(catFreq, k)) {
            if (catFreq[k] > topShare) { topShare = catFreq[k]; topLabel = k; }
            if (catFreq[k] < leastCount) { leastCount = catFreq[k]; leastLabel = k; }
          }
        }
      }

      var nonMissing = rows.length - missing;
      prof.cardinality = cardinalityLabel(uniqCount, Math.max(nonMissing, 1),
        nonMissing ? topShare / nonMissing : 0);

      if (type === 'numeric' && nums.length) {
        var st = numericStats(nums);
        prof.stats = st;
        prof.outliers = outlierBlock(nums, st);
        if (st.mode !== null) prof.modeLabel = fmtNum(st.mode) + ' \u00D7' + st.modeCount;
      } else if (type === 'date' && dateTs.length) {
        dateTs.sort(function (a, b) { return a - b; });
        var dmin = new Date(dateTs[0]);
        var dmax = new Date(dateTs[dateTs.length - 1]);
        prof.earliest = dmax.getFullYear() >= dmin.getFullYear() ? dmin : dmax;
        prof.dateMin = dateTs[0];
        prof.dateMax = dateTs[dateTs.length - 1];
        prof.dateUnique = uniqCount;
        prof.dateRangeDays = (dateTs[dateTs.length - 1] - dateTs[0]) / 86400000;
        prof.dateGranularity = suggestDateGranularity(prof.dateRangeDays, rows.length);
      } else if (type === 'text' || type === 'boolean' || type === 'unknown') {
        var valid = uniqCount && nonMissing ? topShare / nonMissing : 0;
        prof.topCategory = uniqCount ? { label: topLabel, count: topShare, pct: valid * 100 } : null;
        prof.leastCategory = uniqCount && leastCount < Infinity
          ? { label: leastLabel, count: leastCount, pct: nonMissing ? (leastCount / nonMissing) * 100 : 0 }
          : null;
      }

      if (prof.cardinality === 'constant') {
        counts.constant++;
        prof.notes.push('constant values');
      }
      if (missing > 0) prof.notes.push(fmtInt(missing) + ' missing');

      profiles.push(prof);
    }

    for (var p = 0; p < profiles.length; p++) {
      var t = profiles[p].type;
      if (t === 'numeric') counts.numeric++;
      else if (t === 'date') counts.date++;
      else if (t === 'boolean') counts.boolean++;
      else counts.categorical++;
    }

    return { columns: profiles, counts: counts };
  }

  /* STEP 11 — IQR outlier block, counted from actual column values */
  function outlierBlock(values, st) {
    var lower = st.q1 - 1.5 * st.iqr;
    var upper = st.q3 + 1.5 * st.iqr;
    var count = 0;
    for (var i = 0; i < values.length; i++) {
      if (values[i] < lower || values[i] > upper) count++;
    }
    return {
      q1: st.q1, q3: st.q3, iqr: st.iqr,
      lower: lower, upper: upper,
      count: count,
      pct: values.length ? (count / values.length) * 100 : 0
    };
  }

  /* ============================================================
     RELATIONSHIPS — numeric vs numeric (Pearson)
     ============================================================ */

  function detectRelationships(headers, rows, types) {
    var numCols = [];
    for (var c = 0; c < headers.length; c++) {
      if (types[c] !== 'numeric') continue;
      var vals = [];
      for (var r = 0; r < rows.length; r++) {
        if (isMissingValue(rows[r][c])) continue;
        var n = parseNumberLike(rows[r][c]);
        if (!isNaN(n)) vals.push(n);
      }
      var st = numericStats(vals);
      if (st && st.variance > 0) numCols.push({ idx: c, name: headers[c], st: st });
    }

    var results = [];
    for (var i = 0; i < numCols.length; i++) {
      for (var j = i + 1; j < numCols.length; j++) {
        var pairs = [];
        for (r = 0; r < rows.length; r++) {
          var a = parseNumberLike(rows[r][numCols[i].idx]);
          var b = parseNumberLike(rows[r][numCols[j].idx]);
          if (!isNaN(a) && !isNaN(b)) pairs.push([a, b]);
        }
        var corr = pearson(pairs);
        if (Number.isNaN(corr)) continue;

        var absR = Math.abs(corr);
        results.push({
          varA: numCols[i].name,
          varB: numCols[j].name,
          r: corr,
          absR: absR,
          n: pairs.length,
          direction: corr >= 0 ? 'positive' : 'negative',
          strength: correlationStrength(absR),
          usable: absR >= 0.4,
          interpretation: numCols[i].name + ' and ' + numCols[j].name +
            ' show a ' + correlationStrength(absR) + ' ' + (corr >= 0 ? 'positive' : 'negative') +
            ' relationship.'
        });
      }
    }

    results.sort(function (x, y) { return y.absR - x.absR; });
    return results.slice(0, 12); /* keep the most meaningful pairs */
  }

  /* ============================================================
     GROUP COMPARISONS — categorical + numeric
     ============================================================ */

  function detectGroupComparisons(headers, rows, types) {
    var catCols = [];
    var numCols = [];
    for (var c = 0; c < headers.length; c++) {
      if (types[c] === 'text' || types[c] === 'boolean') {
        var uniq = {};
        for (var r = 0; r < rows.length; r++) {
          if (!isMissingValue(rows[r][c])) uniq[String(rows[r][c]).trim()] = 1;
        }
        var g = Object.keys(uniq).length;
        if (g >= 2 && g <= 8) catCols.push({ idx: c, name: headers[c], groups: g });
      } else if (types[c] === 'numeric') {
        numCols.push(c);
      }
    }

    var comparisons = [];
    for (var ci = 0; ci < catCols.length; ci++) {
      for (var ni = 0; ni < numCols.length; ni++) {
        var colIdx = numCols[ni];

        /* overall std for effect-size normalization */
        var allVals = [];
        for (r = 0; r < rows.length; r++) {
          if (isMissingValue(rows[r][colIdx])) continue;
          var nv = parseNumberLike(rows[r][colIdx]);
          if (!isNaN(nv)) allVals.push(nv);
        }
        var overall = numericStats(allVals);
        if (!overall || overall.stdDev <= 0) continue;

        var buckets = {};
        var order = [];
        for (r = 0; r < rows.length; r++) {
          if (isMissingValue(rows[r][catCols[ci].idx]) || isMissingValue(rows[r][colIdx])) continue;
          var label = String(rows[r][catCols[ci].idx]).trim();
          var num = parseNumberLike(rows[r][colIdx]);
          if (isNaN(num)) continue;
          if (!Object.prototype.hasOwnProperty.call(buckets, label)) {
            buckets[label] = { label: label, sum: 0, count: 0, min: Infinity, max: -Infinity, values: [] };
            order.push(label);
          }
          var bk = buckets[label];
          bk.sum += num;
          bk.count++;
          bk.values.push(num);
          if (num < bk.min) bk.min = num;
          if (num > bk.max) bk.max = num;
        }

        var groups = [];
        var minGroupN = Infinity;
        var minMean = Infinity, maxMean = -Infinity;
        for (i = 0; i < order.length; i++) {
          var gb = buckets[order[i]];
          var mean = gb.sum / gb.count;
          var sortedVals = gb.values.slice().sort(function (a, b) { return a - b; });
          groups.push({
            label: gb.label,
            count: gb.count,
            mean: mean,
            median: quartile(sortedVals, 0.5),
            min: gb.min,
            max: gb.max
          });
          if (gb.count < minGroupN) minGroupN = gb.count;
          if (mean < minMean) minMean = mean;
          if (mean > maxMean) maxMean = mean;
        }

        if (groups.length < 2 || groups.length > 8 || minGroupN < 3) continue;

        var effect = (maxMean - minMean) / overall.stdDev;
        if (!(effect >= 0.4)) continue; /* not a meaningful comparison */

        groups.sort(function (a, b) { return b.mean - a.mean; });
        comparisons.push({
          varCat: catCols[ci].name,
          varNum: headers[colIdx],
          groupCount: groups.length,
          groups: groups,
          effect: effect,
          meaningful: true,
          interpretation: 'Average ' + headers[colIdx] + ' differs across ' + catCols[ci].name +
            ' (highest: ' + groups[0].label + ', lowest: ' + groups[groups.length - 1].label + ').'
        });
      }
    }

    comparisons.sort(function (a, b) { return b.effect - a.effect; });
    return comparisons.slice(0, 10);
  }

  /* ============================================================
     TRENDS — date + numeric with automatic granularity
     ============================================================ */

  function suggestDateGranularity(rangeDays, rowCount) {
    if (!(rangeDays > 0)) return 'day';
    if (rangeDays <= 62) return 'day';
    if (rangeDays <= 210) return 'week';
    if (rangeDays <= 1095) return 'month';
    if (rangeDays <= 2190) return 'quarter';
    return 'year';
  }

  function bucketKeyFor(ts, granularity) {
    var d = new Date(ts);
    var y = d.getFullYear();
    var m = d.getMonth();
    if (granularity === 'year') return { key: String(y), ts: Date.UTC(y, 0, 1), label: String(y) };
    if (granularity === 'quarter') {
      var q = Math.floor(m / 3);
      return { key: y + '-Q' + (q + 1), ts: Date.UTC(y, q * 3, 1), label: y + ' Q' + (q + 1) };
    }
    if (granularity === 'month') {
      return { key: y + '-' + ('0' + (m + 1)).slice(-2), ts: Date.UTC(y, m, 1), label: y + '-' + ('0' + (m + 1)).slice(-2) };
    }
    if (granularity === 'week') {
      var wd = (d.getDay() + 6) % 7; /* Monday=0 */
      var monday = ts - wd * 86400000;
      var md = new Date(monday);
      return { key: 'w' + monday, ts: monday, label: md.toISOString().slice(0, 10) };
    }
    return { key: d.toISOString().slice(0, 10), ts: Date.UTC(y, m, d.getDate()), label: d.toISOString().slice(0, 10) };
  }

  function linearSlopeSweep(values) {
    var n = values.length;
    if (n < 2) return 0;
    var sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
    for (var i = 0; i < n; i++) {
      sumX += i;
      sumY += values[i];
      sumXY += i * values[i];
      sumXX += i * i;
    }
    var denom = n * sumXX - sumX * sumX;
    if (denom === 0) return 0;
    return (n * sumXY - sumX * sumY) / denom;
  }

  function detectTrends(headers, rows, types) {
    var dateCols = [];
    var numCols = [];
    for (var c = 0; c < headers.length; c++) {
      if (types[c] === 'date') dateCols.push({ idx: c, name: headers[c] });
      else if (types[c] === 'numeric') numCols.push(c);
    }
    if (!dateCols.length || !numCols.length) return [];

    /* use the first reliable date column */
    var dateCol = dateCols[0];
    var trends = [];

    for (var ni = 0; ni < numCols.length; ni++) {
      var colIdx = numCols[ni];

      /* range first, to choose granularity from actual data */
      var tMin = Infinity, tMax = -Infinity;
      for (var r = 0; r < rows.length; r++) {
        var ts = parseDateTs(rows[r][dateCol.idx]);
        if (isNaN(ts) || isMissingValue(rows[r][colIdx])) continue;
        if (ts < tMin) tMin = ts;
        if (ts > tMax) tMax = ts;
      }
      if (!(tMax >= tMin)) continue;

      var rangeDays = (tMax - tMin) / 86400000;
      var granularity = suggestDateGranularity(rangeDays, rows.length);

      var acc = {};
      var order = [];
      for (r = 0; r < rows.length; r++) {
        ts = parseDateTs(rows[r][dateCol.idx]);
        if (isNaN(ts) || isMissingValue(rows[r][colIdx])) continue;
        var num = parseNumberLike(rows[r][colIdx]);
        if (isNaN(num)) continue;
        var bk = bucketKeyFor(ts, granularity);
        if (!Object.prototype.hasOwnProperty.call(acc, bk.key)) {
          acc[bk.key] = { ts: bk.ts, label: bk.label, sum: 0, count: 0 };
          order.push(bk.key);
        }
        acc[bk.key].sum += num;
        acc[bk.key].count++;
      }

      if (order.length < 4) continue; /* not enough points for a trend */

      order.sort(function (a, b) { return acc[a].ts - acc[b].ts; });
      var points = [];
      for (i = 0; i < order.length; i++) {
        var cell = acc[order[i]];
        points.push({ label: cell.label, value: cell.sum / cell.count, count: cell.count });
      }

      var slope = linearSlopeSweep(points.map(function (p) { return p.value; }));
      var first = points[0].value;
      var last = points[points.length - 1].value;
      var changePct = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : 0;

      var meanLevel = 0;
      for (i = 0; i < points.length; i++) meanLevel += points[i].value;
      meanLevel /= points.length;
      var relSlope = meanLevel !== 0 ? slope / Math.abs(meanLevel) : slope;

      var direction;
      if (Math.abs(relSlope) < 0.01 && Math.abs(changePct) < 5) direction = 'stable';
      else direction = changePct >= 0 ? 'increasing' : 'decreasing';

      trends.push({
        dateCol: dateCol.name,
        numCol: headers[colIdx],
        granularity: granularity,
        rangeDays: rangeDays,
        points: points,
        direction: direction,
        changePct: changePct,
        nPoints: points.length,
        meaningful: direction !== 'stable',
        interpretation: headers[colIdx] + ' shows ' +
          (direction === 'increasing' ? 'an increasing'
            : direction === 'decreasing' ? 'a decreasing' : 'a stable') +
          ' trend across ' + points.length + ' ' + granularity + ' buckets (' +
          (changePct >= 0 ? '+' : '') + changePct.toFixed(1) + '% first to last).'
      });
    }

    trends.sort(function (a, b) { return Math.abs(b.changePct) - Math.abs(a.changePct); });
    return trends.slice(0, 6);
  }

  /* ============================================================
     DISTRIBUTIONS — shape traits from skewness
     ============================================================ */

  function describeShape(skewness) {
    var absSk = Math.abs(skewness);
    if (absSk < 0.5) return 'roughly symmetric';
    if (skewness > 0) {
      return absSk >= 1 ? 'strongly right-skewed (long tail toward high values)'
                        : 'moderately right-skewed';
    }
    return absSk >= 1 ? 'strongly left-skewed (long tail toward low values)'
                      : 'moderately left-skewed';
  }

  /* ============================================================
     RECOMMENDATION ENGINE — ranked automatically
     ============================================================ */

  function buildRecommendations(a) {
    var recs = [];
    var i;

    /* 1. Correlation-driven */
    for (i = 0; i < a.relationships.length; i++) {
      var rel = a.relationships[i];
      if (!rel.usable) continue;
      recs.push({
        id: 'corr-' + i,
        type: 'Correlation',
        title: rel.varA + ' \u00D7 ' + rel.varB,
        reason: rel.interpretation,
        priority: Math.round(60 + rel.absR * 40),
        detail: 'Scatter plot with trend line'
      });
      if (recs.length >= 12) break;
    }

    /* 2. Time-trend driven */
    for (i = 0; i < a.trends.length && recs.length < 14; i++) {
      var tr = a.trends[i];
      if (!tr.meaningful) continue;
      recs.push({
        id: 'trend-' + i,
        type: 'Time Trend',
        title: tr.numCol + ' over ' + tr.dateCol,
        reason: tr.interpretation,
        priority: Math.round(55 + Math.min(35, Math.abs(tr.changePct))),
        detail: 'Line chart, aggregated by ' + tr.granularity
      });
    }

    /* 3. Group-comparison driven */
    for (i = 0; i < a.groupComparisons.length && recs.length < 18; i++) {
      var gc = a.groupComparisons[i];
      if (!gc.meaningful) continue;
      recs.push({
        id: 'group-' + i,
        type: 'Group Comparison',
        title: gc.varNum + ' by ' + gc.varCat,
        reason: gc.interpretation,
        priority: Math.round(50 + Math.min(40, gc.effect * 25)),
        detail: 'Bar chart of group averages'
      });
    }

    /* 4. Outlier findings */
    for (i = 0; i < a.profile.columns.length && recs.length < 22; i++) {
      var col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.outliers || col.outliers.count <= 0) continue;
      recs.push({
        id: 'outl-' + i,
        type: 'Outlier Check',
        title: col.name,
        reason: fmtInt(col.outliers.count) + ' potential outliers (' +
          fmtPct(col.outliers.pct) + ') fall outside the IQR fences.',
        priority: Math.round(30 + Math.min(20, col.outliers.pct)),
        detail: 'Box plot / histogram'
      });
    }

    /* 5. Distribution traits */
    for (i = 0; i < a.profile.columns.length && recs.length < 26; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.stats) continue;
      var st = col.stats;
      if (st.count < 10 || !(st.variance > 0) || col.unique < 5) continue;
      var hasOutl = col.outliers && col.outliers.count > 0;
      recs.push({
        id: 'dist-' + i,
        type: 'Distribution',
        title: col.name,
        reason: describeShape(st.skewness) + '; mean ' + fmtNum(st.mean) +
          ', median ' + fmtNum(st.median) + '.',
        priority: Math.round(25 + Math.min(15, Math.abs(st.skewness) * 8)) + (hasOutl ? 5 : 0),
        detail: 'Histogram with density curve'
      });
    }

    /* 6. Category frequency */
    for (i = 0; i < a.profile.columns.length && recs.length < 30; i++) {
      col = a.profile.columns[i];
      if ((col.type !== 'text' && col.type !== 'boolean') ||
          (col.cardinality !== 'low' && col.cardinality !== 'medium')) continue;
      if (!col.topCategory || a.meta.rows < 5) continue;
      var domBonus = col.topCategory.pct > 60 ? 12 : 0;
      var fewBonus = col.unique <= 6 ? 6 : 0;
      recs.push({
        id: 'freq-' + i,
        type: 'Frequency',
        title: col.name,
        reason: '"' + col.topCategory.label + '" dominates with ' +
          fmtPct(col.topCategory.pct) + ' of entries.',
        priority: 20 + domBonus + fewBonus,
        detail: 'Bar chart of category counts'
      });
    }

    recs.sort(function (x, y) { return y.priority - x.priority; });
    return recs.slice(0, 12);
  }

  /* ============================================================
     INSIGHTS — grounded strictly in computed results
     ============================================================ */

  function buildInsights(a) {
    var items = [];
    var i, col;

    var strongRel = null;
    for (i = 0; i < a.relationships.length; i++) {
      if (a.relationships[i].usable) { strongRel = a.relationships[i]; break; }
    }
    if (strongRel) {
      items.push(strongRel.interpretation + ' Correlation coefficient r = ' +
        strongRel.r.toFixed(2) + '.');
    }

    var bestTrend = null;
    for (i = 0; i < a.trends.length; i++) {
      if (a.trends[i].meaningful) { bestTrend = a.trends[i]; break; }
    }
    if (bestTrend) items.push(bestTrend.interpretation);

    var bestGroup = a.groupComparisons.length ? a.groupComparisons[0] : null;
    if (bestGroup) items.push(bestGroup.interpretation);

    /* highest-average numeric */
    var highCol = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.stats) continue;
      if (!highCol || col.stats.mean > highCol.stats.mean) highCol = col;
    }
    if (highCol) {
      items.push(highCol.name + ' has the highest average value (' +
        fmtNum(highCol.stats.mean) + ') among analyzed variables.');
    }

    /* most skewed */
    var skewCol = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.stats) continue;
      if (!(Math.abs(col.stats.skewness) >= 0.5)) continue;
      if (!skewCol || Math.abs(col.stats.skewness) > Math.abs(skewCol.stats.skewness)) skewCol = col;
    }
    if (skewCol) {
      items.push(skewCol.name + ' is ' + describeShape(skewCol.stats.skewness) +
        '; consider medians alongside means.');
    }

    /* most outlier-heavy */
    var outlCol = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.outliers || col.outliers.count <= 0) continue;
      if (!outlCol || col.outliers.pct > outlCol.outliers.pct) outlCol = col;
    }
    if (outlCol) {
      items.push(outlCol.name + ' contains ' + fmtInt(outlCol.outliers.count) +
        ' potential outliers (' + fmtPct(outlCol.outliers.pct) + '); they were reported, never removed.');
    }

    return items.slice(0, 6);
  }

  /* ============================================================
     EXECUTIVE SUMMARY BLOCK
     ============================================================ */

  function buildExecutive(a) {
    var exec = {
      rows: a.meta.rows,
      cols: a.meta.cols,
      types: a.profile.counts,
      topNumeric: [],
      topCategorical: [],
      strongestRelationships: [],
      trendsTop: [],
      outlierFindings: []
    };
    var i, col;

    for (i = 0; i < a.profile.columns.length && exec.topNumeric.length < 3; i++) {
      col = a.profile.columns[i];
      if (col.type === 'numeric' && col.stats) exec.topNumeric.push(col);
    }
    for (i = 0; i < a.profile.columns.length && exec.topCategorical.length < 3; i++) {
      col = a.profile.columns[i];
      if ((col.type === 'text' || col.type === 'boolean') &&
          (col.cardinality === 'low' || col.cardinality === 'medium')) {
        exec.topCategorical.push(col);
      }
    }
    for (i = 0; i < a.relationships.length && exec.strongestRelationships.length < 2; i++) {
      if (a.relationships[i].usable) exec.strongestRelationships.push(a.relationships[i]);
    }
    for (i = 0; i < a.trends.length && exec.trendsTop.length < 2; i++) {
      if (a.trends[i].meaningful) exec.trendsTop.push(a.trends[i]);
    }
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type === 'numeric' && col.outliers && col.outliers.count > 0) {
        exec.outlierFindings.push(col);
      }
    }
    exec.outlierFindings.sort(function (x, y) { return y.outliers.pct - x.outliers.pct; });
    exec.outlierFindings = exec.outlierFindings.slice(0, 5);

    return exec;
  }

  /* ============================================================
     ASSEMBLY
     ============================================================ */

  function buildAnalysis(headers, rows) {
    var types = classifyColumns(headers, rows);
    var profile = profileColumns(headers, rows, types);

    var a = {
      meta: { rows: rows.length, cols: headers.length },
      profile: profile,
      relationships: [],
      groupComparisons: [],
      trends: []
    };

    /* each optional detector is isolated \u2014 one failing section
       never takes down the whole Analysis page */
    stageGuard('correlations', function () {
      a.relationships = detectRelationships(headers, rows, types) || [];
    });
    stageGuard('group comparisons', function () {
      a.groupComparisons = detectGroupComparisons(headers, rows, types) || [];
    });
    stageGuard('trends', function () {
      a.trends = detectTrends(headers, rows, types) || [];
    });

    stageGuard('recommendations', function () {
      a.recommendations = buildRecommendations(a) || [];
    });
    stageGuard('insights', function () {
      a.insights = buildInsights(a) || [];
    });
    stageGuard('executive summary', function () {
      a.executive = buildExecutive(a);
    });
    if (!a.executive) {
      a.executive = {
        rows: a.meta.rows,
        cols: a.meta.cols,
        types: a.profile.counts,
        topNumeric: [], topCategorical: [], strongestRelationships: [],
        trendsTop: [], outlierFindings: []
      };
    }
    return a;
  }

  window.DataLensXEDA = {
    buildAnalysis: buildAnalysis,
    parseNumberLike: parseNumberLike,
    isMissingValue: isMissingValue
  };

  /* ============================================================
     PAGE RENDERING
     ============================================================ */

  var TYPE_BADGE = {
    numeric: 'tb-numeric', text: 'tb-text',
    date: 'tb-date', boolean: 'tb-boolean', unknown: 'tb-unknown'
  };
  var TYPE_LABEL = {
    numeric: 'Numeric', text: 'Text', date: 'Date',
    boolean: 'Boolean', unknown: 'Unknown'
  };
  var CARD_CLASS = {
    'constant': 'cp-const', 'near-constant': 'cp-const',
    'low': 'cp-low', 'medium': 'cp-medium', 'high': 'cp-high'
  };

  function setFindMessage(listEl, message) {
    listEl.innerHTML = '<li class="find-item">' + escapeHtml(message) + '</li>';
  }

  function renderHero(record) {
    var ds = record.dataset || {};
    var name = ds.name || record.name || 'Cleaned dataset';
    var el = $('eda-file-name');
    if (el) el.textContent = name;

    var metaEl = $('eda-file-meta');
    if (metaEl) {
      metaEl.textContent = fmtInt(ds.rows ? ds.rows.length : 0) + ' rows \u00B7 ' +
        fmtInt(ds.headers ? ds.headers.length : 0) + ' columns' +
        (record.savedAt ? ' \u00B7 cleaned ' + new Date(record.savedAt).toLocaleString() : '');
    }

    var title = $('status-title');
    var sub = $('status-sub');
    if (title) title.textContent = 'Automatic Analysis Complete';
    if (sub) sub.textContent = 'Every finding below was computed from your cleaned dataset \u2014 no manual steps required.';
  }

  function renderExec(a) {
    var grid = $('exec-grid');
    if (grid) {
      var c = a.profile.counts;
      var cells = [
        ['Total Rows', fmtInt(a.meta.rows)],
        ['Columns', fmtInt(a.meta.cols)],
        ['Numeric Variables', fmtInt(c.numeric)],
        ['Categorical Variables', fmtInt(c.categorical)],
        ['Date Fields', fmtInt(c.date)],
        ['Recommendations', fmtInt(a.recommendations.length)]
      ];
      var html = '';
      for (var i = 0; i < cells.length; i++) {
        html += '<div class="exec-item"><p class="exec-label">' + escapeHtml(cells[i][0]) +
          '</p><p class="exec-value">' + escapeHtml(cells[i][1]) + '</p></div>';
      }
      grid.innerHTML = html;
    }

    var list = $('exec-insights');
    if (list) {
      if (!a.insights.length) {
        list.innerHTML = '<li class="insight-item"><span>This dataset is small or uniform; ' +
          'no notable patterns emerged beyond its basic structure.</span></li>';
      } else {
        var ih = '';
        for (i = 0; i < a.insights.length; i++) {
          ih += '<li class="insight-item"><span class="i-check" aria-hidden="true">\u2713</span><span>' +
            escapeHtml(a.insights[i]) + '</span></li>';
        }
        list.innerHTML = ih;
      }
    }
  }

  function renderProfile(a) {
    var note = $('profile-note');
    if (note) {
      note.textContent = 'Column types are inferred automatically from actual values. ' +
        'Cardinality describes how many distinct values each column contains.';
    }
    var body = $('profile-body');
    if (!body) return;
    var html = '';
    for (var i = 0; i < a.profile.columns.length; i++) {
      var p = a.profile.columns[i];
      html += '<tr>' +
        '<td class="col-name-cell" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</td>' +
        '<td><span class="type-badge ' + TYPE_BADGE[p.type] + '">' + TYPE_LABEL[p.type] + '</span></td>' +
        '<td class="num">' + fmtInt(p.missing) + '</td>' +
        '<td class="num">' + fmtInt(p.unique) + '</td>' +
        '<td><span class="card-pill ' + CARD_CLASS[p.cardinality] + '">' + escapeHtml(p.cardinality) + '</span></td>' +
        '<td>' + escapeHtml(p.notes.length ? p.notes.join('; ') : '\u2014') + '</td>' +
        '</tr>';
    }
    body.innerHTML = html;
  }

  function renderStats(a) {
    var numBody = $('stat-num-body');
    var numWrap = $('stat-num-wrap');
    var numEmpty = $('stat-num-empty');
    var catBody = $('stat-cat-body');
    var catWrap = $('stat-cat-wrap');
    var catEmpty = $('stat-cat-empty');

    var anyNum = false, anyCat = false, i, p;

    if (numBody && numWrap && numEmpty) {
      var nh = '';
      for (i = 0; i < a.profile.columns.length; i++) {
        p = a.profile.columns[i];
        if (p.type !== 'numeric' || !p.stats) continue;
        anyNum = true;
        var s = p.stats;
        nh += '<tr>' +
          '<td class="col-name-cell" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</td>' +
          '<td class="num">' + fmtInt(s.count) + '</td>' +
          '<td class="num">' + fmtNum(s.mean) + '</td>' +
          '<td class="num">' + fmtNum(s.median) + '</td>' +
          '<td class="num">' + fmtNum(s.min) + '</td>' +
          '<td class="num">' + fmtNum(s.max) + '</td>' +
          '<td class="num">' + fmtNum(s.range) + '</td>' +
          '<td class="num">' + fmtNum(s.stdDev) + '</td>' +
          '<td class="num">' + fmtNum(s.variance) + '</td>' +
          '<td class="num">' + fmtNum(s.q1) + '</td>' +
          '<td class="num">' + fmtNum(s.q3) + '</td>' +
          '<td class="num">' + fmtNum(s.iqr) + '</td>' +
          '</tr>';
      }
      numBody.innerHTML = nh;
      numWrap.hidden = !anyNum;
      numEmpty.hidden = anyNum;
    }

    if (catBody && catWrap && catEmpty) {
      var ch = '';
      for (i = 0; i < a.profile.columns.length; i++) {
        p = a.profile.columns[i];
        var isCat = p.type === 'text' || p.type === 'boolean';
        if (!isCat || !p.topCategory) continue;
        anyCat = true;
        ch += '<tr>' +
          '<td class="col-name-cell" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</td>' +
          '<td class="num">' + fmtInt(p.unique) + '</td>' +
          '<td>' + escapeHtml(p.topCategory.label) + '</td>' +
          '<td class="num">' + fmtPct(p.topCategory.pct) + '</td>' +
          '<td>' + escapeHtml(p.leastCategory ? p.leastCategory.label : '\u2014') + '</td>' +
          '<td class="num">' + (p.leastCategory ? fmtPct(p.leastCategory.pct) : '\u2014') + '</td>' +
          '</tr>';
      }
      catBody.innerHTML = ch;
      catWrap.hidden = !anyCat;
      catEmpty.hidden = anyCat;
    }
  }

  function renderRelationships(a) {
    var list = $('rel-list');
    if (!list) return;
    var usable = [];
    for (var i = 0; i < a.relationships.length; i++) {
      if (a.relationships[i].usable) usable.push(a.relationships[i]);
    }
    if (!a.relationships.length) {
      setFindMessage(list, 'Correlation analysis is unavailable because fewer than two ' +
        'suitable numeric variables were found.');
      return;
    }
    if (!usable.length) {
      setFindMessage(list, a.relationships.length + ' numeric variable pair' +
        (a.relationships.length === 1 ? ' was' : 's were') + ' tested; none reached at least a ' +
        'moderate relationship (|r| \u2265 0.4).');
      return;
    }
    var html = '';
    for (i = 0; i < usable.length; i++) {
      var r = usable[i];
      var spClass = 'sp-vweak';
      if (r.strength === 'very strong') spClass = 'sp-vstrong';
      else if (r.strength === 'strong') spClass = 'sp-strong';
      else if (r.strength === 'moderate') spClass = 'sp-moderate';
      else if (r.strength === 'weak') spClass = 'sp-weak';
      html += '<li class="find-item">' +
        '<span class="find-pair">' + escapeHtml(r.varA) + ' \u00D7 ' + escapeHtml(r.varB) + '</span>' +
        '<span class="find-r">r = ' + r.r.toFixed(2) + '</span>' +
        '<span class="strength-pill ' + spClass + '">' + escapeHtml(r.strength) + '</span>' +
        '<span class="find-detail">' + escapeHtml(r.interpretation) + ' (n = ' + fmtInt(r.n) + ')</span>' +
        '</li>';
    }
    list.innerHTML = html;
  }

  function renderTrends(a) {
    var list = $('trend-list');
    if (!list) return;
    if (!a.trends.length) {
      setFindMessage(list, 'Trend analysis is unavailable because no combination of a date ' +
        'column and a numeric column produced enough time points.');
      return;
    }
    var html = '';
    for (var i = 0; i < a.trends.length; i++) {
      var t = a.trends[i];
      var dirClass = t.direction === 'increasing' ? 'dir-up'
        : t.direction === 'decreasing' ? 'dir-down' : 'dir-flat';
      html += '<li class="find-item">' +
        '<span class="find-pair">' + escapeHtml(t.numCol) + ' over ' + escapeHtml(t.dateCol) + '</span>' +
        '<span class="' + dirClass + '">' + escapeHtml(t.direction) + '</span>' +
        '<span class="find-r">' + (t.changePct >= 0 ? '+' : '') + t.changePct.toFixed(1) + '%</span>' +
        '<span class="find-detail">by ' + escapeHtml(t.granularity) + ' \u00B7 ' +
        escapeHtml(t.nPoints) + ' points</span>' +
        '</li>';
    }
    list.innerHTML = html;
  }

  function renderOutliers(a) {
    var body = $('outl-body');
    var wrap = $('outl-wrap');
    var empty = $('outl-empty');
    if (!body || !wrap || !empty) return;

    var rowsHtml = '';
    for (var i = 0; i < a.profile.columns.length; i++) {
      var p = a.profile.columns[i];
      if (p.type !== 'numeric' || !p.outliers || p.outliers.count <= 0) continue;
      var o = p.outliers;
      rowsHtml += '<tr>' +
        '<td class="col-name-cell" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</td>' +
        '<td class="num">' + fmtNum(o.q1) + '</td>' +
        '<td class="num">' + fmtNum(o.q3) + '</td>' +
        '<td class="num">' + fmtNum(o.iqr) + '</td>' +
        '<td class="num">' + fmtNum(o.lower) + '</td>' +
        '<td class="num">' + fmtNum(o.upper) + '</td>' +
        '<td class="num">' + fmtInt(o.count) + '</td>' +
        '<td class="num">' + fmtPct(o.pct) + '</td>' +
        '</tr>';
    }
    body.innerHTML = rowsHtml;
    var hasRows = rowsHtml !== '';
    wrap.hidden = !hasRows;
    empty.hidden = hasRows;
  }

  function renderRecommendations(a) {
    var grid = $('rec-grid');
    if (!grid) return;
    if (!a.recommendations.length) {
      grid.innerHTML = '<div class="rec-card"><p class="rec-title">No specific recommendations</p>' +
        '<p class="rec-reason">This dataset does not contain enough varied variables to rank ' +
        'further analyses. Basic profiling above covers everything available.</p></div>';
      return;
    }
    var html = '';
    for (var i = 0; i < a.recommendations.length; i++) {
      var rc = a.recommendations[i];
      html += '<article class="rec-card" id="rec-' + rc.id.replace(/[^a-z0-9-]/gi, '-') + '">' +
        '<div class="rec-head"><span class="rec-type">' + escapeHtml(rc.type) + '</span>' +
        '<span class="rec-priority">Priority ' + fmtInt(rc.priority) + '</span></div>' +
        '<p class="rec-title">' + escapeHtml(rc.title) + '</p>' +
        '<p class="rec-reason">' + escapeHtml(rc.reason) + '</p>' +
        '<p class="rec-ready">\u2192 ' + escapeHtml(rc.detail) +
        ' \u00B7 visualization arrives in Phase 4B</p></article>';
    }
    grid.innerHTML = html;
  }

  /* ============================================================
     BOOT
     ============================================================ */

  function showNoData(reason) {
    var hero = $('status-hero');
    if (hero) hero.classList.add('hero-warn');
    var icon = $('status-icon');
    if (icon) icon.innerHTML = '!';
    var title = $('status-title');
    if (title) title.textContent = 'No Cleaned Dataset Found';
    var sub = $('status-sub');
    if (sub) {
      sub.textContent = (reason ? reason + ' ' : '') +
        'DataLensX analyzes cleaned data only. Open Data Cleaning to prepare your dataset first.';
    }
    var chips = $('status-chips');
    if (chips) {
      chips.innerHTML =
        '<span class="chip chip-warn"><span aria-hidden="true">&#9888;</span> Not Ready</span>' +
        '<a class="chip chip-ok" href="cleaning.html">Run Automatic Cleaning \u2192</a>';
    }
    var sections = document.querySelectorAll('.eda-main .dcard');
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].id !== 'status-hero') sections[i].style.display = 'none';
    }
  }

  function showExcelPending(payload) {
    var hero = $('status-hero');
    if (hero) hero.className = 'dcard status-hero hero-warn';
    var icon = $('status-icon');
    if (icon) icon.innerHTML = '\u23F3';
    var title = $('status-title');
    if (title) title.textContent = 'Spreadsheet Pending Backend';
    var sub = $('status-sub');
    if (sub) {
      sub.textContent = (payload.fileName || 'Spreadsheet') + ' (' +
        (payload.fileType || 'xlsx').toUpperCase() + ', ' +
        formatBytes(payload.fileSize) +
        ') \u2014 full EDA will be available once the Python backend is connected.';
    }
    var chips = $('status-chips');
    if (chips) {
      chips.innerHTML =
        '<span class="chip chip-warn"><span aria-hidden="true">&#128336;</span> Awaiting Backend</span>';
    }
    var sections = document.querySelectorAll('.eda-main .dcard');
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].id !== 'status-hero') sections[i].style.display = 'none';
    }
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
        /* TEMP diagnostics \u2014 remove after flow confirmation */
        if (typeof console !== 'undefined' && console.info) {
          console.info(ds
            ? '[DataLensX] Stored cleaned dataset found: ' + ds.rows.length + ' rows \u00D7 ' + ds.headers.length + ' columns'
            : '[DataLensX] EDA found NO cleaned dataset in storage (key "cleaned")');
        }

        /* The no-dataset screen is ONLY for genuine absence. */
        if (!ds || !ds.headers || !ds.headers.length || !ds.rows || !ds.rows.length) {
          showNoData();
          return;
        }

        /* The dataset WAS retrieved. Each rendering stage is isolated:
           a failure in one section skips that section only and is logged
           with its name \u2014 it can never masquerade as "no dataset". */
        stageGuard('hero', function () { renderHero(record); });

        var analysis = null;
        stageGuard('buildAnalysis', function () {
          analysis = buildAnalysis(ds.headers, ds.rows);
        });
        if (!analysis) {
          var tEl0 = $('status-title');
          var sEl0 = $('status-sub');
          if (tEl0) tEl0.textContent = 'Analysis Could Not Complete';
          if (sEl0) sEl0.textContent = 'Your cleaned dataset WAS found (' +
            fmtInt(ds.rows.length) + ' rows \u00D7 ' + fmtInt(ds.headers.length) +
            ' columns), but processing hit an error \u2014 see the console for the exact stage.';
          return;
        }

        stageGuard('executive summary render', function () { renderExec(analysis); });
        stageGuard('profile render', function () { renderProfile(analysis); });
        stageGuard('statistics render', function () { renderStats(analysis); });
        stageGuard('relationships render', function () { renderRelationships(analysis); });
        stageGuard('trends render', function () { renderTrends(analysis); });
        stageGuard('outliers render', function () { renderOutliers(analysis); });

        /* Phase 4B \u2014 automatic visualizations, insights and KPIs */
        if (window.DataLensXVIZ && typeof window.DataLensXVIZ.mount === 'function') {
          stageGuard('visualizations', function () {
            window.DataLensXVIZ.mount(ds, analysis);
          });
        }

        /* TEMP diagnostics \u2014 remove after flow confirmation */
        if (typeof console !== 'undefined' && console.info) {
          console.info('[DataLensX] Cleaned dataset loaded successfully.');
        }
      })['catch'](function (err) {
        /* reached ONLY if the storage read itself fails */
        if (typeof console !== 'undefined' && console.error) {
          console.error('[DataLensX] cleaned dataset read failed:', err);
        }
        showNoData('Could not read the cleaned dataset.');
      });
    })['catch'](function (err) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[DataLensX] session read failed:', err);
      }
      showNoData('Could not read session data.');
    });
  }

  boot();

})();
