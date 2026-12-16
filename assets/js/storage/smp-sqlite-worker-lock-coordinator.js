(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexSqliteWorkerLockCoordinator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const CONTRACT = 'pfcc-sqlite-worker-lock-coordinator-v1';
  const LOCK = Object.freeze({ NONE: 0, SHARED: 1, RESERVED: 2, PENDING: 3, EXCLUSIVE: 4 });
  const RC = Object.freeze({ OK: 0, BUSY: 5, MISUSE: 21 });
  const FILE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

  function create(options) {
    const settings = options || {};
    const scope = settings.scope || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (scope && scope.document) {
      throw new Error('SQLite worker lock coordinator must be confined to a dedicated worker.');
    }
    const maxHandles = settings.maxHandles === undefined ? 64 : settings.maxHandles;
    if (!Number.isInteger(maxHandles) || maxHandles < 1 || maxHandles > 256) {
      throw new TypeError('SQLite lock coordinator handle limit is invalid.');
    }
    const files = new Map();
    const handles = new Map();
    let nextId = 1;
    let closed = false;

    function assertActive() {
      if (closed) throw new Error('SQLite lock coordinator is closed.');
    }
    function fileState(fileId) {
      let state = files.get(fileId);
      if (!state) {
        state = { shared: new Set(), reserved: null, pending: null, exclusive: null };
        files.set(fileId, state);
      }
      return state;
    }
    function cleanup(fileId, state) {
      if (state.shared.size === 0 && state.reserved === null &&
          state.pending === null && state.exclusive === null) files.delete(fileId);
    }
    function activeHandle(handle) {
      assertActive();
      const record = handle && handles.get(handle.id);
      if (!record || record.closed || record.facade !== handle) {
        throw new Error('SQLite lock handle is invalid or closed.');
      }
      return record;
    }

    function openFile(fileId) {
      assertActive();
      if (typeof fileId !== 'string' || !FILE_ID.test(fileId)) {
        throw new TypeError('SQLite lock file identifier is invalid.');
      }
      if (handles.size >= maxHandles) throw new Error('SQLite lock coordinator handle limit reached.');
      const record = { id: nextId++, fileId, level: LOCK.NONE, closed: false, facade: null };
      if (!Number.isSafeInteger(record.id)) throw new Error('SQLite lock handle identifier space exhausted.');
      const facade = Object.freeze({
        id: record.id,
        fileId,
        xLock(target) { return lock(record, target); },
        xUnlock(target) { return unlock(record, target); },
        xCheckReservedLock() { return checkReserved(record); },
        xClose() { return closeHandle(record); },
        lockLevel() { return record.level; },
        isClosed() { return record.closed; }
      });
      record.facade = facade;
      handles.set(record.id, record);
      return facade;
    }

    function lock(record, target) {
      assertActive();
      if (record.closed || !Number.isInteger(target) || target < LOCK.SHARED || target > LOCK.EXCLUSIVE) return RC.MISUSE;
      if (target <= record.level) return RC.OK;
      const state = fileState(record.fileId);
      const id = record.id;

      if (record.level < LOCK.SHARED) {
        if ((state.pending !== null && state.pending !== id) ||
            (state.exclusive !== null && state.exclusive !== id)) return RC.BUSY;
        state.shared.add(id);
        record.level = LOCK.SHARED;
      }
      if (target >= LOCK.RESERVED && record.level < LOCK.RESERVED) {
        if ((state.reserved !== null && state.reserved !== id) ||
            (state.pending !== null && state.pending !== id) ||
            (state.exclusive !== null && state.exclusive !== id)) return RC.BUSY;
        state.reserved = id;
        record.level = LOCK.RESERVED;
      }
      if (target >= LOCK.PENDING && record.level < LOCK.PENDING) {
        if (state.reserved !== id || (state.pending !== null && state.pending !== id)) return RC.BUSY;
        state.pending = id;
        record.level = LOCK.PENDING;
      }
      if (target >= LOCK.EXCLUSIVE && record.level < LOCK.EXCLUSIVE) {
        if (state.pending !== id || Array.from(state.shared).some((owner) => owner !== id)) return RC.BUSY;
        state.exclusive = id;
        record.level = LOCK.EXCLUSIVE;
      }
      return RC.OK;
    }

    function unlock(record, target) {
      assertActive();
      if (record.closed || !Number.isInteger(target) || target < LOCK.NONE || target > LOCK.EXCLUSIVE ||
          target > record.level) return RC.MISUSE;
      if (target === record.level) return RC.OK;
      const state = files.get(record.fileId);
      if (!state) return RC.MISUSE;
      const id = record.id;
      if (target < LOCK.EXCLUSIVE && state.exclusive === id) state.exclusive = null;
      if (target < LOCK.PENDING && state.pending === id) state.pending = null;
      if (target < LOCK.RESERVED && state.reserved === id) state.reserved = null;
      if (target < LOCK.SHARED) state.shared.delete(id);
      record.level = target;
      cleanup(record.fileId, state);
      return RC.OK;
    }

    function checkReserved(record) {
      assertActive();
      if (record.closed) return RC.MISUSE;
      const state = files.get(record.fileId);
      return state && (state.reserved !== null || state.pending !== null || state.exclusive !== null)
        ? 1 : 0;
    }

    function closeHandle(record) {
      if (record.closed) return RC.OK;
      assertActive();
      if (record.level > LOCK.NONE) unlock(record, LOCK.NONE);
      record.closed = true;
      handles.delete(record.id);
      return RC.OK;
    }

    function close() {
      if (closed) return;
      for (const record of handles.values()) {
        const state = files.get(record.fileId);
        if (state) {
          state.shared.delete(record.id);
          if (state.reserved === record.id) state.reserved = null;
          if (state.pending === record.id) state.pending = null;
          if (state.exclusive === record.id) state.exclusive = null;
          cleanup(record.fileId, state);
        }
        record.level = LOCK.NONE;
        record.closed = true;
      }
      handles.clear();
      files.clear();
      closed = true;
    }

    return Object.freeze({
      contract: CONTRACT, openFile, close,
      stats: () => Object.freeze({ handles: handles.size, lockedFiles: files.size, closed }),
      isClosed: () => closed
    });
  }

  return Object.freeze({ create, contract: CONTRACT, lockLevels: LOCK, resultCodes: RC });
});
