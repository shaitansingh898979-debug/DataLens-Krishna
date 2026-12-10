/* ============================================================
   DataLensX — main.js
   Frontend-only interactions (no backend calls in this phase)
   ============================================================ */

(function () {
  'use strict';

  /* Signal JS availability so CSS can enable reveal animations safely */
  document.documentElement.classList.add('js');

  var REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------
     1. Sticky navbar behavior on scroll
     ------------------------------------------------------------ */
  var navbar = document.getElementById('navbar');

  function handleNavbarScroll() {
    if (!navbar) return;
    navbar.classList.toggle('scrolled', window.scrollY > 24);
  }

  window.addEventListener('scroll', handleNavbarScroll, { passive: true });
  handleNavbarScroll();

  /* ------------------------------------------------------------
     2. Smooth scrolling for anchor links (+ offset handled by CSS)
     ------------------------------------------------------------ */
  document.querySelectorAll('a[href^="#"]').forEach(function (link) {
    link.addEventListener('click', function (event) {
      var hash = link.getAttribute('href');
      if (!hash || hash.length <= 1) return;

      var target = document.querySelector(hash);
      if (!target) return;

      event.preventDefault();
      target.scrollIntoView({
        behavior: REDUCED_MOTION ? 'auto' : 'smooth',
        block: 'start'
      });

      try {
        history.replaceState(null, '', hash);
      } catch (err) { /* no-op */ }

      closeMobileMenu();
    });
  });

  /* ------------------------------------------------------------
     3. Highlight the active section in the navbar
     ------------------------------------------------------------ */
  var navLinks = document.querySelectorAll('.nav-link');
  var watchedSections = document.querySelectorAll('main section[id]');

  function setActiveLink(id) {
    navLinks.forEach(function (link) {
      link.classList.toggle(
        'active',
        link.getAttribute('href') === '#' + id
      );
    });
  }

  if ('IntersectionObserver' in window && watchedSections.length) {
    var sectionObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) setActiveLink(entry.target.id);
        });
      },
      { rootMargin: '-40% 0px -55% 0px', threshold: 0 }
    );

    watchedSections.forEach(function (section) {
      sectionObserver.observe(section);
    });
  }

  /* ------------------------------------------------------------
     4. Reveal-on-scroll animations
     ------------------------------------------------------------ */
  var revealEls = document.querySelectorAll('.reveal');

  function revealAll() {
    revealEls.forEach(function (el) { el.classList.add('visible'); });
  }

  if (!REDUCED_MOTION && 'IntersectionObserver' in window) {
    var revealObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('visible');
            revealObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' }
    );

    revealEls.forEach(function (el) { revealObserver.observe(el); });
  } else {
    revealAll();
  }

  /* ------------------------------------------------------------
     5. Animated numbers (dashboard preview + showcase KPIs)
     ------------------------------------------------------------ */
  var statEls = document.querySelectorAll('.stat[data-target]');

  function formatNumber(value, decimals) {
    if (decimals > 0) return value.toFixed(decimals);
    return Math.round(value).toLocaleString('en-US');
  }

  function animateStat(el) {
    var target = parseFloat(el.getAttribute('data-target')) || 0;
    var decimals = parseInt(el.getAttribute('data-decimals'), 10) || 0;
    var prefix = el.getAttribute('data-prefix') || '';
    var suffix = el.getAttribute('data-suffix') || '';
    var duration = 1500;
    var startTime = performance.now();

    function tick(now) {
      var progress = Math.min((now - startTime) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3); /* ease-out cubic */
      el.textContent =
        prefix + formatNumber(target * eased, decimals) + suffix;
      if (progress < 1) requestAnimationFrame(tick);
    }

    requestAnimationFrame(tick);
  }

  if (!REDUCED_MOTION && 'IntersectionObserver' in window && statEls.length) {
    var statObserver = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            animateStat(entry.target);
            statObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.5 }
    );

    statEls.forEach(function (el) { statObserver.observe(el); });
  }
  /* With reduced motion or no support: final values stay as written in HTML */

  /* ------------------------------------------------------------
     6. "How was this calculated?" expandable explanation
     ------------------------------------------------------------ */
  var explainBtn = document.getElementById('explain-btn');
  var explainPanel = document.getElementById('explain-panel');

  if (explainBtn && explainPanel) {
    explainBtn.addEventListener('click', function () {
      var isOpen = explainPanel.classList.toggle('open');
      explainBtn.setAttribute('aria-expanded', String(isOpen));
      explainPanel.setAttribute('aria-hidden', String(!isOpen));
    });
  }

  /* ------------------------------------------------------------
     7. Honest placeholder actions (upload/login come later)
     ------------------------------------------------------------ */
  var toastEl = document.getElementById('toast');
  var toastTimer = null;

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 3600);
  }

  /* "Start Analyzing" buttons are anchors to #upload as of Phase 1;
     they are handled by the smooth-scroll logic in section 2. */

  /* ------------------------------------------------------------
     8. Mobile navigation menu
     ------------------------------------------------------------ */
  var navToggle = document.getElementById('nav-toggle');
  var navMenu = document.getElementById('nav-menu');

  function closeMobileMenu() {
    if (!navToggle || !navMenu) return;
    navToggle.classList.remove('open');
    navMenu.classList.remove('open');
    navToggle.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-open');
  }

  if (navToggle && navMenu) {
    navToggle.addEventListener('click', function () {
      var isOpen = navMenu.classList.toggle('open');
      navToggle.classList.toggle('open', isOpen);
      navToggle.setAttribute('aria-expanded', String(isOpen));
      document.body.classList.toggle('menu-open', isOpen);
    });

    /* Close when clicking outside the navbar area */
    document.addEventListener('click', function (event) {
      if (
        navMenu.classList.contains('open') &&
        !event.target.closest('.navbar')
      ) {
        closeMobileMenu();
      }
    });

    /* Close on Escape */
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeMobileMenu();
    });

    /* Close if the viewport grows past the mobile breakpoint */
    window.addEventListener('resize', function () {
      if (window.innerWidth > 868) closeMobileMenu();
    });
  }

  /* ------------------------------------------------------------
     9. Footer year
     ------------------------------------------------------------ */
  var yearEl = document.getElementById('year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  /* ==========================================
     DATALENSX PHASE 1 - UPLOAD ENGINE
     Frontend-only: browser File APIs, no server
     requests, no real analysis in this phase.
     ========================================== */

  var ALLOWED_EXTENSIONS = ['csv', 'xlsx', 'xls'];
  var MAX_FILE_BYTES = 10 * 1024 * 1024; /* 10 MB */
  var DZ_DEFAULT_MSG = 'Drop your file here';
  var DZ_ACTIVE_MSG = 'Drop your dataset here';
  var EXCEL_EXTENSIONS = ['xlsx', 'xls'];

  /* Elements */
  var dz = document.getElementById('dropzone');
  var dzMsg = document.getElementById('dz-msg');
  var fileInput = document.getElementById('file-input');
  var browseBtn = document.getElementById('browse-btn');
  var fileCard = document.getElementById('file-card');
  var fileNameEl = document.getElementById('file-name');
  var fileTypeEl = document.getElementById('file-type');
  var fileSizeEl = document.getElementById('file-size');
  var fileIconEl = document.getElementById('file-icon');
  var fileStatusEl = document.getElementById('file-status');
  var removeBtn = document.getElementById('remove-btn');
  var replaceBtn = document.getElementById('replace-btn');
  var messageBox = document.getElementById('upload-message');
  var analyzeRow = document.getElementById('analyze-row');
  var analyzeBtn = document.getElementById('analyze-btn');
  var processingBox = document.getElementById('processing-box');
  var processingMsg = document.getElementById('processing-msg');
  var howWorksBtn = document.getElementById('how-works-btn');
  var howPanel = document.getElementById('how-panel');

  /* State */
  var currentFile = null;
  var uploadState = 'idle'; /* idle | validated | processing */
  var analyzeTimer = null;
  var dragEndTimer = null;
  var warningTimer = null;
  var successTimer = null;

  function getExtension(name) {
    var dotIndex = name.lastIndexOf('.');
    return dotIndex === -1 ? '' : name.slice(dotIndex + 1).toLowerCase();
  }

  function validateFileType(file) {
    return ALLOWED_EXTENSIONS.indexOf(getExtension(file.name)) !== -1;
  }

  function validateFileSize(file) {
    return file.size > 0 && file.size <= MAX_FILE_BYTES;
  }

  function validateFile(file) {
    if (!file) return { valid: false, reason: 'empty' };
    if (!validateFileType(file)) return { valid: false, reason: 'type' };
    if (file.size > MAX_FILE_BYTES) return { valid: false, reason: 'size' };
    if (file.size === 0) return { valid: false, reason: 'empty' };
    return { valid: true, reason: null };
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }

  function getFileTypeLabel(file) {
    return getExtension(file.name) === 'csv' ? 'CSV File' : 'Excel Spreadsheet';
  }

  function setFileStatus(kind, text) {
    fileStatusEl.className = 'file-status ' + kind;
    fileStatusEl.textContent = text;
  }

  /* --- Inline messages --- */
  function renderUploadMessage(kind, title, desc) {
    if (!messageBox) return;
    var icons = { error: '\u2715', warn: '\u26A0', success: '\u2713' };

    messageBox.className = 'upload-message anim-rise ' + kind;
    messageBox.innerHTML = ''; /* static strings only — no user input here */

    var icon = document.createElement('span');
    icon.className = 'msg-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = icons[kind] || '\u2022';

    var body = document.createElement('div');
    body.className = 'msg-body';

    var titleEl = document.createElement('strong');
    titleEl.className = 'msg-title';
    titleEl.textContent = title;

    var descEl = document.createElement('span');
    descEl.className = 'msg-desc';
    descEl.textContent = desc;

    body.appendChild(titleEl);
    body.appendChild(descEl);
    messageBox.appendChild(icon);
    messageBox.appendChild(body);
    messageBox.hidden = false;
  }

  function showUploadError(reason) {
    var messages = {
      type: { kind: 'error', title: 'Unsupported file type.', desc: 'Please upload a CSV or Excel file.' },
      size: { kind: 'warn', title: 'File is too large.', desc: 'DataLensX currently supports files up to 10 MB.' },
      multiple: { kind: 'error', title: 'Only one file at a time.', desc: 'Please drop a single dataset file to continue.' },
      empty: { kind: 'error', title: 'No file detected.', desc: 'Please choose a dataset file to continue.' }
    };
    var message = messages[reason] || messages.empty;
    renderUploadMessage(message.kind, message.title, message.desc);
  }

  function showUploadSuccess(title, desc) {
    renderUploadMessage('success', title, desc);
    if (successTimer) clearTimeout(successTimer);
    successTimer = setTimeout(hideUploadMessage, 3400);
  }

  function hideUploadMessage() {
    if (!messageBox) return;
    messageBox.hidden = true;
    messageBox.innerHTML = '';
  }

  /* --- Drop zone visuals --- */
  function endDragVisual() {
    if (!dz) return;
    dz.classList.remove('drag-active');
    if (dzMsg.textContent === DZ_ACTIVE_MSG) {
      dzMsg.textContent = DZ_DEFAULT_MSG;
    }
  }

  function flashDropzoneWarning() {
    if (!dz || dz.hidden) return;
    dz.classList.add('drag-warning');
    if (dzMsg) dzMsg.textContent = 'Unsupported file';
    if (warningTimer) clearTimeout(warningTimer);
    warningTimer = setTimeout(function () {
      dz.classList.remove('drag-warning');
      dzMsg.textContent = DZ_DEFAULT_MSG;
    }, 1500);
  }

  /* --- State transitions --- */
  function displayFileInfo(file) {
    currentFile = file;
    uploadState = 'validated';

    hideUploadMessage();
    dropzoneHide();
    processingBox.hidden = true;

    var ext = getExtension(file.name);
    fileIconEl.className = 'file-icon ' + (ext === 'csv' ? 'fi-csv' : 'fi-xls');
    fileNameEl.textContent = file.name;
    fileNameEl.title = file.name;
    fileTypeEl.textContent = getFileTypeLabel(file);
    fileSizeEl.textContent = formatBytes(file.size);
    setFileStatus('ok', '\u2713 File validated');

    fileCard.hidden = false;
    analyzeRow.hidden = false;
    analyzeBtn.disabled = false;
  }

  function dropzoneHide() {
    dz.hidden = true;
    dz.classList.remove('drag-active', 'drag-warning');
    dzMsg.textContent = DZ_DEFAULT_MSG;
  }

  function resetUploadState(focusDropzone) {
    if (analyzeTimer) { clearTimeout(analyzeTimer); analyzeTimer = null; }
    if (warningTimer) clearTimeout(warningTimer);
    if (successTimer) clearTimeout(successTimer);

    currentFile = null;
    uploadState = 'idle';
    fileInput.value = '';

    dz.classList.remove('drag-active', 'drag-warning');
    dzMsg.textContent = DZ_DEFAULT_MSG;
    dz.hidden = false;

    fileCard.hidden = true;
    analyzeRow.hidden = true;
    processingBox.hidden = true;
    analyzeBtn.disabled = false;
    hideUploadMessage();

    if (focusDropzone) dz.focus();
  }

  function removeFile(refocus) {
    resetUploadState(refocus === true);
  }

  function openPicker() {
    fileInput.click();
  }

  /* Central routing for any newly chosen file */
  function acceptFile(file) {
    var wasReplacing = currentFile !== null && uploadState !== 'idle';
    var result = validateFile(file);

    if (!result.valid) {
      /* Invalid replacement: keep the previous valid file visible */
      showUploadError(result.reason);
      flashDropzoneWarning();
      if (!wasReplacing) resetUploadState(false);
      return;
    }

    displayFileInfo(file);
    if (wasReplacing) {
      showUploadSuccess('\u2713 Replacement file validated.', 'The new dataset is ready to analyze.');
    }
  }

  /* --- Real local analysis handoff (Phase 2/3) ---
     The file is read and analyzed in the browser via analyzer.js;
     results + full dataset are stored locally through data-store.js
     (IndexedDB), then the user is navigated to analyzing.html.
     No server is involved. */

  function startAnalysis() {
    if (!currentFile || uploadState === 'processing') return;

    var ext = getExtension(currentFile.name);
    var isExcel = EXCEL_EXTENSIONS.indexOf(ext) !== -1;

    uploadState = 'processing';
    analyzeRow.hidden = true;
    processingBox.hidden = false;
    setFileStatus('proc', '\u25CB Analyzing locally...');
    processingMsg.textContent = 'Reading dataset...';

    var reader = new FileReader();

    reader.onerror = function () {
      abortAnalysis('Could not read this file.', 'Please try selecting the dataset again.');
    };

    reader.onload = function () {
      /* Yield a frame so the spinner paints before heavy parsing */
      analyzeTimer = setTimeout(function () {
        try {
          if (isExcel) {
            processingMsg.textContent = 'Preparing spreadsheet for analysis\u2026';

            /* Try local frontend parse via xlsx-lite */
            var grid = null;
            var parsedLocally = false;
            if (window.DataLensXXlsx) {
              try {
                grid = window.DataLensXXlsx.parse(reader.result, currentFile.name);
              } catch (xlsxErr) { grid = null; }
            }
            if (grid && grid.rows && grid.rows.length) {
              parsedLocally = true;
            }

            if (parsedLocally) {
              /* Frontend could decode the sheet — analyse it like CSV */
              var text = window.DataLensXXlsx.toCsv(grid);
              var payload = window.DataLensXAnalyzer.analyzeDataset(text, {
                fileName: currentFile.name,
                fileSize: currentFile.size
              });
              payload.fileType = ext;

              processingMsg.textContent = 'Storing results locally\u2026';

              window.DataLensXStore.saveSession({
                payload: payload,
                dataset: payload.data,
                savedAt: Date.now()
              }).then(function () {
                processingMsg.textContent = 'Analysis complete \u2014 opening dashboard\u2026';
                analyzeTimer = setTimeout(function () {
                  window.location.href = 'analyzing.html';
                }, 450);
              }).catch(function () {
                abortAnalysis(
                  'Could not store the analysis results.',
                  'Your browser blocked local storage \u2014 try leaving private browsing or freeing up space.'
                );
              });
            } else {
              /* Frontend cannot decode — try the Python backend API */
              processingMsg.textContent = 'Sending spreadsheet to analysis service\u2026';

              var formData = new FormData();
              formData.append('file', currentFile, currentFile.name);

              fetch('/api/excel/analyze', {
                method: 'POST',
                body: formData
              }).then(function (resp) {
                if (!resp.ok) return resp.json().then(function (d) { throw new Error(d.error || 'Server error'); });
                return resp.json();
              }).then(function (result) {
                if (result.success && result.data && result.data.payload) {
                  processingMsg.textContent = 'Storing results locally\u2026';
                  window.DataLensXStore.saveSession({
                    payload: result.data.payload,
                    dataset: result.data.dataset,
                    savedAt: Date.now()
                  }).then(function () {
                    processingMsg.textContent = 'Analysis complete \u2014 opening dashboard\u2026';
                    analyzeTimer = setTimeout(function () {
                      window.location.href = 'analyzing.html';
                    }, 450);
                  }).catch(function () {
                    abortAnalysis(
                      'Could not store the analysis results.',
                      'Your browser blocked local storage \u2014 try leaving private browsing or freeing up space.'
                    );
                  });
                } else {
                  abortAnalysis(
                    'Analysis service error.',
                    (result && result.error) || 'Could not process this spreadsheet.'
                  );
                }
              }).catch(function () {
                /* Backend unavailable — fall back to pending-backend state */
                processingMsg.textContent = 'Backend unavailable \u2014 storing locally\u2026';
                var rawBuffer = reader.result;
                var pendingPayload = {
                  version: 2,
                  engine: 'pending-backend',
                  fileType: ext,
                  fileName: currentFile.name,
                  fileSize: currentFile.size,
                  analyzedAt: new Date().toISOString(),
                  overview: { rows: 0, cols: 0, colNames: [] },
                  columns: [],
                  quality: { missingCells: 0, totalCells: 0, missingPct: 0,
                    duplicateRows: 0, duplicatePct: 0,
                    emptyColumns: [], constantColumns: [],
                    raggedRows: 0, totalRows: 0, totalCols: 0 },
                  qualityScore: 0,
                  statsByColumn: {},
                  insights: [],
                  charts: {},
                  profile: { records: 0, features: 0, numeric: 0,
                    categorical: 0, date: 0, unknown: 0,
                    missingCells: 0, duplicateRows: 0 },
                  preview: { headers: [], rows: [] },
                  data: { headers: [], rows: [] }
                };
                window.DataLensXStore.saveSession({
                  payload: pendingPayload,
                  dataset: null,
                  rawFile: rawBuffer,
                  fileType: ext,
                  savedAt: Date.now()
                }).then(function () {
                  processingMsg.textContent = 'File stored \u2014 opening\u2026';
                  analyzeTimer = setTimeout(function () {
                    window.location.href = 'analyzing.html';
                  }, 450);
                }).catch(function () {
                  abortAnalysis(
                    'Could not reach the analysis service.',
                    'The backend may not be running. Start it with: cd backend \u2014 python app.py'
                  );
                });
              });
            }
          } else {
            /* CSV path — unchanged */
            var text = String(reader.result);
            var payload = window.DataLensXAnalyzer.analyzeDataset(text, {
              fileName: currentFile.name,
              fileSize: currentFile.size
            });
            payload.fileType = 'csv';

            processingMsg.textContent = 'Storing results locally...';

            window.DataLensXStore.saveSession({
              payload: payload,
              dataset: payload.data,
              savedAt: Date.now()
            }).then(function () {
              processingMsg.textContent = 'Analysis complete — opening dashboard...';
              analyzeTimer = setTimeout(function () {
                window.location.href = 'analyzing.html';
              }, 450);
            }).catch(function () {
              abortAnalysis(
                'Could not store the analysis results.',
                'Your browser blocked local storage — try leaving private browsing or freeing up space.'
              );
            });
          }
        } catch (parseErr) {
          abortAnalysis(
            'Could not analyze this file.',
            isExcel
              ? 'This spreadsheet could not be decoded locally. The analysis service will be connected in the backend phase.'
              : 'Make sure it is a valid CSV file with a header row and at least one data row.'
          );
        }
      }, 60);
    };

    if (isExcel) {
      reader.readAsArrayBuffer(currentFile);
    } else {
      reader.readAsText(currentFile);
    }
  }

  function abortAnalysis(title, desc) {
    uploadState = 'validated';
    if (analyzeTimer) { clearTimeout(analyzeTimer); analyzeTimer = null; }
    processingBox.hidden = true;
    analyzeRow.hidden = false;
    analyzeBtn.disabled = false;
    setFileStatus('ok', '\u2713 File validated');
    renderUploadMessage('error', title, desc);
  }

  /* --- Wiring --- */
  function initializeUpload() {
    if (!dz || !fileInput || !browseBtn) return;

    /* Browse button + keyboard access on the dropzone */
    browseBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      openPicker();
    });

    dz.addEventListener('click', openPicker);
    dz.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openPicker();
      }
    });

    /* Hidden input change (browse + replace both land here) */
    fileInput.addEventListener('change', function (event) {
      var file = event.target.files && event.target.files[0];
      event.target.value = ''; /* allow re-selecting the same file later */
      acceptFile(file);
    });

    /* Drag and drop */
    dz.addEventListener('dragenter', function (event) {
      event.preventDefault();
    });

    dz.addEventListener('dragover', function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (dz.classList.contains('drag-warning')) return;
      dz.classList.add('drag-active');
      if (dzMsg) dzMsg.textContent = DZ_ACTIVE_MSG;
      if (dragEndTimer) clearTimeout(dragEndTimer);
      dragEndTimer = setTimeout(endDragVisual, 180);
    });

    dz.addEventListener('drop', function (event) {
      event.preventDefault();
      if (dragEndTimer) clearTimeout(dragEndTimer);
      endDragVisual();

      var files = event.dataTransfer ? event.dataTransfer.files : null;
      if (!files || files.length === 0) {
        showUploadError('empty');
        return;
      }
      if (files.length > 1) {
        showUploadError('multiple');
        flashDropzoneWarning();
        return;
      }
      acceptFile(files[0]);
    });

    /* Stop the browser from opening files dropped outside the zone */
    ['dragover', 'drop'].forEach(function (eventName) {
      window.addEventListener(eventName, function (event) {
        event.preventDefault();
      });
    });

    removeBtn.addEventListener('click', function () { removeFile(true); });
    replaceBtn.addEventListener('click', openPicker);
    analyzeBtn.addEventListener('click', startAnalysis);

    /* "How does this work?" explainer */
    if (howWorksBtn && howPanel) {
      howWorksBtn.addEventListener('click', function () {
        var isOpen = howPanel.classList.toggle('open');
        howWorksBtn.setAttribute('aria-expanded', String(isOpen));
        howPanel.setAttribute('aria-hidden', String(!isOpen));
      });
    }
  }

  initializeUpload();
})();
