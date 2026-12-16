(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexOpfsSyncWorkerStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONTRACT = 'pfcc-opfs-sync-worker-store-v1';
  const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;

  function create(options) {
    const settings = options || {};
    const scope = settings.scope || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!scope || scope.document || !scope.navigator || !scope.navigator.storage ||
        typeof scope.navigator.storage.getDirectory !== 'function') {
      throw new Error('OPFS synchronous file access must be initialized inside a dedicated worker.');
    }
    const getDirectory = scope.navigator.storage.getDirectory.bind(scope.navigator.storage);
    const handles = new Map();
    let closed = false;
    let prepared = false;

    function assertActive() {
      if (closed) throw new Error('OPFS worker store is closed.');
    }
    function validateName(name) {
      if (typeof name !== 'string' || !NAME.test(name) || name === '.' || name === '..') {
        throw new TypeError('Invalid OPFS database filename.');
      }
      return name;
    }
    function activeHandle(name) {
      assertActive();
      const entry = handles.get(name);
      if (!entry || entry.closed) throw new Error('OPFS database file is not prepared: ' + name);
      return entry.access;
    }

    async function prepare(fileNames) {
      assertActive();
      if (prepared) throw new Error('OPFS worker store has already been prepared.');
      if (!Array.isArray(fileNames) || fileNames.length < 1 || fileNames.length > 32) {
        throw new TypeError('Prepare requires between 1 and 32 database filenames.');
      }
      const names = fileNames.map(validateName);
      if (new Set(names).size !== names.length) throw new TypeError('Duplicate OPFS database filename.');
      const opened = [];
      try {
        const directory = await getDirectory();
        for (const name of names) {
          const fileHandle = await directory.getFileHandle(name, { create: true });
          if (!fileHandle || typeof fileHandle.createSyncAccessHandle !== 'function') {
            throw new Error('OPFS file handle does not support synchronous access handles.');
          }
          const access = await fileHandle.createSyncAccessHandle();
          if (!access || ['read', 'write', 'truncate', 'flush', 'getSize', 'close'].some((key) => typeof access[key] !== 'function')) {
            try { if (access && typeof access.close === 'function') access.close(); } catch (_) {}
            throw new Error('OPFS synchronous access handle is incomplete.');
          }
          const entry = { access, closed: false };
          handles.set(name, entry);
          opened.push(entry);
        }
        prepared = true;
        return Object.freeze({ contract: CONTRACT, filenames: Object.freeze(names.slice()) });
      } catch (error) {
        for (const entry of opened.reverse()) {
          try { entry.access.close(); } catch (_) {}
          entry.closed = true;
        }
        handles.clear();
        throw error;
      }
    }

    function file(name) {
      validateName(name);
      activeHandle(name);
      return Object.freeze({
        read(target, position) {
          if (!(target instanceof Uint8Array) || !Number.isSafeInteger(position) || position < 0) {
            throw new TypeError('OPFS read requires a Uint8Array and a non-negative safe position.');
          }
          return activeHandle(name).read(target, { at: position });
        },
        write(source, position) {
          if (!(source instanceof Uint8Array) || !Number.isSafeInteger(position) || position < 0) {
            throw new TypeError('OPFS write requires a Uint8Array and a non-negative safe position.');
          }
          return activeHandle(name).write(source, { at: position });
        },
        truncate(size) {
          if (!Number.isSafeInteger(size) || size < 0) throw new TypeError('OPFS truncate size is invalid.');
          return activeHandle(name).truncate(size);
        },
        sync() { return activeHandle(name).flush(); },
        size() { return activeHandle(name).getSize(); },
        close() {
          const entry = handles.get(name);
          if (!entry || entry.closed) return;
          entry.access.close();
          entry.closed = true;
        }
      });
    }

    function close() {
      if (closed) return;
      closed = true;
      let failure = null;
      for (const entry of Array.from(handles.values()).reverse()) {
        if (entry.closed) continue;
        try { entry.access.close(); } catch (error) { if (!failure) failure = error; }
        entry.closed = true;
      }
      handles.clear();
      if (failure) throw failure;
    }

    return Object.freeze({ contract: CONTRACT, prepare, file, close, isClosed: () => closed });
  }

  return Object.freeze({ create, contract: CONTRACT });
});
