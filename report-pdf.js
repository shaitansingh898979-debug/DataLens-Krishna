/* ============================================================
   DataLensX — report-pdf.js  (PHASE 4C: ANALYSIS REPORT)
   ------------------------------------------------------------
   Pure-JavaScript PDF generation for the INTELLIGENT ANALYSIS
   REPORT — same proven technique as the Phase 3 cleaning
   report (PDF 1.4, built-in Helvetica, WinAnsi, offline).

   Exposed API:
     DataLensXAnalysisPdf.generate(model) -> Blob

   model.blocks is an ordered list:
     { type:'h',      text }                     section heading
     { type:'p',      text }                     paragraph
     { type:'kv',     pairs:[[k,v],...], cols }  key/value grid
     { type:'bullets',items:[...], marker }      bullet list
     { type:'table',  headers, rows, widths }    data table
     { type:'bars',   title, items:[{label,value}], unit }
     { type:'line',   title, points:[{label,value}], unit }
     { type:'corr',   rows:[[pair,rLabel,direction],...] }

   Every value in the model comes from real computed results -
   the renderer itself invents nothing.
   ============================================================ */

(function () {
  'use strict';

  var PAGE_W = 595.28;
  var PAGE_H = 841.89;
  var MARGIN = 50;
  var CONTENT_W = PAGE_W - MARGIN * 2;

  var INK = '0.13 0.16 0.23';
  var MUTED = '0.42 0.47 0.55';
  var ACCENT = '0.22 0.74 0.97';
  var VIOLET = '0.45 0.36 0.90';
  var GREEN = '0.16 0.65 0.44';
  var RED = '0.85 0.30 0.35';
  var NAVY = '0.045 0.07 0.13';
  var LINE_GRAY = '0.82 0.85 0.89';
  var BAR_FILL = '0.78 0.87 0.97';

  /* ---------- text sanitation (mirrors the Phase 3 writer) ---------- */

  var CHAR_MAP = {
    '\u2013': '-', '\u2014': '--', '\u2018': "'", '\u2019': "'",
    '\u201C': '"', '\u201D': '"', '\u2022': '-', '\u2713': '*',
    '\u26A0': '!', '\u2715': 'x', '\u2192': '->', '\u00B7': '-',
    '\u2026': '...', '\u00A0': ' ', '\u2194': '<->', '\u03BC': 'avg',
    '\u2191': 'max', '\u2211': 'sum', '\u2260': '!=', '\u23F1': '',
    '\u25CF': '*', '\u25A6': '#', '\u2197': '^', '\u223F': '~',
    '\u25C9': '*', '\u00D7': 'x', '\u2193': 'v', '\u2195': '<->'
  };

  function toLatin1(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var ch = String(str).charAt(i);
      var code = ch.charCodeAt(0);
      if (CHAR_MAP[ch] !== undefined) { out += CHAR_MAP[ch]; continue; }
      if (code >= 32 && code <= 255) { out += ch; continue; }
      if (code === 10 || code === 9) { out += ' '; continue; }
      out += '?';
    }
    return out;
  }

  var BS = String.fromCharCode(92);

  function pdfEscape(str) {
    var s = toLatin1(String(str));
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === BS) { out += BS + BS; }
      else if (ch === '(') { out += BS + '('; }
      else if (ch === ')') { out += BS + ')'; }
      else { out += ch; }
    }
    return out;
  }

  function fitsIn(str, maxWidth, fontSize) {
    return str.length * fontSize * 0.52 <= maxWidth;
  }

  function wrapText(str, maxWidth, fontSize) {
    var words = toLatin1(String(str)).split(/\s+/);
    var lines = [];
    var line = '';
    for (var i = 0; i < words.length; i++) {
      var cand = line ? line + ' ' + words[i] : words[i];
      if (fitsIn(cand, maxWidth, fontSize)) { line = cand; continue; }
      if (line) lines.push(line);
      line = words[i];
      while (!fitsIn(line, maxWidth, fontSize) && line.length > 4) {
        var cut = Math.floor(maxWidth / (fontSize * 0.52));
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  function round2(v) { return String(Math.round(v * 100) / 100); }

  function fmtIntNum(v) {
    var r = Math.round(v);
    if (Math.abs(v - r) < 1e-9) return r.toLocaleString('en-US');
    return v.toLocaleString('en-US', { maximumFractionDigits: 1 });
  }

  /* ============================================================
     DOCUMENT BUILDER
     ============================================================ */

  function generate(model) {
    var pagesContent = [];
    var currentOps = [];
    var pageNo = 0;
    var y = 0;

    function op(s) { currentOps.push(s); }
    function setFill(c) { op(c + ' rg'); }
    function setStroke(c) { op(c + ' RG'); }
    function lineWidth(w) { op(w + ' w'); }

    function rect(x, yy, w, h, color) {
      setFill(color);
      op(x.toFixed(2) + ' ' + yy.toFixed(2) + ' ' + w.toFixed(2) + ' ' +
        h.toFixed(2) + ' re f');
    }

    function line(x1, y1, x2, y2, color, width) {
      setStroke(color || LINE_GRAY);
      lineWidth(width || 0.75);
      op(x1.toFixed(2) + ' ' + y1.toFixed(2) + ' m ' + x2.toFixed(2) + ' ' +
        y2.toFixed(2) + ' l S');
    }

    function drawText(x, yy, str, size, bold, color) {
      op('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + (color || INK) +
        ' rg ' + x.toFixed(2) + ' ' + yy.toFixed(2) +
        ' Td (' + pdfEscape(str) + ') Tj ET');
    }

    function drawRightText(xRight, yy, str, size, bold, color) {
      var approxW = toLatin1(String(str)).length * size * (bold ? 0.56 : 0.5);
      drawText(xRight - approxW, yy, str, size, bold, color);
    }

    function drawFooter() {
      line(MARGIN, MARGIN + 26, PAGE_W - MARGIN, MARGIN + 26, LINE_GRAY, 0.75);
      drawText(MARGIN, MARGIN + 12,
        'Generated locally by DataLensX - no data left your device.', 8.5, false, MUTED);
      drawRightText(PAGE_W - MARGIN, MARGIN + 12, 'Page ' + pageNo, 8.5, false, MUTED);
    }

    function newPage() {
      if (currentOps.length) {
        drawFooter();
        pagesContent.push(currentOps.join('\n'));
      }
      currentOps = [];
      pageNo++;
      y = PAGE_H - MARGIN;

      if (pageNo > 1) {
        drawText(MARGIN, y, 'DataLensX Intelligent Analysis Report', 10, true, MUTED);
        drawRightText(PAGE_W - MARGIN, y, '(continued)', 10, false, MUTED);
        line(MARGIN, y - 8, PAGE_W - MARGIN, y - 8, LINE_GRAY, 0.75);
        y -= 34;
      } else {
        rect(0, PAGE_H - 108, PAGE_W, 108, NAVY);
        rect(0, PAGE_H - 112, PAGE_W, 4, ACCENT);
        drawText(MARGIN, PAGE_H - 58, 'DATALENSX', 24, true, '1 1 1');
        drawText(MARGIN, PAGE_H - 80, 'Your data, understood automatically.', 10.5, false, ACCENT);
        drawRightText(PAGE_W - MARGIN, PAGE_H - 58, 'ANALYSIS REPORT', 12, true, '0.85 0.88 0.93');
        y = PAGE_H - 140;
      }
    }

    function ensureSpace(needed) {
      if (y - needed < MARGIN + 46) newPage();
    }

    function sectionHeading(text) {
      ensureSpace(56);
      y -= 14;
      drawText(MARGIN, y, toLatin1(text).toUpperCase(), 11, true, VIOLET);
      y -= 7;
      line(MARGIN, y, PAGE_W - MARGIN, y, LINE_GRAY, 0.75);
      y -= 18;
    }

    function paragraph(text) {
      var lines = wrapText(text, CONTENT_W, 9.5);
      ensureSpace(lines.length * 13 + 8);
      for (var i = 0; i < lines.length; i++) {
        drawText(MARGIN, y, lines[i], 9.5, false, INK);
        y -= 13;
      }
      y -= 5;
    }

    function kvPair(label, value, colX, colW) {
      var lines = wrapText(value === '' ? '-' : value, colW - 8, 9.5);
      drawText(colX, y, label, 8.5, true, MUTED);
      var ty = y - 13;
      for (var i = 0; i < lines.length; i++) {
        drawText(colX, ty, lines[i], 9.5, false, INK);
        ty -= 12;
      }
      return y - 13 - (lines.length - 1) * 12;
    }

    function kvGrid(pairs, cols) {
      cols = cols || 2;
      var colW = CONTENT_W / cols;
      for (var i = 0; i < pairs.length; i += cols) {
        ensureSpace(40);
        var bottomY = y;
        bottomY = Math.min(bottomY, kvPair(pairs[i][0], pairs[i][1], MARGIN, colW));
        if (pairs[i + 1]) {
          bottomY = Math.min(bottomY,
            kvPair(pairs[i + 1][0], pairs[i + 1][1], MARGIN + colW, colW));
        }
        y = bottomY - 10;
      }
    }

    function bullets(items, marker) {
      for (var i = 0; i < items.length; i++) {
        var lines = wrapText(items[i], CONTENT_W - 18, 9.5);
        ensureSpace(lines.length * 13 + 6);
        drawText(MARGIN + 2, y, marker || '-', 9.5, true, ACCENT);
        for (var j = 0; j < lines.length; j++) {
          drawText(MARGIN + 16, y, lines[j], 9.5, false, INK);
          y -= 13;
        }
        y -= 3;
      }
    }

    function table(headers, rows, widths) {
      var rowH = 22;
      function row(cells, yy, bold, fill) {
        var x = MARGIN;
        for (var c = 0; c < cells.length; c++) {
          if (fill) rect(x, yy - rowH + 6, widths[c], rowH, fill);
          if (c > 0 && !bold) drawRightText(x + widths[c] - 10, yy, cells[c], 9.5, bold, INK);
          else drawText(x + 10, yy, cells[c], 9.5, bold, INK);
          x += widths[c];
        }
      }
      ensureSpace(rowH * 2 + 30);
      row(headers, y, true, '0.93 0.95 0.97');
      y -= rowH;
      for (var i = 0; i < rows.length; i++) {
        ensureSpace(rowH + 8);
        row(rows[i], y, false, null);
        y -= rowH;
        line(MARGIN, y + 6, PAGE_W - MARGIN, y + 6, LINE_GRAY, 0.5);
      }
      y -= 12;
    }

    /* vertical bar chart drawn from real values */
    function barChart(title, items, unit) {
      ensureSpace(210);
      drawText(MARGIN, y, title, 9.5, true, MUTED);
      y -= 14;

      var chartH = 140, baseY = y - chartH, topY = y - 8;
      var maxV = 0;
      for (var i = 0; i < items.length; i++) if (items[i].value > maxV) maxV = items[i].value;
      maxV = maxV || 1;

      /* y-axis gridlines and labels */
      var ySteps = 4;
      for (var g = 0; g <= ySteps; g++) {
        var gy = topY + (baseY - topY) * (1 - g / ySteps);
        line(MARGIN, gy, PAGE_W - MARGIN, gy, LINE_GRAY, 0.5);
        var yVal = maxV * g / ySteps;
        var yLabel = round2(yVal);
        if (yVal >= 1000) yLabel = fmtIntNum(yVal);
        drawRightText(MARGIN - 4, gy + 3, yLabel, 7, false, MUTED);
      }
      line(MARGIN, baseY, PAGE_W - MARGIN, baseY, LINE_GRAY, 0.75);

      var n = items.length || 1;
      var slot = CONTENT_W / n;
      var bw = Math.min(slot * 0.6, 58);
      bw = Math.max(bw, 8);
      for (i = 0; i < items.length; i++) {
        var bh = (items[i].value / maxV) * (chartH - 16);
        var x = MARGIN + slot * i + (slot - bw) / 2;
        rect(x, baseY + 1, bw, Math.max(bh, 1), BAR_FILL);
        setStroke(ACCENT); lineWidth(0.75);
        op(x.toFixed(2) + ' ' + (baseY + 1).toFixed(2) + ' ' + bw.toFixed(2) + ' ' +
          Math.max(bh, 1).toFixed(2) + ' re S');

        /* value label above bar */
        var valLabel = round2(items[i].value) + (unit || '');
        if (bh > 14) {
          drawRightText(x + bw / 2, baseY + bh + 10, valLabel, 7, true, MUTED);
        } else {
          drawText(x + bw + 3, baseY + Math.max(bh, 1) + 10, valLabel, 7, true, MUTED);
        }

        /* x-axis label */
        var lblMaxW = slot - 4;
        var lbl = items[i].label;
        var maxChars = Math.max(2, Math.floor(lblMaxW / 4.2));
        lbl = lbl.length > maxChars ? lbl.slice(0, maxChars - 1) + '\u2026' : lbl;
        drawText(MARGIN + slot * i + (slot - lbl.length * 4.2) / 2, baseY - 12, lbl, 7, false, MUTED);
      }
      y = baseY - 28;
    }

    /* trend line from aggregated real points */
    function lineChart(title, points, unit) {
      ensureSpace(210);
      drawText(MARGIN, y, title, 9.5, true, MUTED);
      y -= 14;

      var chartH = 140, baseY = y - chartH, topY = y - 8;
      var minV = Infinity, maxV = -Infinity;
      for (var i = 0; i < points.length; i++) {
        if (points[i].value < minV) minV = points[i].value;
        if (points[i].value > maxV) maxV = points[i].value;
      }
      if (!(maxV > minV)) maxV = minV + 1;
      var span = maxV - minV;
      minV -= span * 0.1; maxV += span * 0.1;

      /* y-axis gridlines and labels */
      var ySteps = 4;
      for (var g = 0; g <= ySteps; g++) {
        var gy = topY + (baseY - topY) * (1 - g / ySteps);
        line(MARGIN, gy, PAGE_W - MARGIN, gy, LINE_GRAY, 0.5);
        var yVal = minV + (maxV - minV) * g / ySteps;
        var yLabel = round2(yVal);
        if (Math.abs(yVal) >= 1000) yLabel = fmtIntNum(yVal);
        drawRightText(MARGIN - 4, gy + 3, yLabel, 7, false, MUTED);
      }
      line(MARGIN, baseY, PAGE_W - MARGIN, baseY, LINE_GRAY, 0.75);

      var padX = 14;
      function px(idx) { return MARGIN + padX + (idx / Math.max(points.length - 1, 1)) * (CONTENT_W - padX * 2); }
      function py(v) { return baseY - ((v - minV) / (maxV - minV)) * (baseY - topY); }

      /* area fill */
      setFill(ACCENT);
      op('0.22 0.74 0.97 rg');
      op(px(0).toFixed(2) + ' ' + baseY.toFixed(2) + ' m');
      for (i = 0; i < points.length; i++) {
        op(px(i).toFixed(2) + ' ' + py(points[i].value).toFixed(2) + ' l');
      }
      op(px(points.length - 1).toFixed(2) + ' ' + baseY.toFixed(2) + ' l f');

      /* line segments */
      for (i = 1; i < points.length; i++) {
        line(px(i - 1), py(points[i - 1].value), px(i), py(points[i].value), ACCENT, 1.6);
      }
      /* data point dots */
      setFill(ACCENT);
      for (i = 0; i < points.length; i++) {
        op((px(i) - 2).toFixed(2) + ' ' + (py(points[i].value) - 2).toFixed(2) +
          ' 4 4 re f');
      }

      /* x-axis labels — show every Nth, always show first and last */
      var maxLabels = Math.min(points.length, 8);
      var step = Math.max(1, Math.ceil(points.length / maxLabels));
      for (i = 0; i < points.length; i += step) {
        var lbl = String(points[i].label).slice(0, 14);
        drawText(px(i) - lbl.length * 2.1, baseY - 12, lbl, 7, false, MUTED);
      }
      if ((points.length - 1) % step !== 0) {
        var lastLbl = String(points[points.length - 1].label).slice(0, 14);
        drawText(px(points.length - 1) - lastLbl.length * 2.1, baseY - 12, lastLbl, 7, false, MUTED);
      }

      /* last value annotation */
      drawRightText(PAGE_W - MARGIN, topY + 4,
        'Last: ' + round2(points[points.length - 1].value) + (unit || ''), 7.5, true, GREEN);

      /* min/max annotations */
      var minIdx = 0, maxIdx = 0;
      for (i = 0; i < points.length; i++) {
        if (points[i].value < points[minIdx].value) minIdx = i;
        if (points[i].value > points[maxIdx].value) maxIdx = i;
      }
      if (maxIdx !== points.length - 1) {
        drawText(px(maxIdx) + 5, py(points[maxIdx].value) - 3,
          'Peak: ' + round2(points[maxIdx].value), 6.5, true, GREEN);
      }
      if (minIdx !== 0 && minIdx !== maxIdx) {
        drawText(px(minIdx) + 5, py(points[minIdx].value) - 3,
          'Low: ' + round2(points[minIdx].value), 6.5, true, RED);
      }

      y = baseY - 28;
    }

    /* correlation summary rows with strength color chips */
    function corrRows(rows) {
      for (var i = 0; i < rows.length; i++) {
        ensureSpace(20);
        var r = rows[i];
        var pos = String(r[2]).toLowerCase().indexOf('positive') >= 0;
        rect(MARGIN, y - 3, 3.2, 11, pos ? GREEN : RED);
        drawText(MARGIN + 10, y, r[0], 9.5, true, INK);
        drawText(MARGIN + 250, y, r[1], 9.5, false, INK);
        drawRightText(PAGE_W - MARGIN, y, r[2], 9, false, pos ? GREEN : RED);
        y -= 17;
      }
      y -= 6;
    }

    /* ---------- walk the ordered blocks ---------- */

    newPage();
    drawText(MARGIN, y, model.reportTitle || 'INTELLIGENT DATA ANALYSIS REPORT', 15, true, INK);
    y -= 18;

    /* cover metadata */
    var metaLines = [];
    if (model.fileName) metaLines.push('Dataset: ' + model.fileName);
    if (model.fileType) metaLines.push('File type: ' + model.fileType);
    metaLines.push('Generated: ' + (model.generatedLabel || new Date().toLocaleString()));
    for (var mi = 0; mi < metaLines.length; mi++) {
      drawText(MARGIN, y, metaLines[mi], 9, false, MUTED);
      y -= 13;
    }
    y -= 4;
    /* privacy note */
    rect(MARGIN, y - 18, CONTENT_W, 22, '0.93 0.95 0.97');
    drawText(MARGIN + 8, y - 5, 'Privacy: All analysis was performed locally in your browser. No data was sent to any server.', 8, false, MUTED);
    y -= 28;

    var blocks = model.blocks || [];
    for (var b = 0; b < blocks.length; b++) {
      var blk = blocks[b];
      if (blk.type === 'h') sectionHeading(blk.text);
      else if (blk.type === 'p') paragraph(blk.text);
      else if (blk.type === 'kv') kvGrid(blk.pairs, blk.cols);
      else if (blk.type === 'bullets') bullets(blk.items, blk.marker);
      else if (blk.type === 'table') table(blk.headers, blk.rows, blk.widths);
      else if (blk.type === 'bars' && blk.items && blk.items.length) {
        barChart(blk.title || '', blk.items, blk.unit || '');
      } else if (blk.type === 'line' && blk.points && blk.points.length > 1) {
        lineChart(blk.title || '', blk.points, blk.unit || '');
      } else if (blk.type === 'corr' && blk.rows && blk.rows.length) {
        corrRows(blk.rows);
      }
    }

    drawFooter();
    pagesContent.push(currentOps.join('\n'));
    currentOps = [];

    /* ---------- serialize (same proven scheme as Phase 3) ---------- */
    var infoId = 5 + pagesContent.length * 2;
    var objects = [];

    objects.push('<< /Type /Catalog /Pages 2 0 R >>');
    var kids = [];
    for (b = 0; b < pagesContent.length; b++) kids.push((5 + b * 2) + ' 0 R');
    objects.push('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' +
      pagesContent.length + ' >>');
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    for (b = 0; b < pagesContent.length; b++) {
      objects.push(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] ' +
        '/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (6 + b * 2) + ' 0 R >>'
      );
      var stream = pagesContent[b];
      objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
    }

    var now = new Date();
    var stamp = now.getUTCFullYear() +
      ('0' + (now.getUTCMonth() + 1)).slice(-2) +
      ('0' + now.getUTCDate()).slice(-2) +
      ('0' + now.getUTCHours()).slice(-2) +
      ('0' + now.getUTCMinutes()).slice(-2) +
      ('0' + now.getUTCSeconds()).slice(-2) + 'Z';
    objects.push('<< /Title (DataLensX Intelligent Analysis Report) ' +
      '/Producer (DataLensX Frontend Engine) /CreationDate (D:' + stamp + ') >>');

    var pdf = '%PDF-1.4\n';
    var offsets = [];
    for (b = 0; b < objects.length; b++) {
      offsets.push(pdf.length);
      pdf += (b + 1) + ' 0 obj\n' + objects[b] + '\nendobj\n';
    }

    var xrefStart = pdf.length;
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
    for (b = 0; b < offsets.length; b++) {
      pdf += ('0000000000' + offsets[b]).slice(-10) + ' 00000 n \n';
    }
    pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R /Info ' +
      infoId + ' 0 R >>\nstartxref\n' + xrefStart + '\n%%EOF';

    var bytes = new Uint8Array(pdf.length);
    for (b = 0; b < pdf.length; b++) bytes[b] = pdf.charCodeAt(b) & 0xFF;
    return new Blob([bytes], { type: 'application/pdf' });
  }

  window.DataLensXAnalysisPdf = { generate: generate };
})();
