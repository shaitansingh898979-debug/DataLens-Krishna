/* ============================================================
   DataLensX — eda-charts.js  (FUTURE PHASE 4 MODULE)
   ------------------------------------------------------------
   Lightweight chart renderers prepared during Phase 3 for the
   upcoming EDA phase. Intentionally NOT loaded by any page yet.

   Consumes the aggregate `charts` object produced by
   js/analyzer.js:

     charts = {
       numeric: [
         { name, min, max, n,
           bins: [ { from, to, count }, ... ] },
         ...
       ],
       categorical: [
         { name, totalUnique,
           items: [ { label, count }, ... ] },   // sorted desc
         ...
       ]
     }

   Public API (window.DataLensXFutureEDA):
     renderHistogram(container, spec, index)
     renderCategoryBars(container, spec)
     renderChartsGrid(container, charts)
   ============================================================ */

(function () {
  'use strict';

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

  function barSvg(items, opts) {
    opts = opts || {};
    var W = opts.w || 320;
    var H = opts.h || 190;
    var L = 34, R = 8, T = 10, B = 34;
    var pw = W - L - R;
    var ph = H - T - B;
    var maxV = niceMax(opts.max || 1);

    var svg = '<svg viewBox="0 0 ' + W + ' ' + H +
      '" preserveAspectRatio="xMidYMid meet" role="img">';

    for (var g = 0; g <= 2; g++) {
      var gy = T + ph - (g / 2) * ph;
      svg += '<line x1="' + L + '" y1="' + gy + '" x2="' + (L + pw) +
        '" y2="' + gy + '" stroke="rgba(148,163,184,0.14)" stroke-width="1"/>';
      svg += '<text x="' + (L - 5) + '" y="' + (gy + 3) +
        '" text-anchor="end" font-size="8" fill="#64748b">' +
        esc(fmtTick(maxV * g / 2)) + '</text>';
    }

    var n = items.length || 1;
    var slot = pw / n;
    var bw = Math.max(2, slot * 0.7);

    items.forEach(function (it, i) {
      var bh = maxV ? (it.value / maxV) * ph : 0;
      var x = L + slot * i + (slot - bw) / 2;
      var y = T + ph - bh;
      svg += '<g><title>' + esc(it.title || it.label) + ': ' + it.value + '</title>' +
        '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + Math.max(bh, 0.5).toFixed(1) +
        '" rx="2" fill="#38bdf8" opacity="0.85"/></g>';
      if (n <= 10 || i % Math.ceil(n / 8) === 0) {
        svg += '<text x="' + (L + slot * i + slot / 2).toFixed(1) +
          '" y="' + (H - 20) + '" text-anchor="end" font-size="7.5" ' +
          'fill="#64748b" transform="rotate(-38 ' +
          (L + slot * i + slot / 2).toFixed(1) + ' ' + (H - 20) + ')">' +
          esc(String(it.label).slice(0, 12)) + '</text>';
      }
    });

    svg += '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) +
      '" y2="' + (T + ph) + '" stroke="rgba(148,163,184,0.35)" stroke-width="1"/>';
    svg += '</svg>';
    return svg;
  }

  /* spec: { name, min, max, n, bins:[{from,to,count}] } */
  function renderHistogram(container, spec) {
    if (!container) return;
    if (!spec || !spec.bins || !spec.bins.length) {
      container.innerHTML =
        '<p class="chart-empty">No distribution data for ' + esc(spec && spec.name) + '.</p>';
      return;
    }
    var maxCount = 0;
    spec.bins.forEach(function (b) { if (b.count > maxCount) maxCount = b.count; });

    var items = spec.bins.map(function (b) {
      return {
        label: fmtTick(b.from),
        value: b.count,
        title: '[' + fmtTick(b.from) + ' \u2013 ' + fmtTick(b.to) + ')'
      };
    });

    container.innerHTML =
      '<div class="future-chart">' +
      '<div class="fc-title">' + esc(spec.name) +
      ' <span class="fc-meta">n=' + (spec.n || 0) + '</span></div>' +
      barSvg(items, { max: maxCount }) +
      '</div>';
  }

  /* spec: { name, totalUnique, items:[{label,count}] } */
  function renderCategoryBars(container, spec) {
    if (!container) return;
    if (!spec || !spec.items || !spec.items.length) {
      container.innerHTML =
        '<p class="chart-empty">No category data for ' + esc(spec && spec.name) + '.</p>';
      return;
    }
    var top = spec.items.slice(0, 10);
    var maxCount = top[0].count;

    container.innerHTML =
      '<div class="future-chart">' +
      '<div class="fc-title">' + esc(spec.name) +
      ' <span class="fc-meta">' + (spec.totalUnique || top.length) + ' unique</span></div>' +
      barSvg(top.map(function (it) {
        return { label: it.label, value: it.count };
      }), { max: maxCount }) +
      '</div>';
  }

  /* charts: { numeric:[], categorical:[] } from analyzer payload */
  function renderChartsGrid(container, charts) {
    if (!container) return;
    container.innerHTML = '';
    charts = charts || {};
    (charts.numeric || []).forEach(function (spec, index) {
      var box = document.createElement('div');
      container.appendChild(box);
      renderHistogram(box, spec, index);
    });
    (charts.categorical || []).forEach(function (spec) {
      var box = document.createElement('div');
      container.appendChild(box);
      renderCategoryBars(box, spec);
    });
    if (!(charts.numeric || []).length && !(charts.categorical || []).length) {
      container.innerHTML = '<p class="chart-empty">No chart aggregates available.</p>';
    }
  }

  window.DataLensXFutureEDA = {
    renderHistogram: renderHistogram,
    renderCategoryBars: renderCategoryBars,
    renderChartsGrid: renderChartsGrid
  };
})();
