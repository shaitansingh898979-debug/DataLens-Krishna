/* ============================================================
   DataLensX — data-store.js  (PHASE 3 STORAGE LAYER)
   ------------------------------------------------------------
   Local browser storage for the current analysis session.

   Why IndexedDB? The raw dataset (up to 10 MB CSV) does not
   fit reliably in sessionStorage (~5 MB quota). IndexedDB is
   still fully local/private — nothing leaves the device.

   Exposed API (all promise-based):
     DataLensXStore.saveSession(record) -> Promise<void>
       record = { payload, dataset:{headers,rows}, savedAt }
     DataLensXStore.getSession()        -> Promise<record|null>
     DataLensXStore.saveCleaned(record) -> Promise<void>
       record = { dataset:{headers,rows}, history, stats, savedAt }
     DataLensXStore.getCleaned()        -> Promise<record|null>
     DataLensXStore.clearAll()          -> Promise<void>

   Fallback chain: IndexedDB -> localStorage -> in-memory.
   This layer is the single seam that a Python backend would
   replace later (store/fetch session + cleaned dataset).
   ============================================================ */

(function () {
  'use strict';

  var DB_NAME = 'datalensx';
  var DB_VERSION = 1;
  var STORE_NAME = 'kv';

  var LS_SESSION_KEY = 'datalensx.session.v3';
  var LS_CLEANED_KEY = 'datalensx.cleaned.v3';

  var memoryFallback = {};

  /* ---------------- low-level helpers ---------------- */

  function openDb() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      var request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () {
        reject(request.error || new Error('IndexedDB open failed'));
      };
      request.onblocked = function () {
        reject(new Error('IndexedDB blocked'));
      };
    });
  }

  function idbGet(key) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function idbSet(key, value) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var req = tx.objectStore(STORE_NAME).put(value, key);
        req.onsuccess = function () { resolve(); };
        req.onerror = function () { reject(req.error); };
        tx.oncomplete = function () { db.close(); };
      });
    });
  }

  function lsGet(lsKey) {
    try {
      var raw = localStorage.getItem(lsKey);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function lsSet(lsKey, value) {
    try {
      localStorage.setItem(lsKey, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  /* ---------------- public API ---------------- */

  /* TEMP diagnostics — remove after flow confirmation */
  function dbg(msg) {
    if (typeof console !== 'undefined' && console.info) console.info('[DataLensX] ' + msg);
  }
  function dbgWarn(msg) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[DataLensX] ' + msg);
  }

  function saveSession(record) {
    return idbSet('current', record).then(function () {
      dbg('session saved via IndexedDB');
    }).catch(function () {
      /* localStorage fallback: may fail on quota for very large files */
      if (!lsSet(LS_SESSION_KEY, record)) {
        memoryFallback.current = record; /* last resort: this page view only */
        dbgWarn('session saved to MEMORY ONLY \u2014 it will NOT survive page navigation');
      } else {
        dbg('session saved via localStorage fallback');
      }
    });
  }

  function getSession() {
    return idbGet('current').then(function (value) {
      if (value) return value;
      return lsGet(LS_SESSION_KEY) || memoryFallback.current || null;
    }).catch(function () {
      return lsGet(LS_SESSION_KEY) || memoryFallback.current || null;
    });
  }

  function saveCleaned(record) {
    return idbSet('cleaned', record).then(function () {
      dbg('cleaned dataset saved via IndexedDB');
    }).catch(function () {
      if (!lsSet(LS_CLEANED_KEY, record)) {
        memoryFallback.cleaned = record;
        dbgWarn('cleaned dataset saved to MEMORY ONLY \u2014 it will NOT survive page navigation');
        throw new Error('Storage unavailable'); /* surface to UI */
      }
      dbg('cleaned dataset saved via localStorage fallback');
    });
  }

  function getCleaned() {
    return idbGet('cleaned').then(function (value) {
      if (value) return value;
      return lsGet(LS_CLEANED_KEY) || memoryFallback.cleaned || null;
    }).catch(function () {
      return lsGet(LS_CLEANED_KEY) || memoryFallback.cleaned || null;
    });
  }

  function clearAll() {
    memoryFallback = {};
    try {
      localStorage.removeItem(LS_SESSION_KEY);
      localStorage.removeItem(LS_CLEANED_KEY);
    } catch (err) { /* no-op */ }
    return idbGet('current').then(function () {
      return openDb();
    }).then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = function () { db.close(); resolve(); };
      });
    }).catch(function () { /* best effort */ });
  }

  window.DataLensXStore = {
    saveSession: saveSession,
    getSession: getSession,
    saveCleaned: saveCleaned,
    getCleaned: getCleaned,
    clearAll: clearAll
  };
})();
