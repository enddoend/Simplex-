(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexOpfsPreopenedFileRegistry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONTRACT = 'pfcc-opfs-preopened-file-registry-v1';
  const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
  const SQLITE_OPEN_READONLY = 0x00000001;
  const SQLITE_OPEN_READWRITE = 0x00000002;
  const SQLITE_OPEN_CREATE = 0x00000004;
  const SQLITE_OPEN_DELETEONCLOSE = 0x00000008;
  const SQLITE_OPEN_EXCLUSIVE = 0x00000010;
  const SQLITE_OPEN_MAIN_DB = 0x00000100;
  const SQLITE_OPEN_TEMP_DB = 0x00000200;
  const SQLITE_OPEN_TRANSIENT_DB = 0x00000400;
  const SQLITE_OPEN_MAIN_JOURNAL = 0x00000800;
  const SQLITE_OPEN_TEMP_JOURNAL = 0x00001000;
  const SQLITE_OPEN_SUBJOURNAL = 0x00002000;
  const SQLITE_OPEN_SUPER_JOURNAL = 0x00004000;
  const SQLITE_OPEN_WAL = 0x00080000;
  const RC = Object.freeze({ OK: 0, ERROR: 1, CANTOPEN: 14, IOERR: 10 });
  const SUPPORTED_TYPES = new Set([
    SQLITE_OPEN_MAIN_DB, SQLITE_OPEN_MAIN_JOURNAL, SQLITE_OPEN_WAL
  ]);

  function canonicalPath(path) {
    if (typeof path !== 'string' || path.length < 1 || path.length > 160 ||
        path.includes('\\') || path.includes('\0') || path.includes('%') ||
        path.startsWith('/') || path.includes(':')) {
      throw new TypeError('SQLite OPFS path is not a canonical relative filename.');
    }
    const parts = path.split('/');
    if (parts.length !== 1 || parts[0] === '.' || parts[0] === '..' || !NAME.test(parts[0])) {
      throw new TypeError('SQLite OPFS path must be a flat, allowlisted filename.');
    }
    return parts[0];
  }

  function create(options) {
    const settings = options || {};
    const rootPath = settings.rootPath === undefined ? '/pfcc-simplex/' : settings.rootPath;
    if (rootPath !== '/pfcc-simplex/') throw new TypeError('Only the fixed /pfcc-simplex/ VFS root is supported.');
    const store = settings.store;
    if (!store || typeof store.file !== 'function') throw new TypeError('A prepared OPFS worker store is required.');
    const registry = new Map();
    let sealed = false;
    let closed = false;

    function assertOpen() {
      if (closed) throw new Error('OPFS preopened file registry is closed.');
    }

    function register(fileNames) {
      assertOpen();
      if (sealed) throw new Error('OPFS file registry is sealed.');
      if (!Array.isArray(fileNames) || fileNames.length < 1 || fileNames.length > 32) {
        throw new TypeError('Register between 1 and 32 preopened file names.');
      }
      const normalized = fileNames.map(canonicalPath);
      if (new Set(normalized).size !== normalized.length) throw new TypeError('Duplicate OPFS filename.');
      const pending = [];
      for (const name of normalized) {
        const file = store.file(name);
        if (!file || ['read', 'write', 'truncate', 'sync', 'size', 'close'].some((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(file, key);
          return !descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
            typeof descriptor.value !== 'function';
        })) throw new TypeError('Prepared OPFS file facade is incomplete: ' + name);
        pending.push([name, file]);
      }
      pending.forEach(([name, file]) => registry.set(name, file));
      return Object.freeze(normalized.slice());
    }

    function seal() {
      assertOpen();
      sealed = true;
      return Object.freeze({ contract: CONTRACT, fileCount: registry.size });
    }

    function fullPathname(path) {
      assertOpen();
      return rootPath + canonicalPath(path);
    }

    function access(path, flags) {
      assertOpen();
      const name = canonicalPath(path);
      if (!Number.isInteger(flags) || (flags & ~3) !== 0) return false;
      return registry.has(name);
    }

    function open(path, flags) {
      assertOpen();
      if (!sealed) throw new Error('OPFS file registry must be sealed before SQLite open.');
      const name = canonicalPath(path);
      if (!Number.isInteger(flags) || flags < 0) return Object.freeze({ result: RC.CANTOPEN });
      const accessMode = flags & (SQLITE_OPEN_READONLY | SQLITE_OPEN_READWRITE);
      const fileType = flags & (SQLITE_OPEN_MAIN_DB | SQLITE_OPEN_TEMP_DB |
        SQLITE_OPEN_TRANSIENT_DB | SQLITE_OPEN_MAIN_JOURNAL | SQLITE_OPEN_TEMP_JOURNAL |
        SQLITE_OPEN_SUBJOURNAL | SQLITE_OPEN_SUPER_JOURNAL | SQLITE_OPEN_WAL);
      if ((accessMode !== SQLITE_OPEN_READONLY && accessMode !== SQLITE_OPEN_READWRITE) ||
          !SUPPORTED_TYPES.has(fileType) ||
          (flags & (SQLITE_OPEN_CREATE | SQLITE_OPEN_DELETEONCLOSE | SQLITE_OPEN_EXCLUSIVE)) !== 0 ||
          !registry.has(name)) {
        return Object.freeze({ result: RC.CANTOPEN });
      }
      return Object.freeze({
        result: RC.OK,
        pathname: rootPath + name,
        readOnly: accessMode === SQLITE_OPEN_READONLY,
        file: registry.get(name)
      });
    }

    function close() {
      if (closed) return;
      closed = true;
      registry.clear();
    }

    return Object.freeze({
      contract: CONTRACT, register, seal, fullPathname, access, open, close,
      isClosed: () => closed,
      assurance: 'preopened-path-registry-only-no-create-delete-locking-or-sqlite-vfs'
    });
  }

  return Object.freeze({
    create, contract: CONTRACT, resultCodes: RC,
    openFlags: Object.freeze({
      READONLY: SQLITE_OPEN_READONLY, READWRITE: SQLITE_OPEN_READWRITE,
      CREATE: SQLITE_OPEN_CREATE, DELETEONCLOSE: SQLITE_OPEN_DELETEONCLOSE,
      EXCLUSIVE: SQLITE_OPEN_EXCLUSIVE, MAIN_DB: SQLITE_OPEN_MAIN_DB,
      MAIN_JOURNAL: SQLITE_OPEN_MAIN_JOURNAL, WAL: SQLITE_OPEN_WAL
    })
  });
});
