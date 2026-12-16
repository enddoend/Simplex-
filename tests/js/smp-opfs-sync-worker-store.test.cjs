'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Store = require('../../assets/js/storage/smp-opfs-sync-worker-store.js');

function fakeScope(options = {}) {
  const files = new Map();
  const calls = [];
  const scope = {
    navigator: {
      storage: {
        async getDirectory() {
          calls.push('directory');
          return {
            async getFileHandle(name) {
              let bytes = new Uint8Array(0);
              const access = {
                read(target, { at }) {
                  const count = Math.max(0, Math.min(target.length, bytes.length - at));
                  target.set(bytes.slice(at, at + count));
                  return count;
                },
                write(source, { at }) {
                  const next = new Uint8Array(Math.max(bytes.length, at + source.length));
                  next.set(bytes);
                  next.set(source, at);
                  bytes = next;
                  return source.length;
                },
                truncate(size) {
                  const next = new Uint8Array(size);
                  next.set(bytes.slice(0, size));
                  bytes = next;
                },
                flush() { calls.push('flush'); },
                getSize() { return bytes.length; },
                close() { calls.push('close:' + name); }
              };
              files.set(name, access);
              return { async createSyncAccessHandle() { return access; } };
            }
          };
        }
      }
    }
  };
  if (options.document) scope.document = {};
  return { scope, files, calls };
}

test('requires a worker-like OPFS environment', () => {
  assert.throws(() => Store.create({ scope: { document: {}, navigator: {} } }), /dedicated worker/);
});

test('prepares files asynchronously and exposes synchronous byte operations', async () => {
  const mock = fakeScope();
  const store = Store.create({ scope: mock.scope });
  const result = await store.prepare(['agent.sqlite', 'agent.sqlite-wal']);
  assert.equal(result.contract, Store.contract);
  const db = store.file('agent.sqlite');
  assert.equal(db.write(new Uint8Array([1, 2, 3]), 2), 3);
  assert.equal(db.size(), 5);
  const output = new Uint8Array(5);
  assert.equal(db.read(output, 0), 5);
  assert.deepEqual(Array.from(output), [0, 0, 1, 2, 3]);
  db.sync();
  assert.ok(mock.calls.includes('flush'));
  store.close();
  assert.equal(store.isClosed(), true);
  assert.ok(mock.calls.includes('close:agent.sqlite'));
});

test('rejects traversal, duplicates, invalid ranges and unprepared files', async () => {
  const mock = fakeScope();
  const store = Store.create({ scope: mock.scope });
  await assert.rejects(store.prepare(['../escape']), /filename/);
  await assert.rejects(store.prepare(['db', 'db']), /Duplicate/);
  await store.prepare(['db']);
  assert.throws(() => store.file('../escape'), /filename/);
  assert.throws(() => store.file('missing'), /not prepared/);
  const db = store.file('db');
  assert.throws(() => db.read([], 0), /Uint8Array/);
  assert.throws(() => db.write(new Uint8Array(1), -1), /position/);
  assert.throws(() => db.truncate(-1), /size/);
  store.close();
  assert.throws(() => db.size(), /closed/);
});

test('closes partially prepared handles if a later file fails', async () => {
  let closed = false;
  const scope = {
    navigator: { storage: { async getDirectory() {
      return { async getFileHandle(name) {
        if (name === 'broken') return { async createSyncAccessHandle() { throw new Error('open failed'); } };
        return { async createSyncAccessHandle() { return {
          read() {}, write() {}, truncate() {}, flush() {}, getSize() { return 0; },
          close() { closed = true; }
        }; } };
      } };
    } } }
  };
  const store = Store.create({ scope });
  await assert.rejects(store.prepare(['ok', 'broken']), /open failed/);
  assert.equal(closed, true);
  assert.throws(() => store.file('ok'), /not prepared/);
});
