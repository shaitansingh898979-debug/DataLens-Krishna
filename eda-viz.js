/* ============================================================
   DataLensX — eda-viz.js  (PHASE 4B: AUTOMATIC VISUALIZATION)
   ------------------------------------------------------------
   Turns Phase 4A analysis results into professional visuals
   with ZERO user configuration:

     - automatic chart-type selection from real data traits
     - priority-ranked top visualizations (4-8 shown)
     - thematic chart sections (relationships, distributions,
       categories, trends, outliers)
     - adaptive KPI cards named from actual columns
     - insight cards grounded strictly in computed statistics

   Chart data preparation reuses Phase 4A results wherever they
   exist (trend points, correlations, group stats, IQR fences);
   raw-value passes run only for chart geometry (bins, pairs).

   A failure in any single chart is caught and that chart is
   skipped — the rest of the page keeps working.
   ============================================================ */

(function () {
  'use strict';

  /* ---------------- shared constants & helpers ---------------- */

  var PALETTE = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#fb7185',
                 '#60a5fa', '#f472b6', '#4ade80', '#fb923c', '#22d3ee'];
  var TXT = '#94a3b8';
  var TXT_FAINT = '#64748b';
  var GRID = 'rgba(148,163,184,0.14)';
  var AXIS_LINE = 'rgba(148,163,184,0.35)';
  var ACCENT = '#38bdf8';

  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtTick(v) {
    var abs = Math.abs(v);
    if (abs >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (abs >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (abs >= 1e4) return (v / 1e3).toFixed(1) + 'k';
    return String(Math.round(v * 100) / 100);
  }

  function niceMax(max) {
    if (!isFinite(max) || max <= 0) return 1;
    var exp = Math.floor(Math.log(max) / Math.LN10);
    var f = max / Math.pow(10, exp);
    var nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * Math.pow(10, exp);
  }

  function svgOpen(w, h, label) {
    return '<svg viewBox="0 0 ' + w + ' ' + h +
      '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(label) + '"' +
      ' font-family="Inter,Segoe UI,sans-serif">';
  }

  /* horizontal gridlines + y tick labels */
  function yGrid(L, R, T, B, maxVal, steps, fmt) {
    var out = '';
    var w = L ? (L - 5) : 0;
    for (var g = 0; g <= steps; g++) {
      var gy = T + (B - T) * (1 - g / steps);
      out += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + R +
        '" y2="' + gy.toFixed(1) + '" stroke="' + GRID + '" stroke-width="1"/>';
      out += '<text x="' + w + '" y="' + (gy + 3).toFixed(1) +
        '" text-anchor="end" font-size="9" fill="' + TXT_FAINT + '">' +
        esc(fmt(maxVal * g / steps)) + '</text>';
    }
    return out;
  }

  function xAxisLabels(xPositions, labels, y, every, rotate, sliceLen) {
    var out = '';
    var n = labels.length;
    for (var i = 0; i < n; i++) {
      if (n > every && i % Math.ceil(n / every) !== 0 && i !== n - 1) continue;
      var anchor = rotate ? 'end' : 'middle';
      var tf = rotate
        ? ' transform="rotate(-32 ' + xPositions[i].toFixed(1) + ' ' + y + ')"'
        : '';
      out += '<text x="' + xPositions[i].toFixed(1) + '" y="' + y +
        '" text-anchor="' + anchor + '" font-size="9" fill="' + TXT_FAINT + '"' + tf + '>' +
        esc(String(labels[i]).slice(0, sliceLen || 14)) + '</text>';
    }
    return out;
  }

  /* ============================================================
     CHART PRIMITIVES — each returns an SVG string
     ============================================================ */

  /* Histogram — numeric distribution */
  function histogramSvg(bins, opts) {
    var W = 560, H = 280, L = 46, R = 12, T = 14, B = 48;
    var pw = W - L - R, ph = H - T - B;
    var maxCount = niceMax(Math.max.apply(null, bins.map(function (b) { return b.count; })));

    var s = svgOpen(W, H, opts.label || 'Histogram');
    s += yGrid(L, L + pw, T, T + ph, maxCount, 4, fmtTick);

    var n = bins.length || 1;
    var slot = pw / n;
    var bw = Math.max(3, slot * 0.82);

    for (var i = 0; i < n; i++) {
      var b = bins[i];
      var bh = maxCount ? (b.count / maxCount) * ph : 0;
      var x = L + slot * i + (slot - bw) / 2;
      var y = T + ph - bh;
      s += '<g class="bar"><title>' + esc(opts.xLabel) + ': [' + fmtTick(b.from) +
        ' \u2013 ' + fmtTick(b.to) + ')' + ' \u00B7 Count: ' + b.count + '</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + Math.max(bh, 0.6).toFixed(1) +
        '" rx="2.5" fill="' + (opts.color || ACCENT) + '" opacity="0.85"/></g>';
    }

    var centers = [], labels = [];
    for (i = 0; i < n; i++) {
      centers.push(L + slot * i + slot / 2);
      labels.push(fmtTick(bins[i].from));
    }
    s += xAxisLabels(centers, labels, H - B + 16, Math.min(9, n), true, 9);
    s += '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) +
      '" y2="' + (T + ph) + '" stroke="' + AXIS_LINE + '" stroke-width="1"/>';
    s += '</svg>';
    return s;
  }

  /* Horizontal bars — categorical frequencies (Top-N) */
  function hBarSvg(items, opts) {
    var rowH = 26;
    var labelW = 0;
    items.forEach(function (it) {
      labelW = Math.max(labelW, String(it.label).length);
    });
    labelW = Math.min(150, Math.max(58, labelW * 6.4));

    var W = 560;
    var H = Math.max(150, items.length * rowH + 26);
    var L = labelW + 10, R = 66, T = 8, B = 18;
    var pw = W - L - R;
    var maxV = niceMax(opts.max || items[0].count || 1);

    var s = svgOpen(W, H, opts.label || 'Bar chart');
    s += '<line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (T + items.length * rowH) +
      '" stroke="' + AXIS_LINE + '" stroke-width="1"/>';

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var bw = maxV ? (it.count / maxV) * pw : 0;
      var y = T + i * rowH + 5;
      var share = opts.total ? (it.count / opts.total) * 100 : 0;
      var color = opts.colorFn ? opts.colorFn(i) : ACCENT;
      s += '<text x="' + (L - 8) + '" y="' + (y + 11) +
        '" text-anchor="end" font-size="10" fill="' + TXT + '">' +
        esc(String(it.label).slice(0, 22)) + '</text>';
      s += '<g class="bar"><title>' + esc(it.label) + ': ' + it.count +
        (opts.total ? ' (' + share.toFixed(1) + '%)' : '') + '</title>' +
        '<rect x="' + L + '" y="' + y + '" width="' + Math.max(bw, 1.5).toFixed(1) +
        '" height="' + (rowH - 11) + '" rx="3" fill="' + color + '" opacity="0.85"/></g>';
      s += '<text x="' + (L + Math.max(bw, 1.5) + 7) + '" y="' + (y + 11) +
        '" font-size="9.5" fill="' + TXT_FAINT + '">' +
        it.count + (opts.total ? ' \u00B7 ' + share.toFixed(0) + '%' : '') + '</text>';
    }
    s += '</svg>';
    return s;
  }

  /* Vertical bars with value labels — group comparisons */
  function vBarSvg(items, opts) {
    var W = 560, H = 280, L = 50, R = 12, T = 18, B = 52;
    var pw = W - L - R, ph = H - T - B;
    var maxV = niceMax(Math.max.apply(null, items.map(function (it) { return it.value; })) * 1.08);

    var s = svgOpen(W, H, opts.label || 'Comparison');
    s += yGrid(L, L + pw, T, T + ph, maxV, 4, function (v) {
      return fmtTick(v) + (opts.unit || '');
    });

    var n = items.length || 1;
    var slot = pw / n;
    var bw = Math.max(6, Math.min(64, slot * 0.55));

    var centers = [];
    for (var i = 0; i < n; i++) {
      var it = items[i];
      var bh = maxV ? (it.value / maxV) * ph : 0;
      var x = L + slot * i + (slot - bw) / 2;
      var y = T + ph - bh;
      centers.push(L + slot * i + slot / 2);
      s += '<g class="bar"><title>' + esc(opts.catLabel) + ' = ' + esc(it.label) +
        ' \u00B7 Average ' + esc(opts.numLabel) + ': ' + fmtTick(it.value) +
        ' (n = ' + it.count + ')</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + Math.max(bh, 0.6).toFixed(1) +
        '" rx="3" fill="' + PALETTE[i % PALETTE.length] + '" opacity="0.88"/></g>';
      s += '<text x="' + (L + slot * i + slot / 2).toFixed(1) + '" y="' + (y - 6).toFixed(1) +
        '" text-anchor="middle" font-size="9.5" fill="' + TXT + '">' +
        fmtTick(it.value) + '</text>';
    }

    s += xAxisLabels(centers, items.map(function (it) { return it.label; }), H - B + 20,
      Math.min(10, n), true, 12);
    s += '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) +
      '" y2="' + (T + ph) + '" stroke="' + AXIS_LINE + '" stroke-width="1"/>';
    s += '</svg>';
    return s;
  }

  /* Donut — small categorical shares only */
  function donutSvg(items, total, opts) {
    var W = 280, H = 280, C = 140, r = 96, sw = 40;
    var circ = 2 * Math.PI * r;
    var offset = 0;

    var s = svgOpen(W, H, opts.label || 'Share');
    for (var i = 0; i < items.length; i++) {
      var frac = total ? items[i].count / total : 0;
      var len = frac * circ;
      s += '<g class="bar"><title>' + esc(items[i].label) + ': ' + items[i].count +
        ' (' + (frac * 100).toFixed(1) + '%)</title>' +
        '<circle cx="' + C + '" cy="' + C + '" r="' + r + '" fill="none"' +
        ' stroke="' + PALETTE[i % PALETTE.length] + '" stroke-width="' + sw + '"' +
        ' stroke-dasharray="' + Math.max(len - 1.5, 0.5).toFixed(2) + ' ' +
        (circ - Math.max(len - 1.5, 0.5)).toFixed(2) + '"' +
        ' stroke-dashoffset="' + (-offset).toFixed(2) + '"' +
        ' transform="rotate(-90 ' + C + ' ' + C + ')" opacity="0.9"/></g>';
      offset += len;
    }
    s += '<text x="' + C + '" y="' + (C - 4) + '" text-anchor="middle" font-size="26"' +
      ' font-weight="700" fill="#e2e8f0">' + fmtTick(total) + '</text>';
    s += '<text x="' + C + '" y="' + (C + 18) + '" text-anchor="middle" font-size="11"' +
      ' fill="' + TXT_FAINT + '">records</text>';
    s += '</svg>';
    return s;
  }

  /* Scatter — numeric vs numeric with regression line */
  function scatterSvg(pairs, opts) {
    var W = 560, H = 300, L = 52, R = 14, T = 14, B = 46;
    var pw = W - L - R, ph = H - T - B;

    var xs = pairs.map(function (p) { return p[0]; });
    var ys = pairs.map(function (p) { return p[1]; });
    var xMin = Math.min.apply(null, xs), xMax = Math.max.apply(null, xs);
    var yMin = Math.min.apply(null, ys), yMax = Math.max.apply(null, ys);
    var xPad = (xMax - xMin) * 0.06 || Math.abs(xMax) * 0.05 || 1;
    var yPad = (yMax - yMin) * 0.08 || Math.abs(yMax) * 0.05 || 1;
    xMin -= xPad; xMax += xPad; yMin -= yPad; yMax += yPad;

    function sx(v) { return L + ((v - xMin) / (xMax - xMin)) * pw; }
    function sy(v) { return T + ph - ((v - yMin) / (yMax - yMin)) * ph; }

    var s = svgOpen(W, H, opts.label || 'Scatter plot');

    var yTicks = 4, xTicks = 5;
    for (var g = 0; g <= yTicks; g++) {
      var vy = yMin + (yMax - yMin) * g / yTicks;
      var gy = sy(vy);
      s += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (L + pw) +
        '" y2="' + gy.toFixed(1) + '" stroke="' + GRID + '"/>';
      s += '<text x="' + (L - 6) + '" y="' + (gy + 3).toFixed(1) +
        '" text-anchor="end" font-size="9" fill="' + TXT_FAINT + '">' +
        fmtTick(vy) + '</text>';
    }
    for (g = 0; g <= xTicks; g++) {
      var vx = xMin + (xMax - xMin) * g / xTicks;
      s += '<text x="' + sx(vx).toFixed(1) + '" y="' + (T + ph + 16) +
        '" text-anchor="middle" font-size="9" fill="' + TXT_FAINT + '">' +
        fmtTick(vx) + '</text>';
    }

    if (opts.reg && isFinite(opts.reg.slope)) {
      var ry1 = opts.reg.intercept + opts.reg.slope * xMin;
      var ry2 = opts.reg.intercept + opts.reg.slope * xMax;
      s += '<line x1="' + sx(xMin).toFixed(1) + '" y1="' + sy(ry1).toFixed(1) +
        '" x2="' + sx(xMax).toFixed(1) + '" y2="' + sy(ry2).toFixed(1) +
        '" stroke="#fb7185" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.85">' +
        '<title>Trend line</title></line>';
    }

    for (var i = 0; i < pairs.length; i++) {
      s += '<circle class="pt" cx="' + sx(pairs[i][0]).toFixed(1) + '" cy="' +
        sy(pairs[i][1]).toFixed(1) + '" r="3.2" fill="' + ACCENT + '" opacity="0.65">' +
        '<title>(' + fmtTick(pairs[i][0]) + ', ' + fmtTick(pairs[i][1]) + ')</title></circle>';
    }

    s += '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) +
      '" y2="' + (T + ph) + '" stroke="' + AXIS_LINE + '"/>';
    s += '<line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (T + ph) +
      '" stroke="' + AXIS_LINE + '"/>';
    s += '</svg>';
    return s;
  }

  /* Line — time trend with area fill */
  var gradSeq = 0;
  function lineSvg(points, opts) {
    var W = 560, H = 280, L = 52, R = 16, T = 16, B = 46;
    var pw = W - L - R, ph = H - T - B;
    var gid = 'dlg' + (++gradSeq);

    var vals = points.map(function (p) { return p.value; });
    var vMin = Math.min.apply(null, vals);
    var vMax = Math.max.apply(null, vals);
    var pad = (vMax - vMin) * 0.12 || Math.abs(vMax) * 0.08 || 1;
    vMin -= pad; vMax += pad;

    function px(i) { return L + (points.length === 1 ? pw / 2 : (i / (points.length - 1)) * pw); }
    function py(v) { return T + ph - ((v - vMin) / (vMax - vMin)) * ph; }

    var s = svgOpen(W, H, opts.label || 'Trend');
    s += '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#38bdf8" stop-opacity="0.35"/>' +
      '<stop offset="1" stop-color="#38bdf8" stop-opacity="0"/></linearGradient></defs>';

    for (var g = 0; g <= 4; g++) {
      var vv = vMin + (vMax - vMin) * g / 4;
      s += '<line x1="' + L + '" y1="' + py(vv).toFixed(1) + '" x2="' + (L + pw) +
        '" y2="' + py(vv).toFixed(1) + '" stroke="' + GRID + '"/>';
      s += '<text x="' + (L - 6) + '" y="' + (py(vv) + 3).toFixed(1) +
        '" text-anchor="end" font-size="9" fill="' + TXT_FAINT + '">' +
        fmtTick(vv) + '</text>';
    }

    var linePath = '', areaPath = '';
    for (var i = 0; i < points.length; i++) {
      linePath += (i ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(points[i].value).toFixed(1) + ' ';
    }
    areaPath = linePath + 'L' + px(points.length - 1).toFixed(1) + ' ' + (T + ph) +
      ' L' + px(0).toFixed(1) + ' ' + (T + ph) + ' Z';

    s += '<path d="' + areaPath + '" fill="url(#' + gid + ')"/>';
    s += '<path d="' + linePath + '" fill="none" stroke="' + ACCENT +
      '" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>';

    var step = Math.ceil(points.length / 10);
    for (i = 0; i < points.length; i++) {
      s += '<circle class="pt" cx="' + px(i).toFixed(1) + '" cy="' +
        py(points[i].value).toFixed(1) + '" r="3" fill="#0ea5e9">' +
        '<title>' + esc(points[i].label) + ' \u00B7 ' + esc(opts.yLabel) + ': ' +
        fmtTick(points[i].value) + ' (n=' + points[i].count + ')</title></circle>';
      if (i % step === 0 || i === points.length - 1) {
        s += '<text x="' + px(i).toFixed(1) + '" y="' + (T + ph + 17) +
          '" text-anchor="middle" font-size="9" fill="' + TXT_FAINT + '">' +
          esc(String(points[i].label).slice(0, 12)) + '</text>';
      }
    }

    s += '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) +
      '" y2="' + (T + ph) + '" stroke="' + AXIS_LINE + '"/>';
    s += '</svg>';
    return s;
  }

  /* Correlation heatmap — matrix of Pearson values */
  function corrColor(r) {
    var a = Math.min(Math.abs(r), 1);
    if (r > 0) return 'rgba(52,211,153,' + (0.12 + a * 0.75).toFixed(2) + ')';
    if (r < 0) return 'rgba(248,113,113,' + (0.12 + a * 0.75).toFixed(2) + ')';
    return 'rgba(148,163,184,0.12)';
  }

  function heatmapSvg(names, rMatrix) {
    var n = names.length;
    var cell = Math.max(46, Math.min(72, 420 / n));
    var labelW = 108, headH = 74;
    var W = labelW + n * cell + 14;
    var H = headH + n * cell + 12;

    var s = svgOpen(W, H, 'Correlation matrix');
    for (var j = 0; j < n; j++) {
      var cx = labelW + j * cell + cell / 2;
      s += '<text x="' + cx.toFixed(1) + '" y="' + (headH - 12) +
        '" text-anchor="end" font-size="9" fill="' + TXT + '" transform="rotate(-38 ' +
        cx.toFixed(1) + ' ' + (headH - 12) + ')">' +
        esc(String(names[j]).slice(0, 16)) + '</text>';
    }
    for (var i = 0; i < n; i++) {
      var cy = headH + i * cell + cell / 2;
      s += '<text x="' + (labelW - 8) + '" y="' + (cy + 3).toFixed(1) +
        '" text-anchor="end" font-size="9" fill="' + TXT + '">' +
        esc(String(names[i]).slice(0, 15)) + '</text>';
      for (j = 0; j < n; j++) {
        var r = i === j ? 1 : rMatrix[i][j];
        var rx = labelW + j * cell + 2;
        var ry = headH + i * cell + 2;
        s += '<g><title>' + esc(names[i]) + ' \u00D7 ' + esc(names[j]) +
          ': r = ' + (i === j ? '1.00' : r.toFixed(2)) + '</title>' +
          '<rect x="' + rx.toFixed(1) + '" y="' + ry.toFixed(1) +
          '" width="' + (cell - 4) + '" height="' + (cell - 4) +
          '" rx="4" fill="' + (i === j ? 'rgba(56,189,248,0.5)' : corrColor(r)) + '"/>';
        if (cell >= 46) {
          s += '<text x="' + (rx + (cell - 4) / 2).toFixed(1) + '" y="' +
            (ry + (cell - 4) / 2 + 3).toFixed(1) +
            '" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0b1120">' +
            (i === j ? '1' : r.toFixed(1).replace('0.', '.')) + '</text>';
        }
        s += '</g>';
      }
    }
    s += '</svg>';
    return s;
  }

  /* Horizontal box plot — spread + potential outliers */
  function boxSvg(st, outVals, opts) {
    var W = 560, H = 170, L = 54, R = 20, T = 34, B = 40;
    var pw = W - L - R;

    var whiskLo = Math.max(st.min, st.q1 - 1.5 * st.iqr);
    var whiskHi = Math.min(st.max, st.q3 + 1.5 * st.iqr);
    var dMin = outVals.length ? Math.min(st.min, outVals[0]) : st.min;
    var dMax = outVals.length ? Math.max(st.max, outVals[outVals.length - 1]) : st.max;
    var span = (dMax - dMin) || Math.abs(dMax) * 0.1 || 1;
    dMin -= span * 0.05; dMax += span * 0.05;

    function sx(v) { return L + ((v - dMin) / (dMax - dMin)) * pw; }
    var midY = T + 34;

    var s = svgOpen(W, H, opts.label || 'Box plot');
    for (var g = 0; g <= 4; g++) {
      var vx = dMin + (dMax - dMin) * g / 4;
      s += '<line x1="' + sx(vx).toFixed(1) + '" y1="' + (T - 8) + '" x2="' +
        sx(vx).toFixed(1) + '" y2="' + (midY + 30) + '" stroke="' + GRID + '"/>';
      s += '<text x="' + sx(vx).toFixed(1) + '" y="' + (H - B + 22) +
        '" text-anchor="middle" font-size="9" fill="' + TXT_FAINT + '">' +
        fmtTick(vx) + '</text>';
    }

    s += '<line x1="' + sx(whiskLo).toFixed(1) + '" y1="' + midY + '" x2="' +
      sx(st.q1).toFixed(1) + '" y2="' + midY + '" stroke="' + TXT + '" stroke-width="1.4"/>';
    s += '<line x1="' + sx(st.q3).toFixed(1) + '" y1="' + midY + '" x2="' +
      sx(whiskHi).toFixed(1) + '" y2="' + midY + '" stroke="' + TXT + '" stroke-width="1.4"/>';
    s += '<line x1="' + sx(whiskLo).toFixed(1) + '" y1="' + (midY - 9) + '" x2="' +
      sx(whiskLo).toFixed(1) + '" y2="' + (midY + 9) + '" stroke="' + TXT + '" stroke-width="1.4"/>';
    s += '<line x1="' + sx(whiskHi).toFixed(1) + '" y1="' + (midY - 9) + '" x2="' +
      sx(whiskHi).toFixed(1) + '" y2="' + (midY + 9) + '" stroke="' + TXT + '" stroke-width="1.4"/>';

    s += '<g class="bar"><title>IQR box: Q1 ' + fmtTick(st.q1) + ' \u2013 Q3 ' +
      fmtTick(st.q3) + '</title>' +
      '<rect x="' + sx(st.q1).toFixed(1) + '" y="' + (midY - 19) +
      '" width="' + Math.max(sx(st.q3) - sx(st.q1), 2).toFixed(1) +
      '" height="38" rx="4" fill="rgba(56,189,248,0.28)" stroke="' + ACCENT + '" stroke-width="1.4"/></g>';
    s += '<line x1="' + sx(st.median).toFixed(1) + '" y1="' + (midY - 19) + '" x2="' +
      sx(st.median).toFixed(1) + '" y2="' + (midY + 19) +
      '" stroke="#fbbf24" stroke-width="2.4"><title>Median: ' + fmtTick(st.median) + '</title></line>';

    for (var i = 0; i < outVals.length; i++) {
      s += '<circle class="pt" cx="' + sx(outVals[i]).toFixed(1) + '" cy="' + midY +
        '" r="4" fill="#fb7185" opacity="0.85"><title>Potential outlier: ' +
        fmtTick(outVals[i]) + '</title></circle>';
    }

    s += '<text x="' + L + '" y="' + (T - 14) + '" font-size="10" fill="' + TXT +
      '">box = Q1\u2013Q3 \u00B7 line = median \u00B7 dots = potential outliers</text>';
    s += '</svg>';
    return s;
  }

  /* ============================================================
     DATA PREPARATION — light passes for chart geometry only.
     Statistical decisions come from Phase 4A results.
     ============================================================ */

  function parseNum(raw) {
    if (window.DataLensXEDA && typeof window.DataLensXEDA.parseNumberLike === 'function') {
      return window.DataLensXEDA.parseNumberLike(raw);
    }
    var s = String(raw == null ? '' : raw).trim().replace(/^[\$]/, '').replace(/%$/, '');
    s = s.replace(/,/g, '');
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  function isMissingVal(raw) {
    if (window.DataLensXEDA && typeof window.DataLensXEDA.isMissingValue === 'function') {
      return window.DataLensXEDA.isMissingValue(raw);
    }
    return raw === null || raw === undefined || String(raw).trim() === '';
  }

  function unitOf(header) {
    var m = /\(([^()]{1,12})\)\s*$/.exec(String(header || ''));
    return m ? m[1] : '';
  }

  function colNumbers(ds, idx) {
    var out = [];
    for (var r = 0; r < ds.rows.length; r++) {
      if (isMissingVal(ds.rows[r][idx])) continue;
      var n = parseNum(ds.rows[r][idx]);
      if (!isNaN(n)) out.push(n);
    }
    return out;
  }

  function countCategories(ds, idx) {
    var freq = {};
    var order = [];
    for (var r = 0; r < ds.rows.length; r++) {
      if (isMissingVal(ds.rows[r][idx])) continue;
      var k = String(ds.rows[r][idx]).trim();
      if (!Object.prototype.hasOwnProperty.call(freq, k)) {
        freq[k] = 1;
        order.push(k);
      } else {
        freq[k]++;
      }
    }
    var items = order.map(function (k) { return { label: k, count: freq[k] }; });
    items.sort(function (a, b) { return b.count - a.count; });
    return items;
  }

  function binValues(values) {
    if (!values.length) return [];
    var min = Infinity, max = -Infinity;
    for (var i = 0; i < values.length; i++) {
      if (values[i] < min) min = values[i];
      if (values[i] > max) max = values[i];
    }
    var k = Math.max(6, Math.min(16, Math.ceil(3.3 * Math.log10(values.length || 10))));
    if (!(max > min)) return [{ from: min, to: min + 1, count: values.length }];

    var width = (max - min) / k;
    var bins = [];
    for (i = 0; i < k; i++) bins.push({ from: min + width * i, to: min + width * (i + 1), count: 0 });
    for (i = 0; i < values.length; i++) {
      var bi = Math.min(k - 1, Math.floor((values[i] - min) / width));
      bins[bi].count++;
    }
    return bins;
  }

  function scatterPairs(ds, xi, yi, cap) {
    var pairs = [];
    for (var r = 0; r < ds.rows.length; r++) {
      if (isMissingVal(ds.rows[r][xi]) || isMissingVal(ds.rows[r][yi])) continue;
      var x = parseNum(ds.rows[r][xi]);
      var y = parseNum(ds.rows[r][yi]);
      if (!isNaN(x) && !isNaN(y)) pairs.push([x, y]);
    }
    if (pairs.length > cap) {
      var step = pairs.length / cap;
      var sampled = [];
      for (r = 0; r < cap; r++) sampled.push(pairs[Math.floor(r * step)]);
      return sampled;
    }
    return pairs;
  }

  function linReg(pairs) {
    var n = pairs.length;
    if (n < 2) return null;
    var sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (var i = 0; i < n; i++) {
      sx += pairs[i][0]; sy += pairs[i][1];
      sxy += pairs[i][0] * pairs[i][1]; sxx += pairs[i][0] * pairs[i][0];
    }
    var denom = n * sxx - sx * sx;
    if (denom === 0) return null;
    var slope = (n * sxy - sx * sy) / denom;
    return { slope: slope, intercept: (sy - slope * sx) / n };
  }

  function pearsonMatrix(ds, numCols) {
    /* k numeric columns -> k x k correlation matrix (fresh pass so the
       Phase 4A top-12 relationship cap can never truncate the grid) */
    var k = numCols.length;
    var cols = numCols.map(function (c) { return colNumbers(ds, c.idx); });
    var m = [];
    for (var i = 0; i < k; i++) {
      m.push([]);
      for (var j = 0; j < k; j++) {
        if (i === j) { m[i].push(1); continue; }
        var n = Math.min(cols[i].length, cols[j].length);
        var pairs = [];
        for (var r = 0; r < n; r++) pairs.push([cols[i][r], cols[j][r]]);
        m[i].push(pearsonOf(pairs));
      }
    }
    return m;
  }

  function pearsonOf(pairs) {
    var n = pairs.length;
    if (n < 3) return 0;
    var sa = 0, sb = 0;
    for (var i = 0; i < n; i++) { sa += pairs[i][0]; sb += pairs[i][1]; }
    var ma = sa / n, mb = sb / n;
    var cov = 0, va = 0, vb = 0;
    for (i = 0; i < n; i++) {
      var da = pairs[i][0] - ma, db = pairs[i][1] - mb;
      cov += da * db; va += da * da; vb += db * db;
    }
    if (va <= 0 || vb <= 0) return 0;
    return cov / Math.sqrt(va * vb);
  }

  function fmtShortDate(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  var GRANULARITY_ADJ = {
    day: 'Daily', week: 'Weekly', month: 'Monthly',
    quarter: 'Quarterly', year: 'Yearly'
  };

  /* ============================================================
     AUTOMATIC CHART SELECTION — builds ranked chart specs from
     Phase 4A analysis results. Nothing requires user input.
     ============================================================ */

  function buildChartPlan(ds, a) {
    var cands = [];

    /* --- scatter plots: strongest usable relationships --- */
    var scatterCount = 0;
    for (var ri = 0; ri < a.relationships.length && scatterCount < 2; ri++) {
      (function (rel) {
        if (!rel.usable) return;
        var xi = -1, yi = -1;
        for (var ci = 0; ci < ds.headers.length; ci++) {
          if (ds.headers[ci] === rel.varA) xi = ci;
          if (ds.headers[ci] === rel.varB) yi = ci;
        }
        if (xi < 0 || yi < 0) return;
        scatterCount++;
        cands.push({
          id: 'scatter-' + ri,
          kindLabel: 'Scatter',
          priority: Math.round(60 + rel.absR * 40),
          section: 'rel',
          title: rel.varA + ' vs ' + rel.varB,
          subtitle: 'Pearson r = ' + rel.r.toFixed(2) +
            ' \u00B7 ' + rel.direction + ' \u00B7 association, not causation',
          xLabel: rel.varA,
          yLabel: rel.varB,
          draw: function () {
            var pairs = scatterPairs(ds, xi, yi, 900);
            return scatterSvg(pairs, { reg: linReg(pairs), label: rel.varA + ' vs ' + rel.varB });
          }
        });
      })(a.relationships[ri]);
    }

    /* --- line charts: strongest meaningful time trends --- */
    var lineCount = 0;
    for (var ti = 0; ti < a.trends.length && lineCount < 2; ti++) {
      (function (tr) {
        if (!tr.meaningful) return;
        lineCount++;
        var unit = unitOf(tr.numCol);
        cands.push({
          id: 'line-' + ti,
          kindLabel: GRANULARITY_ADJ[tr.granularity] + ' Line',
          priority: Math.round(55 + Math.min(35, Math.abs(tr.changePct))),
          section: 'trends',
          title: GRANULARITY_ADJ[tr.granularity] + ' ' + tr.numCol + ' Trend',
          subtitle: tr.interpretation,
          xLabel: tr.dateCol + ' (' + tr.granularity + ')',
          yLabel: tr.numCol + (unit ? ' (' + unit + ')' : ''),
          draw: function () {
            return lineSvg(tr.points, { yLabel: tr.numCol, label: tr.numCol + ' over ' + tr.dateCol });
          }
        });
      })(a.trends[ti]);
    }

    /* --- comparison bars: biggest group differences --- */
    var groupCount = 0;
    for (var gi = 0; gi < a.groupComparisons.length && groupCount < 2; gi++) {
      (function (gc) {
        if (!gc.meaningful) return;
        groupCount++;
        var unit = unitOf(gc.varNum);
        cands.push({
          id: 'group-' + gi,
          kindLabel: 'Comparison Bars',
          priority: Math.round(50 + Math.min(40, gc.effect * 25)),
          section: 'cat',
          title: 'Average ' + gc.varNum + ' by ' + gc.varCat,
          subtitle: 'Largest gap between ' + gc.groups[0].label + ' and ' +
            gc.groups[gc.groupCount - 1].label + ' \u00B7 effect size ' + gc.effect.toFixed(2),
          xLabel: gc.varCat,
          yLabel: 'Average ' + gc.varNum + (unit ? ' (' + unit + ')' : ''),
          draw: function () {
            return vBarSvg(
              gc.groups.map(function (g) {
                return { label: g.label, value: g.mean, count: g.count };
              }),
              { catLabel: gc.varCat, numLabel: gc.varNum, unit: unit ? ' ' + unit : '',
                label: 'Average ' + gc.varNum + ' by ' + gc.varCat }
            );
          }
        });
      })(a.groupComparisons[gi]);
    }

    /* --- histograms: informative numeric distributions --- */
    var histCount = 0;
    var histCols = [];
    for (var pi = 0; pi < a.profile.columns.length; pi++) {
      var col = a.profile.columns[pi];
      if (col.type !== 'numeric' || !col.stats) continue;
      var st = col.stats;
      if (st.count < 10 || !(st.variance > 0) || col.unique < 5) continue;
      histCols.push(col);
    }
    histCols.sort(function (x, y) {
      var sxp = 30 + Math.min(12, Math.abs(x.stats.skewness) * 6) + (x.outliers && x.outliers.count ? 8 : 0);
      var syp = 30 + Math.min(12, Math.abs(y.stats.skewness) * 6) + (y.outliers && y.outliers.count ? 8 : 0);
      return syp - sxp;
    });
    for (pi = 0; pi < histCols.length && histCount < 3; pi++) {
      (function (col) {
        var st = col.stats;
        histCount++;
        cands.push({
          id: 'hist-' + col.idx,
          kindLabel: 'Histogram',
          priority: Math.round(30 + Math.min(12, Math.abs(st.skewness) * 6) +
            (col.outliers && col.outliers.count ? 8 : 0)),
          section: 'dist',
          title: 'Distribution of ' + col.name,
          subtitle: describeShape(st.skewness) + ' \u00B7 mean ' + fmtTick(st.mean) +
            ', median ' + fmtTick(st.median),
          xLabel: col.name,
          yLabel: 'Count of records',
          draw: function () {
            var vals = colNumbers(ds, col.idx);
            return histogramSvg(binValues(vals), { xLabel: col.name, color: PALETTE[col.idx % PALETTE.length] });
          }
        });
      })(histCols[pi]);
    }

    /* --- categorical frequency charts: donut vs bars by cardinality --- */
    var catCount = 0;
    var catCols = [];
    for (pi = 0; pi < a.profile.columns.length; pi++) {
      col = a.profile.columns[pi];
      if ((col.type !== 'text' && col.type !== 'boolean') ||
          col.cardinality === 'constant' || col.cardinality === 'near-constant') continue;
      catCols.push(col);
    }
    catCols.sort(function (x, y) {
      return (y.topCategory ? y.topCategory.pct : 0) - (x.topCategory ? x.topCategory.pct : 0);
    });
    for (pi = 0; pi < catCols.length && catCount < 2; pi++) {
      (function (col) {
        var uniq = col.unique;
        var isDonut = uniq >= 2 && uniq <= 5;

        if (!isDonut && uniq > 30 && (!col.topCategory || col.topCategory.pct <= 40)) {
          return; /* high-cardinality, no dominance -> unreadable, skip */
        }

        var capN = isDonut ? 5 : (uniq > 30 ? 8 : 10);
        catCount++;
        cands.push({
          id: 'cat-' + col.idx,
          kindLabel: isDonut ? 'Donut' : 'Top-' + capN + ' Bar',
          priority: 22 + (col.topCategory && col.topCategory.pct > 60 ? 10 : 0),
          section: 'cat',
          title: isDonut ? col.name + ' Share' :
            (uniq > 30 ? 'Top ' + capN + ' Categories of ' + col.name
                       : 'Record Count by ' + col.name),
          subtitle: uniq + ' categories \u00B7 largest: "' +
            (col.topCategory ? String(col.topCategory.label).slice(0, 24) : '') + '"',
          draw: function () {
            var items = countCategories(ds, col.idx).slice(0, capN);
            var rest = col.unique - items.length;
            if (rest > 0) items.push({ label: '(' + rest + ' more)', count: 0 });
            if (isDonut) {
              var shownTotal = 0;
              items.forEach(function (it) { shownTotal += it.count; });
              return donutSvg(items.filter(function (it) { return it.count > 0; }), shownTotal,
                { label: col.name });
            }
            return hBarSvg(items.filter(function (it) { return it.count > 0; }),
              { max: items.length ? items[0].count : 1, total: ds.rows.length, label: col.name });
          },
          legend: isDonut
        });
      })(catCols[pi]);
    }

    /* --- box plots: columns with detected potential outliers --- */
    var outlCols = [];
    for (pi = 0; pi < a.profile.columns.length; pi++) {
      col = a.profile.columns[pi];
      if (col.type === 'numeric' && col.outliers && col.outliers.count > 0) outlCols.push(col);
    }
    outlCols.sort(function (x, y) { return y.outliers.pct - x.outliers.pct; });
    var boxCount = 0;
    for (pi = 0; pi < outlCols.length && boxCount < 2; pi++) {
      (function (col) {
        boxCount++;
        var o = col.outliers;
        cands.push({
          id: 'box-' + col.idx,
          kindLabel: 'Box Plot',
          priority: Math.round(28 + Math.min(14, o.pct)),
          section: 'outliers',
          title: 'Spread of ' + col.name,
          subtitle: o.count + ' potential outlier' + (o.count === 1 ? '' : 's') +
            ' (' + o.pct.toFixed(1) + '%) outside IQR fences \u00B7 reported, never removed',
          xLabel: col.name,
          draw: function () {
            var vals = colNumbers(ds, col.idx).sort(function (x, y) { return x - y; });
            var outs = vals.filter(function (v) {
              return v < o.lower || v > o.upper;
            });
            if (outs.length > 80) {
              var stepO = outs.length / 80;
              var slim = [];
              for (var oi = 0; oi < 80; oi++) slim.push(outs[Math.floor(oi * stepO)]);
              outs = slim;
            }
            return boxSvg(col.stats, outs, {});
          }
        });
      })(outlCols[pi]);
    }

    /* --- correlation heatmap: needs 3+ varying numeric variables --- */
    var varNums = [];
    for (pi = 0; pi < a.profile.columns.length && varNums.length < 8; pi++) {
      col = a.profile.columns[pi];
      if (col.type === 'numeric' && col.stats && col.stats.variance > 0) {
        varNums.push(col);
      }
    }
    if (varNums.length >= 3) {
      (function (cols) {
        cands.push({
          id: 'heatmap',
          kindLabel: 'Heatmap',
          priority: 45,
          section: 'rel',
          title: 'Correlation Matrix',
          subtitle: 'Pearson r \u00B7 green = positive, red = negative \u00B7 hover cells for exact values',
          draw: function () {
            var names = cols.map(function (c) { return c.name; });
            return heatmapSvg(names, pearsonMatrix(ds, cols));
          }
        });
      })(varNums);
    }

    /* rank and split: top grid gets the best 4-8 */
    cands.sort(function (x, y) { return y.priority - x.priority; });
    var k = cands.length <= 4
      ? cands.length
      : Math.min(8, Math.max(4, Math.round(cands.length * 0.55)));

    for (var si = 0; si < cands.length; si++) {
      cands[si].topPick = si < k;
    }
    return cands;
  }

  function describeShape(skewness) {
    var absSk = Math.abs(skewness);
    if (absSk < 0.5) return 'roughly symmetric spread';
    if (skewness > 0) {
      return absSk >= 1 ? 'strong right skew (long high tail)' : 'moderate right skew';
    }
    return absSk >= 1 ? 'strong left skew (long low tail)' : 'moderate left skew';
  }

  /* ============================================================
     AUTOMATIC KPI CARDS — named from actual dataset semantics
     ============================================================ */

  function pickPrimaryNumeric(a) {
    var name = null;
    if (a.relationships.length && a.relationships[0].usable) {
      name = a.relationships[0].varA;
    } else if (a.trends.length && a.trends[0].meaningful) {
      name = a.trends[0].numCol;
    } else if (a.groupComparisons.length && a.groupComparisons[0].meaningful) {
      name = a.groupComparisons[0].varNum;
    } else if (a.executive.topNumeric.length) {
      name = a.executive.topNumeric[0].name;
    }
    for (var i = 0; i < a.profile.columns.length; i++) {
      var col = a.profile.columns[i];
      if (col.name === name && col.type === 'numeric' && col.stats) return col;
    }
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type === 'numeric' && col.stats) return col;
    }
    return null;
  }

  function buildKpis(ds, a) {
    var kpis = [];
    kpis.push({
      icon: '\u2211', iconClass: '', label: 'Total Records',
      value: fmtIntLocal(ds.rows.length), sub: 'cleaned rows analyzed'
    });
    kpis.push({
      icon: '\u25A6', iconClass: 'ki-violet', label: 'Variables',
      value: fmtIntLocal(ds.headers.length), sub: describeTypeMix(a)
    });

    var prim = pickPrimaryNumeric(a);
    if (prim && prim.stats) {
      var unit = unitOf(prim.name);
      kpis.push({
        icon: '\u03BC', iconClass: 'ki-green', label: 'Average ' + prim.name,
        value: fmtTick(prim.stats.mean) + (unit ? ' ' + unit : ''),
        sub: 'median ' + fmtTick(prim.stats.median)
      });
      kpis.push({
        icon: '\u2191', iconClass: 'ki-amber', label: 'Highest ' + prim.name,
        value: fmtTick(prim.stats.max) + (unit ? ' ' + unit : ''),
        sub: 'minimum ' + fmtTick(prim.stats.min)
      });
    }

    for (var i = 0; i < a.profile.columns.length && kpis.length < 6; i++) {
      var col = a.profile.columns[i];
      if (col.type !== 'date' || col.dateMin === undefined) continue;
      kpis.push({
        icon: '\u23F1', iconClass: '', label: col.name + ' Range',
        value: fmtShortDate(col.dateMin) + ' \u2013 ' + fmtShortDate(col.dateMax),
        sub: Math.round(col.dateRangeDays) + ' days covered'
      });
      break;
    }

    for (i = 0; i < a.profile.columns.length && kpis.length < 6; i++) {
      col = a.profile.columns[i];
      if (!col.topCategory || col.cardinality === 'constant') continue;
      kpis.push({
        icon: '\u25CF', iconClass: 'ki-rose', label: 'Top ' + col.name,
        value: String(col.topCategory.label).slice(0, 18),
        sub: col.topCategory.pct.toFixed(1) + '% of entries'
      });
      break;
    }

    return kpis.slice(0, 6);
  }

  function describeTypeMix(a) {
    var c = a.profile.counts;
    var parts = [];
    if (c.numeric) parts.push(c.numeric + ' numeric');
    if (c.categorical) parts.push(c.categorical + ' text');
    if (c.date) parts.push(c.date + ' date');
    if (c.boolean) parts.push(c.boolean + ' bool');
    return parts.join(' \u00B7 ') || 'no typed columns';
  }

  function fmtIntLocal(v) {
    return Math.round(v).toLocaleString('en-US');
  }

  /* ============================================================
     INSIGHT CARDS — prioritized, grounded in computed values
     ============================================================ */

  function buildInsightCards(a) {
    var cards = [];
    var i, col;

    /* 1. strong relationships */
    for (i = 0; i < a.relationships.length && cards.length < 2; i++) {
      var rel = a.relationships[i];
      if (!rel.usable) break;
      cards.push({
        cls: 'i-rel', kicker: rel.strength.toUpperCase() + ' RELATIONSHIP',
        title: rel.varA + ' \u2194 ' + rel.varB,
        value: 'r = ' + rel.r.toFixed(2),
        note: rel.interpretation + ' Association does not imply causation.'
      });
    }

    /* 2. major group differences */
    if (a.groupComparisons.length && a.groupComparisons[0].meaningful && cards.length < 5) {
      var gc = a.groupComparisons[0];
      cards.push({
        cls: 'i-group', kicker: 'GROUP DIFFERENCE',
        title: gc.varNum + ' varies by ' + gc.varCat,
        value: gc.groups[0].label + ' leads',
        note: gc.interpretation + ' Average gap effect size: ' + gc.effect.toFixed(2) + '.'
      });
    }

    /* 3. strong trends */
    for (i = 0; i < a.trends.length; i++) {
      if (!a.trends[i].meaningful || cards.length >= 5) break;
      var tr = a.trends[i];
      cards.push({
        cls: 'i-trend', kicker: 'TIME TREND',
        title: tr.numCol + ' over ' + tr.dateCol,
        value: (tr.changePct >= 0 ? '+' : '') + tr.changePct.toFixed(1) + '%',
        note: tr.interpretation
      });
      break;
    }

    /* 4. important distributions */
    var skewBest = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.stats) continue;
      if (Math.abs(col.stats.skewness) < 0.5) continue;
      if (!skewBest || Math.abs(col.stats.skewness) > Math.abs(skewBest.stats.skewness)) skewBest = col;
    }
    if (skewBest && cards.length < 6) {
      cards.push({
        cls: 'i-dist', kicker: 'DISTRIBUTION',
        title: skewBest.name + ' is skewed',
        value: 'skew ' + skewBest.stats.skewness.toFixed(2),
        note: skewBest.name + ' shows ' + describeShape(skewBest.stats.skewness) +
          '; prefer the median (' + fmtTick(skewBest.stats.median) +
          ') over the mean (' + fmtTick(skewBest.stats.mean) + ').'
      });
    }

    /* 5. significant category pattern */
    var domCat = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (!col.topCategory || col.cardinality === 'constant' || col.cardinality === 'near-constant') continue;
      if (col.topCategory.pct < 55) continue;
      if (!domCat || col.topCategory.pct > domCat.topCategory.pct) domCat = col;
    }
    if (domCat && cards.length < 6) {
      cards.push({
        cls: 'i-cat', kicker: 'CATEGORY PATTERN',
        title: '"' + String(domCat.topCategory.label).slice(0, 26) + '" dominates ' + domCat.name,
        value: domCat.topCategory.pct.toFixed(1) + '%',
        note: 'Most records fall into one ' + domCat.name +
          ' category (' + domCat.topCategory.count + ' of entries).'
      });
    }

    /* 6. outliers */
    var totalOut = 0, worst = null;
    for (i = 0; i < a.profile.columns.length; i++) {
      col = a.profile.columns[i];
      if (col.type !== 'numeric' || !col.outliers || !col.outliers.count) continue;
      totalOut += col.outliers.count;
      if (!worst || col.outliers.pct > worst.outliers.pct) worst = col;
    }
    if (totalOut > 0 && cards.length < 6) {
      cards.push({
        cls: 'i-outl', kicker: 'OUTLIERS',
        title: worst.name + ' has extreme values',
        value: fmtIntLocal(worst.outliers.count) + ' flagged',
        note: worst.outliers.count + ' potential outliers (' + worst.outliers.pct.toFixed(1) +
          '% of column) fall outside the IQR fences. Reported only \u2014 nothing was removed.'
      });
    }

    if (!cards.length) {
      cards.push({
        cls: '', kicker: 'OVERVIEW',
        title: 'No notable patterns detected',
        value: fmtIntLocal(a.meta.rows) + ' rows',
        note: 'This dataset is small or very uniform; basic statistics above cover what it contains.'
      });
    }

    return cards.slice(0, 6);
  }

  /* ============================================================
     DOM MOUNTING — one failing chart never breaks the page
     ============================================================ */

  function chartBox(spec) {
    var box = document.createElement('article');
    box.className = 'chart-box';
    box.id = 'chart-' + spec.id;

    var head = '<span class="chart-kind">' + esc(spec.kindLabel) + '</span>' +
      '<p class="chart-title">' + esc(spec.title) + '</p>';
    if (spec.subtitle) head += '<p class="chart-subtitle">' + esc(spec.subtitle) + '</p>';

    var axis = '';
    if (spec.xLabel || spec.yLabel) {
      axis = '<div class="chart-axis">';
      if (spec.xLabel) axis += '<span>X-axis: <strong>' + esc(spec.xLabel) + '</strong></span>';
      if (spec.yLabel) axis += '<span>Y-axis: <strong>' + esc(spec.yLabel) + '</strong></span>';
      axis += '</div>';
    }

    box.innerHTML = head +
      '<div class="chart-canvas"></div>' +
      '<div class="chart-legend" hidden></div>' +
      axis;
    return box;
  }

  function donutLegend(container, spec) {
    var legend = container.querySelector('.chart-legend');
    if (!legend || !spec.legend) return;
    var colIdx = -1;
    for (var i = 0; i < a_profile_cache.columns.length; i++) {
      if ('cat-' + a_profile_cache.columns[i].idx === spec.id) { colIdx = i; break; }
    }
    if (colIdx < 0) return;
    var col = a_profile_cache.columns[colIdx];
    var items = countCategories(currentDatasetRef, col.idx).slice(0, 5);
    var total = 0;
    items.forEach(function (it) { total += it.count; });

    var html = '';
    for (var j = 0; j < items.length; j++) {
      html += '<span><span class="legend-dot" style="background:' +
        PALETTE[j % PALETTE.length] + '"></span>' +
        esc(String(items[j].label).slice(0, 20)) + ' \u00B7 ' +
        ((items[j].count / total) * 100).toFixed(1) + '%</span>';
    }
    legend.innerHTML = html;
    legend.hidden = false;
  }

  function mountCharts(containerId, specs) {
    return mountInto($(containerId), specs);
  }

  /* Renders chart specs into ANY container element (used by the
     Phase 4C dashboard to reuse these exact visualizations). */
  function mountInto(host, specs) {
    var rendered = 0;
    if (!host) return 0;
    host.innerHTML = '';

    for (var i = 0; i < specs.length; i++) {
      var spec = specs[i];
      var box = null;
      try {
        box = chartBox(spec);
        var canvas = box.querySelector('.chart-canvas');
        var svg = spec.draw();          /* may throw -> chart skipped */
        canvas.innerHTML = svg;
        if (spec.legend) donutLegend(box, spec);
        host.appendChild(box);
        rendered++;
      } catch (err) {
        if (box && box.parentNode) box.parentNode.removeChild(box);
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[DataLensX] skipped chart "' + spec.title + '":', err);
        }
      }
    }
    return rendered;
  }

  function renderKpis(kpis) {
    var grid = $('kpi-grid');
    if (!grid) return;
    var html = '';
    for (var i = 0; i < kpis.length; i++) {
      var k = kpis[i];
      html += '<div class="kpi-card">' +
        '<div class="kpi-top"><span class="kpi-icon ' + k.iconClass + '" aria-hidden="true">' +
        k.icon + '</span><span class="kpi-label">' + esc(k.label) + '</span></div>' +
        '<p class="kpi-value">' + esc(k.value) + '</p>' +
        '<p class="kpi-sub">' + esc(k.sub) + '</p></div>';
    }
    grid.innerHTML = html;
  }

  function renderInsightCards(cards) {
    var host = $('insight-cards');
    if (!host) return;
    var html = '';
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      html += '<article class="insight-card">' +
        '<span class="ic-icon ' + c.cls + '" aria-hidden="true">' +
        iconGlyph(c.cls) + '</span>' +
        '<div class="ic-body"><p class="ic-kicker">' + esc(c.kicker) + '</p>' +
        '<h3 class="ic-title">' + esc(c.title) + '</h3>' +
        '<p class="ic-value">' + esc(c.value) + '</p>' +
        '<p class="ic-note">' + esc(c.note) + '</p></div></article>';
    }
    host.innerHTML = html;
  }

  function iconGlyph(cls) {
    if (cls === 'i-rel') return '\u2194';
    if (cls === 'i-group') return '\u2260';
    if (cls === 'i-trend') return '\u2197';
    if (cls === 'i-dist') return '\u223F';
    if (cls === 'i-cat') return '\u25C9';
    if (cls === 'i-outl') return '!';
    return '\u2713';
  }

  /* ============================================================
     PUBLIC ENTRY — called by js/eda.js after Phase 4A completes
     ============================================================ */

  var currentDatasetRef = null;
  var a_profile_cache = null;
  var mounted = false;

  function mount(ds, analysis) {
    if (mounted) return;
    mounted = true;
    currentDatasetRef = ds;
    a_profile_cache = analysis.profile;

    try { renderKpis(buildKpis(ds, analysis)); } catch (e) {
      console.warn('[DataLensX] KPI rendering skipped:', e);
    }
    try { renderInsightCards(buildInsightCards(analysis)); } catch (e) {
      console.warn('[DataLensX] insight rendering skipped:', e);
    }

    var plan = [];
    try { plan = buildChartPlan(ds, analysis); } catch (e) {
      console.warn('[DataLensX] chart planning failed:', e);
    }

    var topSpecs = [], relSpecs = [], distSpecs = [], catSpecs = [],
        trendSpecs = [], outlSpecs = [];
    for (var i = 0; i < plan.length; i++) {
      var sp = plan[i];
      if (sp.topPick) topSpecs.push(sp);
      else if (sp.section === 'rel') relSpecs.push(sp);
      else if (sp.section === 'dist') distSpecs.push(sp);
      else if (sp.section === 'cat') catSpecs.push(sp);
      else if (sp.section === 'trends') trendSpecs.push(sp);
      else if (sp.section === 'outliers') outlSpecs.push(sp);
    }

    var totalRendered = 0;
    totalRendered += mountCharts('viz-top-grid', topSpecs);
    totalRendered += mountCharts('rel-charts', relSpecs);

    if (mountCharts('dist-charts', distSpecs) > 0) {
      var sd = $('sec-dist'); if (sd) sd.hidden = false;
    }
    if (mountCharts('cat-charts', catSpecs) > 0) {
      var sc = $('sec-cat'); if (sc) sc.hidden = false;
    }
    mountCharts('trend-charts', trendSpecs);
    mountCharts('outl-charts', outlSpecs);

    /* never show an empty "Important Visualizations" shell */
    if (totalRendered === 0) {
      var stv = $('sec-topviz');
      if (stv) stv.style.display = 'none';
    }
  }

  window.DataLensXVIZ = {
    mount: mount,
    buildKpis: buildKpis,
    buildInsightCards: buildInsightCards,
    buildChartPlan: buildChartPlan,
    mountInto: mountInto,
    renderKpis: renderKpis,
    renderInsightCards: renderInsightCards,
    binValues: binValues,
    countCategories: countCategories
  };

})();
