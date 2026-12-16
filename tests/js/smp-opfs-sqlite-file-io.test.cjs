'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Io = require('../../assets/js/storage/smp-opfs-sqlite-file-io.js');

function memoryFile(initial = new Uint8Array(0), options = {}) {
  let bytes = initial.slice();
  let closed = false;
  return {
    facade: {
      read(target, position) {
        if (closed) throw new Error('closed');
        const count = Math.max(0, Math.min(target.length, bytes.length - position));
        target.set(bytes.subarray(position, position + count));
        return count;
      },
      write(source, position) {
        if (closed) throw new Error('closed');
        if (options.zeroWrite) return 0;
        const count = options.partial ? Math.min(2, source.length) : source.length;
        const next = new Uint8Array(Math.max(bytes.length, position + count));
        next.set(bytes);
        next.set(source.subarray(0, count), position);
        bytes = next;
        return count;
      },
      truncate(size) {
        if (closed) throw new Error('closed');
        const next = new Uint8Array(size);
        next.set(bytes.subarray(0, size));
        bytes = next;
      },
      sync() { if (closed) throw new Error('closed'); },
      size() { if (closed) throw new Error('closed'); return bytes.length; },
      close() { closed = true; if (options.closeError) throw new Error('close'); }
    },
    bytes: () => bytes
  };
}

test('maps SQLite read, short-read zero-fill, write, truncate, sync and size', () => {
  const memory = memoryFile(new Uint8Array([1, 2, 3]), { partial: true });
  const io = Io.create(memory.facade);
  const full = new Uint8Array(3);
  assert.equal(io.xRead(full, 0), Io.resultCodes.OK);
  assert.deepEqual(Array.from(full), [1, 2, 3]);
  const short = new Uint8Array(5).fill(9);
  assert.equal(io.xRead(short, 1), Io.resultCodes.IOERR_SHORT_READ);
  assert.deepEqual(Array.from(short), [2, 3, 0, 0, 0]);
  assert.equal(io.xWrite(new Uint8Array([7, 8, 9, 10]), 3), Io.resultCodes.OK);
  assert.equal(io.xTruncate(5), Io.resultCodes.OK);
  assert.equal(io.xSync(), Io.resultCodes.OK);
  assert.deepEqual(io.xFileSize(), { result: Io.resultCodes.OK, size: 5 });
});

test('rejects invalid and oversized ranges without calling file methods', () => {
  const io = Io.create(memoryFile().facade);
  assert.equal(io.xRead([], 0), Io.resultCodes.IOERR_READ);
  assert.equal(io.xWrite(new Uint8Array(1), -1), Io.resultCodes.IOERR_WRITE);
  assert.equal(io.xTruncate(Io.maxBytes + 1), Io.resultCodes.IOERR_TRUNCATE);
  assert.equal(io.xFileSize().result, Io.resultCodes.OK);
});

test('stops on a zero-progress partial write', () => {
  const io = Io.create(memoryFile(new Uint8Array(0), { zeroWrite: true }).facade);
  assert.equal(io.xWrite(new Uint8Array([1]), 0), Io.resultCodes.IOERR_WRITE);
});

test('close is idempotent and later operations fail closed', () => {
  const io = Io.create(memoryFile().facade);
  assert.equal(io.xClose(), Io.resultCodes.OK);
  assert.equal(io.xClose(), Io.resultCodes.OK);
  assert.equal(io.xRead(new Uint8Array(1), 0), Io.resultCodes.IOERR_READ);
  assert.equal(io.isClosed(), true);
});

test('requires own data-valued file methods', () => {
  const file = memoryFile().facade;
  const accessor = {};
  for (const key of ['write', 'truncate', 'sync', 'size', 'close']) accessor[key] = file[key];
  Object.defineProperty(accessor, 'read', { get() { throw new Error('must not execute'); } });
  assert.throws(() => Io.create(accessor), /own data-valued/);
});
