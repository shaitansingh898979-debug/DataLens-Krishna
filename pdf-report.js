/* ============================================================
   DataLensX — pdf-report.js  (PHASE 3)
   ------------------------------------------------------------
   Real PDF generation in pure JavaScript — no external library,
   no network calls. Produces a genuine PDF 1.4 document using
   the built-in Helvetica fonts (WinAnsi encoding), so it opens
   in any PDF viewer, fully offline.

   Exposed API:
     DataLensXPdfReport.generate(reportModel) -> Blob

   reportModel = {
     fileName:        'students.csv',
     fileSizeLabel:   '24.31 KB',
     generatedLabel:  '23 Aug 2026, 14:05',
     info:            [['Original Rows', '1,250'], ...],
     issues:          ['Missing values: 42 cells in 3 columns', ...],
     operations:      ['Removed 13 duplicate rows', ...],
     comparisonRows:  [['Rows', '1,250', '1,237'], ...],
     finalScore:      '96%',
     statusText:      'Dataset Cleaning Complete'
   }

   When the Python backend arrives, this module is replaced by a
   server-side report renderer behind the same button.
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
  var NAVY = '0.045 0.07 0.13';
  var LINE_GRAY = '0.82 0.85 0.89';

  /* ---------- text sanitation ---------- */

  var CHAR_MAP = {
    '\u2013': '-', '\u2014': '--', '\u2018': "'", '\u2019': "'",
    '\u201C': '"', '\u201D': '"', '\u2022': '-', '\u2713': '*',
    '\u26A0': '!', '\u2715': 'x', '\u2192': '->', '\u00B7': '-',
    '\u2026': '...', '\u00A0': ' '
  };

  function toLatin1(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var ch = String(str).charAt(i);
      var code = ch.charCodeAt(0);
      if (CHAR_MAP[ch]) { out += CHAR_MAP[ch]; continue; }
      if (code >= 32 && code <= 255) { out += ch; continue; }
      if (code === 10 || code === 9) { out += ' '; continue; }
      out += '?';
    }
    return out;
  }

  function pdfEscape(str) {
    return toLatin1(String(str))
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  /* Approximate Helvetica width factor for wrapping decisions */
  function fitsIn(str, maxWidth, fontSize) {
    return str.length * fontSize * 0.52 <= maxWidth;
  }

  function wrapText(str, maxWidth, fontSize) {
    var words = toLatin1(String(str)).split(/\s+/);
    var lines = [];
    var line = '';

    for (var i = 0; i < words.length; i++) {
      var candidate = line ? line + ' ' + words[i] : words[i];
      if (fitsIn(candidate, maxWidth, fontSize)) {
        line = candidate;
      } else {
        if (line) lines.push(line);
        line = words[i];
        while (!fitsIn(line, maxWidth, fontSize) && line.length > 4) {
          var cut = Math.floor(maxWidth / (fontSize * 0.52));
          lines.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  /* ---------- document builder ---------- */

  function generate(model) {
    var pagesContent = [];
    var currentOps = [];
    var pageNo = 0;
    var y = 0;

    function op(str) { currentOps.push(str); }

    function setFill(color) { op(color + ' rg'); }
    function setStroke(color) { op(color + ' RG'); }
    function lineWidth(w) { op(w + ' w'); }

    function rect(x, yy, w, h, color) {
      setFill(color);
      op(x.toFixed(2) + ' ' + yy.toFixed(2) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f');
    }

    function line(x1, y1, x2, y2, color, width) {
      setStroke(color || LINE_GRAY);
      lineWidth(width || 0.75);
      op(x1.toFixed(2) + ' ' + y1.toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' l S');
    }

    function drawText(x, yy, str, size, fontBold, color) {
      op('BT /' + (fontBold ? 'F2' : 'F1') + ' ' + size + ' Tf ' +
         (color || INK) + ' rg ' +
         x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td (' + pdfEscape(str) + ') Tj ET');
    }

    function drawRightText(xRight, yy, str, size, fontBold, color) {
      var approxW = toLatin1(String(str)).length * size * (fontBold ? 0.56 : 0.5);
      drawText(xRight - approxW, yy, str, size, fontBold, color);
    }

    function newPage(withBanner) {
      if (currentOps.length) {
        drawFooter();
        pagesContent.push(currentOps.join('\n'));
      }
      currentOps = [];
      pageNo++;
      y = PAGE_H - MARGIN;

      if (pageNo > 1) {
        drawText(MARGIN, y, 'DataLensX Cleaning Report', 10, true, MUTED);
        drawRightText(PAGE_W - MARGIN, y, '(continued)', 10, false, MUTED);
        line(MARGIN, y - 8, PAGE_W - MARGIN, y - 8, LINE_GRAY, 0.75);
        y -= 34;
      } else if (withBanner !== false) {
        drawBanner();
      }
    }

    function drawBanner() {
      rect(0, PAGE_H - 108, PAGE_W, 108, NAVY);
      rect(0, PAGE_H - 112, PAGE_W, 4, ACCENT);

      drawText(MARGIN, PAGE_H - 58, 'DATALENSX', 24, true, '1 1 1');
      drawText(MARGIN, PAGE_H - 80, 'Privacy-first data analytics', 10.5, false, ACCENT);
      drawRightText(PAGE_W - MARGIN, PAGE_H - 58, 'CLEANING REPORT', 12, true, '0.85 0.88 0.93');

      y = PAGE_H - 140;
    }

    function ensureSpace(needed) {
      if (y - needed < MARGIN + 46) newPage();
    }

    function sectionHeading(text) {
      ensureSpace(56);
      y -= 14;
      drawText(MARGIN, y, text.toUpperCase(), 11, true, VIOLET);
      y -= 7;
      line(MARGIN, y, PAGE_W - MARGIN, y, LINE_GRAY, 0.75);
      y -= 18;
    }

    function keyValuePair(label, value, colX, colW) {
      var lines = wrapText(value === '' ? '-' : value, colW - 8, 9.5);
      drawText(colX, y, label, 8.5, true, MUTED);
      var ty = y - 13;
      for (var i = 0; i < lines.length; i++) {
        drawText(colX, ty, lines[i], 9.5, false, INK);
        ty -= 12;
      }
      return y - 13 - (lines.length - 1) * 12;
    }

    function bulletItem(text, marker) {
      var lines = wrapText(text, CONTENT_W - 18, 9.5);
      ensureSpace(lines.length * 13 + 6);
      drawText(MARGIN + 2, y, marker || '-', 9.5, true, ACCENT);
      for (var i = 0; i < lines.length; i++) {
        drawText(MARGIN + 16, y, lines[i], 9.5, false, INK);
        y -= 13;
      }
      y -= 3;
    }

    function drawFooter() {
      line(MARGIN, MARGIN + 26, PAGE_W - MARGIN, MARGIN + 26, LINE_GRAY, 0.75);
      drawText(MARGIN, MARGIN + 12, 'Generated locally by DataLensX - no data left your device.', 8.5, false, MUTED);
      drawRightText(PAGE_W - MARGIN, MARGIN + 12, 'Page ' + pageNo, 8.5, false, MUTED);
    }

    /* ----- compose ----- */

    newPage();

    /* Dataset information */
    drawText(MARGIN, y, model.fileName || 'dataset.csv', 15, true, INK);
    y -= 17;
    drawText(MARGIN, y, model.fileSizeLabel || '', 9.5, false, MUTED);
    drawRightText(PAGE_W - MARGIN, y, 'Generated: ' + (model.generatedLabel || ''), 9.5, false, MUTED);
    y -= 10;

    sectionHeading('Dataset Information');
    var colCount = 2;
    var colW = CONTENT_W / colCount;
    var lowestY = y;
    for (var i = 0; i < model.info.length; i += colCount) {
      ensureSpace(40);
      var bottomY = y;
      bottomY = Math.min(bottomY, keyValuePair(model.info[i][0], model.info[i][1], MARGIN, colW));
      if (model.info[i + 1]) {
        bottomY = Math.min(bottomY, keyValuePair(model.info[i + 1][0], model.info[i + 1][1], MARGIN + colW, colW));
      }
      y = bottomY - 10;
    }

    /* Issues */
    sectionHeading('Issues Detected');
    if (!model.issues.length) {
      bulletItem('No data quality issues were detected.', '-');
    } else {
      for (i = 0; i < model.issues.length; i++) {
        var issueText = model.issues[i] && model.issues[i].text ? model.issues[i].text : String(model.issues[i]);
        bulletItem(issueText, model.issues[i] && model.issues[i].ok ? '-' : '!');
      }
    }

    /* Operations */
    sectionHeading('Cleaning Operations Performed');
    if (!model.operations.length) {
      bulletItem('No cleaning operations were required or applied.', '-');
    } else {
      for (i = 0; i < model.operations.length; i++) bulletItem(model.operations[i], '*');
    }

    /* Before / After table */
    sectionHeading('Before vs After Comparison');
    var tableHeaders = ['Metric', 'Before', 'After'];
    var colWidths = [CONTENT_W * 0.46, CONTENT_W * 0.27, CONTENT_W * 0.27];
    var rowH = 22;

    function drawTableRow(cells, yy, bold, fillColor) {
      var x = MARGIN;
      for (var c = 0; c < cells.length; c++) {
        if (fillColor) rect(x, yy - rowH + 6, colWidths[c], rowH, fillColor);
        var tx = x + 10;
        if (c > 0 && !bold) drawRightText(x + colWidths[c] - 10, yy, cells[c], 9.5, bold, INK);
        else drawText(tx, yy, cells[c], 9.5, bold, bold ? INK : INK);
        x += colWidths[c];
      }
    }

    ensureSpace(rowH * 2 + 30);
    drawTableRow(tableHeaders, y, true, '0.93 0.95 0.97');
    y -= rowH;
    for (i = 0; i < model.comparisonRows.length; i++) {
      ensureSpace(rowH + 8);
      drawTableRow(model.comparisonRows[i], y, false, null);
      y -= rowH;
      line(MARGIN, y + 6, PAGE_W - MARGIN, y + 6, LINE_GRAY, 0.5);
    }
    y -= 12;

    /* Final score box */
    ensureSpace(96);
    rect(MARGIN, y - 64, CONTENT_W, 64, '0.94 0.98 0.96');
    setStroke(GREEN); lineWidth(1.2);
    op(MARGIN + ' ' + (y - 64).toFixed(2) + ' ' + CONTENT_W.toFixed(2) + ' 64 re S');
    drawText(MARGIN + 18, y - 26, 'Final Data Quality Score: ' + model.finalScore, 13, true, GREEN);
    drawText(MARGIN + 18, y - 48, model.statusText, 11, false, INK);
    y -= 84;

    /* Footers + close pages */
    drawFooter();
    pagesContent.push(currentOps.join('\n'));
    currentOps = [];

    /* ----- serialize PDF objects ----- */

    var infoId = 5 + pagesContent.length * 2;
    var objects = [];

    objects.push('<< /Type /Catalog /Pages 2 0 R >>');

    var kids = [];
    for (i = 0; i < pagesContent.length; i++) kids.push((5 + i * 2) + ' 0 R');
    objects.push('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + pagesContent.length + ' >>');

    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

    for (i = 0; i < pagesContent.length; i++) {
      objects.push(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H + '] ' +
        '/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + (6 + i * 2) + ' 0 R >>'
      );
      var stream = pagesContent[i];
      objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
    }

    var now = new Date();
    var stamp = now.getUTCFullYear() +
      ('0' + (now.getUTCMonth() + 1)).slice(-2) +
      ('0' + now.getUTCDate()).slice(-2) +
      ('0' + now.getUTCHours()).slice(-2) +
      ('0' + now.getUTCMinutes()).slice(-2) +
      ('0' + now.getUTCSeconds()).slice(-2) + 'Z';
    objects.push('<< /Title (DataLensX Cleaning Report) /Producer (DataLensX Frontend Engine) /CreationDate (D:' + stamp + ') >>');

    /* Emit with byte offsets (all content is Latin-1 safe => length == bytes) */
    var pdf = '%PDF-1.4\n';
    var offsets = [];
    for (i = 0; i < objects.length; i++) {
      offsets.push(pdf.length);
      pdf += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n';
    }

    var xrefStart = pdf.length;
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n';
    pdf += '0000000000 65535 f \n';
    for (i = 0; i < offsets.length; i++) {
      pdf += ('0000000000' + offsets[i]).slice(-10) + ' 00000 n \n';
    }
    pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R /Info ' + infoId + ' 0 R >>\n';
    pdf += 'startxref\n' + xrefStart + '\n%%EOF';

    /* Emit as Latin-1 bytes so every offset stays exactly 1 byte wide
       (a plain JS string would be UTF-8 encoded by Blob and shift them) */
    var bytes = new Uint8Array(pdf.length);
    for (i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xFF;

    return new Blob([bytes], { type: 'application/pdf' });
  }

  window.DataLensXPdfReport = { generate: generate };
})();
