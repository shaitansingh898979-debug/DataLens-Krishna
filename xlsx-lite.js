/* ============================================================
   DataLensX  xlsx-lite.js  worksheet reader  NO DEPENDENCIES
   Converts .xlsx / .xls into { headers:[], rows:[] } so the
   existing CSV pipeline treats Excel identically to CSV.
   Nothing leaves the device.  Pure ES5, zero external libs.
   ============================================================ */
(function () {
  'use strict';
  var exports = {};
  if (typeof module === 'object' && module) module.exports = exports;
  if (typeof window === 'object') window.DataLensXXlsx = exports;

  /* ---- tiny byte helpers ---- */
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | ((b[o + 3] << 24) >>> 0)) >>> 0; }
  function f64(b, o) {
    var buf = new ArrayBuffer(8);
    var dv = new DataView(buf);
    dv.setUint32(0, u32(b, o), true);
    dv.setUint32(4, u32(b, o + 4), true);
    return dv.getFloat64(0, true);
  }
  function latin1(b, o, n) { var s = ''; for (var i = 0; i < n; i++) s += String.fromCharCode(b[o + i]); return s; }
  function utf16(b, o, n) {
    var s = '';
    for (var i = 0; i < n; i++) { var ch = b[o + i * 2] | (b[o + i * 2 + 1] << 8); s += String.fromCharCode(ch); }
    return s;
  }

  /* ============================================================
     INFLATE  raw DEFLATE (RFC1951) -- puff-style port
     ============================================================ */
  function inflateRaw(data) {
    var inPos = 0, bitBuf = 0, bitCnt = 0;
    var out = [];
    var final = 0;

    function bits(n) {
      if (!n) return 0;
      while (bitCnt < n) {
        if (inPos >= data.length) break;
        bitBuf |= data[inPos++] << bitCnt;
        bitCnt += 8;
      }
      var v = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCnt -= n;
      return v;
    }

    function codes(lens) {
      var counts = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      var symbols = [];
      var maxLen = 0;
      var i;
      for (i = 0; i < lens.length; i++) {
        var l = lens[i];
        if (l > 0 && l <= 15) { counts[l]++; if (l > maxLen) maxLen = l; }
      }
      if (maxLen === 0) return { count: counts, symbol: [] };
      var syms = [];
      var nextCode = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      var code = 0;
      for (i = 1; i <= 15; i++) {
        code = (code + counts[i - 1]) << 1;
        nextCode[i] = code;
      }
      for (i = 0; i < lens.length; i++) {
        var ln = lens[i];
        if (ln > 0 && ln <= 15) {
          syms[nextCode[ln]++] = i;
        }
      }
      return { count: counts, symbol: syms };
    }

    function decode(h) {
      var code = 0, first = 0, index = 0;
      for (var len = 1; len <= 15; len++) {
        code |= bits(1);
        var cnt = h.count[len];
        if (code - first < cnt) {
          return h.symbol[index + (code - first)];
        }
        index += cnt;
        first += cnt;
        first <<= 1;
        code <<= 1;
      }
      return -1;
    }

    var lensBuf = [];
    var FIXED_L, FIXED_D;

    function fixedLens() {
      if (FIXED_L) return;
      var l = [], i;
      for (i = 0; i <= 143; i++) l.push(8);
      for (i = 144; i <= 255; i++) l.push(9);
      for (i = 256; i <= 279; i++) l.push(7);
      for (i = 280; i <= 287; i++) l.push(8);
      FIXED_L = codes(l);
      var d = []; for (i = 0; i <= 31; i++) d.push(5);
      FIXED_D = codes(d);
    }

    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT  = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT  = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

    var ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

    function decodeBlock(lh, dh) {
      for (;;) {
        var sym = decode(lh);
        if (sym < 0) break;
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          return;
        } else {
          var li = sym - 257;
          if (li >= LBASE.length) li = LBASE.length - 1;
          var len = LBASE[li] + bits(LEXT[li]);
          var dsym = decode(dh);
          if (dsym < 0) break;
          var dist = DBASE[dsym] + bits(DEXT[dsym]);
          var start = out.length - dist;
          for (var k = 0; k < len; k++) {
            out.push(out[start + k] | 0);
          }
        }
      }
    }

    while (!final) {
      final = bits(1);
      var type = bits(2);

      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        inPos += (inPos & 1);
        var flen = u16(data, inPos); inPos += 2;
        var fnlen = u16(data, inPos); inPos += 2;
        inPos += fnlen;
        for (var i = 0; i < flen; i++) out.push(data[inPos++]);

      } else if (type === 1 || type === 2) {
        fixedLens();
        var lh, dh;
        if (type === 1) {
          lh = FIXED_L; dh = FIXED_D;
        } else {
          var hlit = bits(5) + 257;
          var hdist = bits(5) + 1;
          var hclen = bits(4) + 4;
          var clLens = [];
          for (var i = 0; i < 19; i++) clLens.push(0);
          for (var i = 0; i < hclen; i++) clLens[ORDER[i]] = bits(3);
          var clH = codes(clLens);
          var total = hlit + hdist;
          var lens = [];
          var n = 0;
          while (n < total) {
            var s = decode(clH);
            if (s < 0) break;
            if (s <= 15) {
              lens.push(s); n++;
            } else if (s === 16) {
              var c = 3 + bits(2); var prev = lens.length ? lens[lens.length - 1] : 0;
              while (c-- && n < total) { lens.push(prev); n++; }
            } else if (s === 17) {
              var c = 3 + bits(3);
              while (c-- && n < total) { lens.push(0); n++; }
            } else {
              var c = 11 + bits(7);
              while (c-- && n < total) { lens.push(0); n++; }
            }
          }
          lh = codes(lens.slice(0, hlit));
          dh = codes(lens.slice(hlit, hlit + hdist));
        }
        decodeBlock(lh, dh);
      } else {
        break;
      }
    }
    return new Uint8Array(out);
  }

  /* ============================================================
     ZIP reader
     ============================================================ */
  function readZip(u8) {
    var len = u8.length;
    var end = len - 22;
    var cdStart = 0, cdCount = 0;
    for (var i = end; i >= Math.max(0, len - 65557); i--) {
      if (u32(u8, i) === 0x06054b50) {
        cdCount = u16(u8, i + 10);
        cdStart = u32(u8, i + 16);
        break;
      }
    }
    if (!cdCount && !cdStart) return null;
    var p = cdStart;
    var files = {};
    for (var e = 0; e < cdCount && p + 46 <= len; e++) {
      if (u32(u8, p) !== 0x02014b50) break;
      var method = u16(u8, p + 10);
      var csize = u32(u8, p + 20);
      var usize = u32(u8, p + 24);
      var nl = u16(u8, p + 28);
      var el = u16(u8, p + 30);
      var cl = u16(u8, p + 32);
      var lho = u32(u8, p + 42);
      var name = latin1(u8, p + 46, nl);
      p += 46 + nl + el + cl;
      var ln = u16(u8, lho + 26);
      var lee = u16(u8, lho + 28);
      var dStart = lho + 30 + ln + lee;
      var comp = u8.slice(dStart, dStart + csize);
      var raw;
      if (method === 0) {
        raw = comp;
      } else if (method === 8) {
        try { raw = inflateRaw(comp); } catch (e) { raw = null; }
      }
      if (raw) files[name] = raw;
    }
    return files;
  }

  /* ---- XML helpers ---- */
  function decodeXml(s) {
    return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); }).replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
  }

  function tagAttr(tag) {
    var attrs = {};
    tag.replace(/(\w[\w\-:]*)(?:\s*=\s*"([^"]*)")/g, function (m, k, v) { attrs[k] = v || ''; });
    return attrs;
  }

  function xmlFind(xml, tag) {
    var re = new RegExp('<' + tag + '[\\s>]([\\s\\S]*?)</' + tag + '>', 'i');
    var m = re.exec(xml);
    return m ? m[1] : null;
  }

  function xmlFindAll(xml, tag) {
    var re = new RegExp('<' + tag + '[^>]*>', 'gi');
    var arr = [];
    var m;
    while ((m = re.exec(xml)) !== null) arr.push(m[0]);
    return arr;
  }

  function getTagText(tagXml) {
    var m = />([\s\S]*)<\//.exec(tagXml);
    if (!m) return '';
    return decodeXml(m[1].replace(/<[^>]*>/g, ''));
  }

  function sheetCellValue(cellXml, sst) {
    var a = tagAttr(/<c([^>]*)/i.exec(cellXml)[1] || '');
    var t = a.t || '';
    var vMatch = /<v>([^<]*)<\/v>/i.exec(cellXml);
    var vRaw = vMatch ? vMatch[1] : '';
    if (t === 's') return sst ? (sst[parseInt(vRaw, 10)] || '') : '';
    if (t === 'inlineStr') {
      var ism = /<is>([\s\S]*?)<\/is>/i.exec(cellXml);
      if (ism) { var tm = /<t[^>]*>([\s\S]*?)<\/t>/i.exec(ism[1]); return tm ? decodeXml(tm[1].replace(/<[^>]*>/g, '')) : ''; }
      return '';
    }
    if (t === 'b') return vRaw === '1' ? 'TRUE' : 'FALSE';
    if (t === 'str' || t === 'inlineStr') return vRaw;
    if (t === 'e') return '';
    return vRaw;
  }

  function colToIdx(ref) {
    var m = /^([A-Z]+)/.exec(ref);
    if (!m) return 0;
    var n = 0;
    for (var i = 0; i < m[1].length; i++) { n = n * 26 + (m[1].charCodeAt(i) - 64); }
    return n - 1;
  }

  function excelDateStr(serial) {
    var ms = Math.round((serial - 25569) * 86400000);
    var d = new Date(ms);
    if (isNaN(d.getTime())) return serial;
    var y = d.getUTCFullYear();
    var mo = ('0' + (d.getUTCMonth() + 1)).slice(-2);
    var dd = ('0' + d.getUTCDate()).slice(-2);
    return y + '-' + mo + '-' + dd;
  }

  function isDateFmt(fmtCode) {
    if (!fmtCode) return false;
    var clean = fmtCode.replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, '');
    return /[dDyY]/.test(clean);
  }
  function fmtHasTime(fmtCode) {
    if (!fmtCode) return false;
    var clean = fmtCode.replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, '');
    return /[hHsS]/.test(clean);
  }

  /* ============================================================
     XLSX path
     ============================================================ */
  function parseXlsx(u8) {
    var zf = readZip(u8);
    if (!zf) return null;

    var wbXml = null;
    for (var k in zf) { if (/xl[/\\]workbook\.xml$/i.test(k)) { wbXml = new TextDecoder('utf-8').decode(zf[k]); break; } }
    if (!wbXml) return null;

    var relsXml = null;
    for (var k in zf) { if (/xl[/\\]_rels[/\\]workbook\.xml\.rels$/i.test(k)) { relsXml = new TextDecoder('utf-8').decode(zf[k]); break; } }

    var ssXml = null;
    for (var k in zf) { if (/xl[/\\]sharedStrings\.xml$/i.test(k)) { ssXml = new TextDecoder('utf-8').decode(zf[k]); break; } }
    var sst = [];
    if (ssXml) {
      var siBlocks = ssXml.split(/<\/si>/i);
      for (var i = 0; i < siBlocks.length; i++) {
        var tms = siBlocks[i].match(/<t[^>]*>([\s\S]*?)<\/t>/gi);
        var txt = '';
        if (tms) { for (var j = 0; j < tms.length; j++) { var m = />([\s\S]*)</.exec(tms[j]); if (m) txt += decodeXml(m[1]); } }
        else { txt = decodeXml(siBlocks[i].replace(/<[^>]*>/g, '')); }
        sst.push(txt);
      }
    }

    var styleXml = null;
    for (var k in zf) { if (/xl[/\\]styles\.xml$/i.test(k)) { styleXml = new TextDecoder('utf-8').decode(zf[k]); break; } }
    var xfDates = [];
    if (styleXml) {
      var customNumFmts = {};
      styleXml.replace(/<numFmt[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"/gi, function (m, id, code) { customNumFmts[id] = code; });
      styleXml.replace(/<numFmt[^>]*formatCode="([^"]*)"[^>]*numFmtId="(\d+)"[^>]*/gi, function (m, code, id) { customNumFmts[id] = code; });
      var xfBlock = xmlFind(styleXml, 'cellXfs') || '';
      var xfMatches = xfBlock.match(/<xf\b[^>]*numFmtId="(\d+)"/gi) || [];
      for (var i = 0; i < xfMatches.length; i++) {
        var nm = /numFmtId="(\d+)/.exec(xfMatches[i]);
        var id = nm ? parseInt(nm[1], 10) : 0;
        var isDate = (id >= 14 && id <= 22) || (id >= 45 && id <= 47);
        if (!isDate && customNumFmts[id]) isDate = isDateFmt(customNumFmts[id]);
        xfDates.push(isDate);
      }
    }

    var relMap = {};
    if (relsXml) {
      relsXml.replace(/<Relationship\b([^>]*)>/gi, function (m, attrs) {
        var a = tagAttr(attrs);
        if (a.Id && a.Target) relMap[a.Id] = a.Target;
      });
    }

    var sheets = xmlFindAll(wbXml, 'sheet');
    var sheetRid = null;
    if (sheets.length > 0) {
      var sa = tagAttr(sheets[0].replace(/<sheet\s*/i, '<'));
      sheetRid = sa['r:id'] || sa['ns2:id'] || sa['r:id'];
    }
    var sheetPath = 'xl/worksheets/sheet1.xml';
    if (sheetRid && relMap[sheetRid]) {
      var rt = relMap[sheetRid];
      sheetPath = rt.indexOf('/') === 0 ? rt.substring(1) : 'xl/' + rt;
    }

    var sheetXml = null;
    for (var k in zf) {
      if (k.replace(/\\/g, '/') === sheetPath || k.toLowerCase() === sheetPath.toLowerCase()) {
        sheetXml = new TextDecoder('utf-8').decode(zf[k]);
        break;
      }
    }
    if (!sheetXml) {
      for (var k in zf) {
        if (/xl[/\\]worksheets[/\\]sheet1\.xml$/i.test(k)) {
          sheetXml = new TextDecoder('utf-8').decode(zf[k]);
          break;
        }
      }
    }
    if (!sheetXml) return null;

    var cells = {};
    var maxR = 0, maxC = 0;
    var rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
    var rowM;
    while ((rowM = rowRe.exec(sheetXml)) !== null) {
      var cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/gi;
      var cellM;
      while ((cellM = cellRe.exec(rowM[1])) !== null) {
        var ca = tagAttr(cellM[1] || '');
        var ref = ca.r || '';
        if (!ref) continue;
        var ri = parseInt((/(\d+)$/.exec(ref) || [0, 0])[1], 10) - 1;
        var ci = colToIdx(ref);
        var val = sheetCellValue('<c' + (cellM[1] || '') + (cellM[2] !== undefined ? '>' + cellM[2] + '</c>' : '/>'), sst);
        if (val !== '' && val !== undefined) {
          if (ca.s) {
            var sidx = parseInt(ca.s, 10);
            if (xfDates[sidx] && val !== '' && !isNaN(parseFloat(val))) {
              val = excelDateStr(parseFloat(val));
            }
          }
          cells[ri + ',' + ci] = val;
          if (ri + 1 > maxR) maxR = ri + 1;
          if (ci + 1 > maxC) maxC = ci + 1;
        }
      }
    }

    var rows = [];
    for (var r = 0; r < maxR; r++) {
      var row = [];
      for (var c = 0; c < maxC; c++) {
        var v = cells[r + ',' + c];
        row.push(v !== undefined ? v : '');
      }
      rows.push(row);
    }
    return trimGrid(rows);
  }

  /* ============================================================
     SpreadsheetML 2003 (.xls XML)
     ============================================================ */
  function parseSML(text) {
    if (!/<Workbook/i.test(text)) return null;
    var cells = {};
    var maxR = 0, maxC = 0;
    var rowRe = /<(?:\w+:)?Row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Row>/gi;
    var rowM;
    while ((rowM = rowRe.exec(text)) !== null) {
      var ri = -1;
      var rowTag = rowM[0];
      var rm = /ss:Index="(\d+)"/.exec(rowTag);
      if (rm) ri = parseInt(rm[1], 10) - 1;
      else ri = Math.max(maxR, 0);
      var cellRe = /<(?:\w+:)?Cell\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/gi;
      var cellM;
      var ci = 0;
      while ((cellM = cellRe.exec(rowM[1])) !== null) {
        var ca = cellM[1] || '';
        var idxM = /ss:Index="(\d+)"/.exec(ca);
        if (idxM) ci = parseInt(idxM[1], 10) - 1;
        var dataM = /<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/i.exec(cellM[2] || '');
        var val = dataM ? decodeXml(dataM[1].replace(/<[^>]*>/g, '')).trim() : '';
        if (val !== '') {
          cells[ri + ',' + ci] = val;
          if (ri + 1 > maxR) maxR = ri + 1;
          if (ci + 1 > maxC) maxC = ci + 1;
        }
        ci++;
      }
      if (ri >= maxR) maxR = ri + 1;
    }
    var rows = [];
    for (var r = 0; r < maxR; r++) {
      var row = [];
      for (var c = 0; c < maxC; c++) {
        var v = cells[r + ',' + c];
        row.push(v !== undefined ? v : '');
      }
      rows.push(row);
    }
    return maxR > 0 ? trimGrid(rows) : null;
  }

  /* ============================================================
     HTML-table .xls
     ============================================================ */
  function parseHtml(text) {
    if (!/<table/i.test(text)) return null;
    var doc;
    try { doc = new DOMParser().parseFromString(text, 'text/html'); } catch (e) { return null; }
    var table = doc.querySelector('table');
    if (!table) return null;
    var trs = table.querySelectorAll('tr');
    if (!trs.length) return null;
    var rows = [];
    for (var i = 0; i < trs.length; i++) {
      var cells = trs[i].querySelectorAll('td, th');
      var row = [];
      for (var j = 0; j < cells.length; j++) {
        row.push(cells[j].textContent.trim());
      }
      rows.push(row);
    }
    return rows.length ? trimGrid(rows) : null;
  }

  /* ============================================================
     BIFF8 binary .xls (best-effort)
     ============================================================ */
  function parseBIFF(u8) {
    if (u8.length < 512) return null;
    if (u8[0] !== 0xD0 || u8[1] !== 0xCF) return null;
    var sectorShift = u16(u8, 30);
    var ssz = 1 << sectorShift;
    var dirFirst = u32(u8, 48);
    var fatCount = u32(u8, 44);
    var difatFirst = u32(u8, 68);
    var difatCount = u32(u8, 72);
    var miniCutoff = u32(u8, 56);
    var miniFatStart = u32(u8, 60);
    var miniSecSize = 64;
    var fatIds = [];
    for (var i = 0; i < 109; i++) {
      var v = u32(u8, 76 + i * 4);
      if (v < 0xFFFFFFFC) fatIds.push(v);
    }
    if (difatFirst < 0xFFFFFFFC) {
      var s = difatFirst, guard = 0;
      while (s < 0xFFFFFFFC && guard++ < 1000) {
        var off = (s + 1) * ssz;
        var per = ssz >> 2;
        for (var j = 0; j < per - 1; j++) {
          var v = u32(u8, off + j * 4);
          if (v < 0xFFFFFFFC) fatIds.push(v);
        }
        var nxt = u32(u8, off + (per - 1) * 4);
        s = nxt < 0xFFFFFFFC ? nxt : -1;
      }
    }
    var fatFlat = [];
    for (var i = 0; i < fatIds.length; i++) {
      var off = (fatIds[i] + 1) * ssz;
      var per = ssz >> 2;
      for (var j = 0; j < per; j++) {
        fatFlat.push(u32(u8, off + j * 4));
      }
    }
    function chain(start, maxSz) {
      var res = [], s = start, guard = 0;
      while (s < 0xFFFFFFFA && res.length < (maxSz || 100000) && guard++ < 100000) {
        res.push(s);
        s = fatFlat[s] !== undefined ? fatFlat[s] : 0xFFFFFFFA;
      }
      return res;
    }
    function chainBytes(start, size) {
      var secs = chain(start, 20000);
      var bytes = [];
      for (var i = 0; i < secs.length; i++) {
        var off = (secs[i] + 1) * ssz;
        for (var j = 0; j < ssz; j++) {
          if (bytes.length < size) bytes.push(u8[off + j]);
          else break;
        }
        if (bytes.length >= size) break;
      }
      return bytes;
    }
    var miniFatFlat = [];
    if (miniFatStart < 0xFFFFFFFA) {
      var mSecs = chain(miniFatStart, 1000);
      for (var i = 0; i < mSecs.length; i++) {
        var off = (mSecs[i] + 1) * ssz;
        for (var j = 0; j < ssz; j += 4) {
          miniFatFlat.push(u32(u8, off + j));
        }
      }
    }
    function miniChainBytes(start, size) {
      var res = [], s = start, guard = 0;
      while (s < 0xFFFFFFFA && guard++ < 100000) {
        res.push(s);
        s = miniFatFlat[s] !== undefined ? miniFatFlat[s] : 0xFFFFFFFA;
      }
      var bytes = [];
      for (var i = 0; i < res.length; i++) {
        var off = (res[i] + 1) * ssz + 0;
        for (var j = 0; j < miniSecSize; j++) {
          bytes.push(u8[off + j]);
        }
      }
      return bytes.slice(0, size);
    }
    var dirSecs = chain(dirFirst, 1000);
    var dirBytes = [];
    for (var i = 0; i < dirSecs.length; i++) {
      var off = (dirSecs[i] + 1) * ssz;
      for (var j = 0; j < ssz; j++) dirBytes.push(u8[off + j]);
    }
    var entries = [];
    for (var i = 0; i < dirBytes.length; i += 128) {
      if (i + 128 > dirBytes.length) break;
      var cbName = u16(dirBytes, i + 64);
      var name = utf16(dirBytes, i, Math.floor(cbName / 2)).replace(/\0/g, '');
      var type = dirBytes[i + 66];
      var startSec = u32(dirBytes, i + 116);
      var sizeLow = u32(dirBytes, i + 120);
      entries.push({ name: name, type: type, start: startSec, size: sizeLow });
    }
    if (entries.length < 2) return null;
    var root = entries[0];
    var miniStreamBytes = [];
    if (root.start < 0xFFFFFFFA) {
      miniStreamBytes = chainBytes(root.start, root.size);
    }
    function readStream(entry) {
      if (entry.size === 0) return [];
      if (entry.size >= miniCutoff || entry.type === 5) {
        return chainBytes(entry.start, entry.size);
      }
      return miniChainBytes(entry.start, entry.size);
    }
    var wbEntry = null;
    for (var i = 1; i < entries.length; i++) {
      var nm = entries[i].name.toLowerCase();
      if (entries[i].type === 2 && (nm === 'workbook' || nm === 'book')) {
        wbEntry = entries[i]; break;
      }
    }
    if (!wbEntry) return null;
    var wb = new Uint8Array(readStream(wbEntry));
    var cells = {};
    var maxR = 0, maxC = 0;
    var sst = [];
    var pos = 0;
    while (pos + 4 <= wb.length) {
      var id = u16(wb, pos);
      var len = u16(wb, pos + 2);
      var body = pos + 4;
      var nb = body + len;
      if (nb > wb.length) break;
      if (id === 0x000A) { break; }
      if (id === 0x00FC) {
        var cnt = u32(wb, body + 4);
        var o = body + 8;
        var read = 0;
        while (read < cnt && o + 3 < nb) {
          var cch = u16(wb, o);
          var grbit = wb[o + 2];
          o += 3;
          var compressed = grbit & 1;
          var rich = (grbit & 8) ? u16(wb, o) : 0;
          var farEast = (grbit & 4) ? u32(wb, o + (rich ? 2 : 0)) : 0;
          var strStart = o + (rich ? 2 : 0) + (farEast ? 4 : 0);
          var str;
          if (compressed) {
            str = latin1(wb, strStart, cch);
          } else {
            str = utf16(wb, strStart, cch);
          }
          sst.push(str);
          o = strStart + (compressed ? cch : cch * 2);
          read++;
        }
      }
      if (id === 0x0209 || id === 0x0809) { pos = nb; continue; }
      pos = nb;
    }
    pos = 0;
    while (pos + 4 <= wb.length) {
      var id = u16(wb, pos);
      var len = u16(wb, pos + 2);
      var body = pos + 4;
      var nb = body + len;
      if (nb > wb.length) break;
      if (id === 0x000A) { pos = nb; break; }
      if (id === 0x00FD) {
        var r = u16(wb, body);
        var c = u16(wb, body + 2);
        var si = u32(wb, body + 6);
        var val = si < sst.length ? sst[si] : '';
        cells[r + ',' + c] = val;
        if (r + 1 > maxR) maxR = r + 1;
        if (c + 1 > maxC) maxC = c + 1;
      }
      if (id === 0x0203) {
        var r = u16(wb, body);
        var c = u16(wb, body + 2);
        var val = f64(wb, body + 6);
        cells[r + ',' + c] = String(val);
        if (r + 1 > maxR) maxR = r + 1;
        if (c + 1 > maxC) maxC = c + 1;
      }
      if (id === 0x027E) {
        var r = u16(wb, body);
        var c = u16(wb, body + 2);
        var rk = u32(wb, body + 6);
        var num;
        if (rk & 2) {
          num = ((rk & 0xFFFFFFFC) >>> 2) / (rk & 1 ? 400 : 100);
        } else {
          if (rk & 1) {
            var raw = (rk >>> 2);
            if (raw & 0x20000000) raw |= 0xC0000000;
            num = raw | 0;
          } else {
            var buf = new ArrayBuffer(8);
            var dv = new DataView(buf);
            dv.setUint32(0, 0, true);
            dv.setUint32(4, rk & 0xFFFFFFFC, true);
            num = dv.getFloat64(0, true);
          }
        }
        cells[r + ',' + c] = String(num);
        if (r + 1 > maxR) maxR = r + 1;
        if (c + 1 > maxC) maxC = c + 1;
      }
      if (id === 0x0204) {
        var r = u16(wb, body);
        var c = u16(wb, body + 2);
        var cch = u16(wb, body + 6);
        var grbit = wb[body + 8];
        var o = body + 9;
        var str;
        if (grbit & 1) {
          str = latin1(wb, o, cch);
        } else {
          str = utf16(wb, o, cch);
        }
        cells[r + ',' + c] = str;
        if (r + 1 > maxR) maxR = r + 1;
        if (c + 1 > maxC) maxC = c + 1;
      }
      if (id === 0x00BD) {
        var r = u16(wb, body);
        var cFirst = u16(wb, body + 2);
        var o = body + 4;
        while (o + 6 <= nb) {
          var xf = u16(wb, o); o += 2;
          var rk = u32(wb, o); o += 4;
          var num;
          if (rk & 2) {
            num = ((rk & 0xFFFFFFFC) >>> 2) / (rk & 1 ? 400 : 100);
          } else {
            if (rk & 1) {
              var raw = (rk >>> 2);
              if (raw & 0x20000000) raw |= 0xC0000000;
              num = raw | 0;
            } else {
              var buf = new ArrayBuffer(8);
              var dv = new DataView(buf);
              dv.setUint32(0, 0, true);
              dv.setUint32(4, rk & 0xFFFFFFFC, true);
              num = dv.getFloat64(0, true);
            }
          }
          cells[r + ',' + cFirst] = String(num);
          if (r + 1 > maxR) maxR = r + 1;
          if (cFirst + 1 > maxC) maxC = cFirst + 1;
          cFirst++;
        }
      }
      pos = nb;
    }
    var rows = [];
    for (var r = 0; r < maxR; r++) {
      var row = [];
      for (var c = 0; c < maxC; c++) {
        var v = cells[r + ',' + c];
        row.push(v !== undefined ? v : '');
      }
      rows.push(row);
    }
    return maxR > 0 ? trimGrid(rows) : null;
  }

  /* ============================================================
     Grid normalization
     ============================================================ */
  function trimGrid(rows) {
    while (rows.length && isBlankRow(rows[rows.length - 1])) rows.pop();
    while (rows.length && isBlankRow(rows[0])) rows.shift();
    if (!rows.length) return null;
    var maxC = 0;
    for (var r = 0; r < rows.length; r++) {
      if (rows[r].length > maxC) maxC = rows[r].length;
    }
    for (var r = 0; r < rows.length; r++) {
      while (rows[r].length < maxC) rows[r].push('');
    }
    while (maxC > 0 && isBlankCol(rows, maxC - 1)) {
      for (var r = 0; r < rows.length; r++) rows[r].pop();
      maxC--;
    }
    if (maxC === 0 || rows.length === 0) return null;
    var headers = [];
    for (var c = 0; c < maxC; c++) {
      var h = rows[0][c].toString().trim();
      if (!h) h = 'Column ' + (c + 1);
      headers.push(h);
    }
    var dataRows = [];
    for (var r = 1; r < rows.length; r++) {
      var allEmpty = true;
      for (var c = 0; c < maxC; c++) { if (rows[r][c] !== '') { allEmpty = false; break; } }
      if (!allEmpty) dataRows.push(rows[r]);
    }
    if (dataRows.length === 0) return null;
    return { headers: headers, rows: dataRows };
  }
  function isBlankRow(row) {
    for (var i = 0; i < row.length; i++) { if (row[i] !== '') return false; }
    return true;
  }
  function isBlankCol(rows, ci) {
    for (var r = 0; r < rows.length; r++) { if (rows[r][ci] !== '') return false; }
    return true;
  }

  /* ============================================================
     PUBLIC API
     ============================================================ */
  exports.parse = function (buffer, fileName) {
    try {
      var u8 = new Uint8Array(buffer);
      if (u8.length < 4) return null;
      if (u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04) {
        return parseXlsx(u8);
      }
      if (u8[0] === 0xD0 && u8[1] === 0xCF) {
        var result = parseBIFF(u8);
        if (result) return result;
      }
      var head = latin1(u8, 0, Math.min(512, u8.length));
      if (/<Workbook/i.test(head)) {
        var result = parseSML(new TextDecoder('utf-8').decode(u8));
        if (result) return result;
      }
      if (/<html/i.test(head) || /<table/i.test(head)) {
        var result = parseHtml(new TextDecoder('utf-8').decode(u8));
        if (result) return result;
      }
      return null;
    } catch (e) { return null; }
  };

  exports.toCsv = function (grid) {
    if (!grid || !grid.rows || !grid.rows.length) return '';
    var lines = [];
    lines.push(csvRow(grid.headers));
    for (var r = 0; r < grid.rows.length; r++) {
      lines.push(csvRow(grid.rows[r]));
    }
    return lines.join('\r\n');
  };

  function csvRow(arr) {
    var cells = [];
    for (var i = 0; i < arr.length; i++) {
      var s = String(arr[i] === null || arr[i] === undefined ? '' : arr[i]);
      if (/[",\r\n]/.test(s)) {
        s = '"' + s.replace(/"/g, '""') + '"';
      }
      cells.push(s);
    }
    return cells.join(',');
  }
})();
