(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexOpfsSqliteFileIo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // SQLite result codes from sqlite3.h. This is a file-I/O adapter only;
  // it deliberately does not implement the SQLite VFS locking contract.
  const RC = Object.freeze({
    OK: 0,
    IOERR: 10,
    IOERR_READ: 266,
    IOERR_SHORT_READ: 522,
    IOERR_WRITE: 778,
    IOERR_FSYNC: 1034,
    IOERR_TRUNCATE: 1546,
    IOERR_FSTAT: 1802,
    IOERR_CLOSE: 4106
  });
  const MAX_BYTES = 64 * 1024 * 1024;

  function create(file) {
    if (!file || typeof file !== 'object' ||
        ['read', 'write', 'truncate', 'sync', 'size', 'close'].some((name) => {
          const descriptor = Object.getOwnPropertyDescriptor(file, name);
          return !descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
            typeof descriptor.value !== 'function';
        })) {
      throw new TypeError('A prepared OPFS file facade with own data-valued methods is required.');
    }
    const methods = Object.create(null);
    ['read', 'write', 'truncate', 'sync', 'size', 'close'].forEach((name) => {
      methods[name] = Object.getOwnPropertyDescriptor(file, name).value.bind(file);
    });
    let closed = false;
    function active() {
      if (closed) throw new Error('SQLite file adapter is closed.');
    }
    function range(buffer, offset) {
      if (!(buffer instanceof Uint8Array) || !Number.isSafeInteger(offset) ||
          offset < 0 || offset > MAX_BYTES || buffer.byteLength > MAX_BYTES - offset) {
        throw new TypeError('SQLite file I/O range is invalid or exceeds the configured bound.');
      }
    }

    function xRead(buffer, offset) {
      try {
        active();
        range(buffer, offset);
        let count = methods.read(buffer, offset);
        if (!Number.isInteger(count) || count < 0 || count > buffer.byteLength) return RC.IOERR_READ;
        if (count < buffer.byteLength) {
          buffer.fill(0, count);
          return RC.IOERR_SHORT_READ;
        }
        return RC.OK;
      } catch (_) { return RC.IOERR_READ; }
    }

    function xWrite(buffer, offset) {
      try {
        active();
        range(buffer, offset);
        let written = 0;
        while (written < buffer.byteLength) {
          const count = methods.write(buffer.subarray(written), offset + written);
          if (!Number.isInteger(count) || count <= 0 || count > buffer.byteLength - written) {
            return RC.IOERR_WRITE;
          }
          written += count;
        }
        return RC.OK;
      } catch (_) { return RC.IOERR_WRITE; }
    }

    function xTruncate(size) {
      try {
        active();
        if (!Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) return RC.IOERR_TRUNCATE;
        methods.truncate(size);
        return RC.OK;
      } catch (_) { return RC.IOERR_TRUNCATE; }
    }

    function xSync() {
      try { active(); methods.sync(); return RC.OK; }
      catch (_) { return RC.IOERR_FSYNC; }
    }

    function xFileSize() {
      try {
        active();
        const size = methods.size();
        if (!Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) return Object.freeze({ result: RC.IOERR_FSTAT });
        return Object.freeze({ result: RC.OK, size });
      } catch (_) { return Object.freeze({ result: RC.IOERR_FSTAT }); }
    }

    function xClose() {
      if (closed) return RC.OK;
      closed = true;
      try { methods.close(); return RC.OK; }
      catch (_) { return RC.IOERR_CLOSE; }
    }

    return Object.freeze({
      contract: 'pfcc-opfs-sqlite-file-io-v1',
      xRead, xWrite, xTruncate, xSync, xFileSize, xClose,
      isClosed: () => closed,
      resultCodes: RC,
      assurance: 'file-io-adapter-only-no-vfs-locking-or-durability-proof'
    });
  }

  return Object.freeze({ create, resultCodes: RC, maxBytes: MAX_BYTES });
});
