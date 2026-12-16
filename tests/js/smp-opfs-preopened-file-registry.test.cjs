'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Registry = require('../../assets/js/storage/smp-opfs-preopened-file-registry.js');

function fakeStore(names) {
  const files = new Map();
  names.forEach(name => files.set(name, {
    read() { return 0; }, write() { return 0; }, truncate() {},
    sync() {}, size() { return 0; }, close() {}
  }));
  return { file(name) { if (!files.has(name)) throw new Error('not prepared'); return files.get(name); } };
}

test('registers prepared handles and seals immutable filename inventory', () => {
  const registry = Registry.create({ store: fakeStore(['agent.sqlite', 'agent.sqlite-wal']) });
  assert.deepEqual(registry.register(['agent.sqlite', 'agent.sqlite-wal']), ['agent.sqlite', 'agent.sqlite-wal']);
  assert.deepEqual(registry.seal(), { contract: Registry.contract, fileCount: 2 });
  assert.equal(registry.fullPathname('agent.sqlite'), '/pfcc-simplex/agent.sqlite');
  assert.equal(registry.open('agent.sqlite', Registry.openFlags.READWRITE | Registry.openFlags.MAIN_DB).result, Registry.resultCodes.OK);
  assert.equal(registry.open('agent.sqlite-wal', Registry.openFlags.READWRITE | Registry.openFlags.WAL).result, Registry.resultCodes.OK);
});

test('rejects traversal, separators, URI escapes and duplicate names', () => {
  const registry = Registry.create({ store: fakeStore(['db']) });
  for (const path of ['../db', 'a/b', '/db', 'C:db', '%2e%2e', 'a\\b', 'a\0b']) {
    assert.throws(() => registry.register([path]), /canonical|flat/);
  }
  assert.throws(() => registry.register(['db', 'db']), /Duplicate/);
});

test('does not permit create, delete-on-close, exclusive or unsupported file types', () => {
  const registry = Registry.create({ store: fakeStore(['db']) });
  registry.register(['db']); registry.seal();
  const f = Registry.openFlags;
  assert.equal(registry.open('db', f.READWRITE | f.CREATE | f.MAIN_DB).result, Registry.resultCodes.CANTOPEN);
  assert.equal(registry.open('db', f.READWRITE | f.DELETEONCLOSE | f.MAIN_DB).result, Registry.resultCodes.CANTOPEN);
  assert.equal(registry.open('db', f.READWRITE | f.EXCLUSIVE | f.MAIN_DB).result, Registry.resultCodes.CANTOPEN);
  assert.equal(registry.open('db', f.READWRITE | 0x00000200).result, Registry.resultCodes.CANTOPEN);
});

test('requires registry seal before open and fails after close', () => {
  const registry = Registry.create({ store: fakeStore(['db']) });
  registry.register(['db']);
  assert.throws(() => registry.open('db', Registry.openFlags.READWRITE | Registry.openFlags.MAIN_DB), /sealed/);
  registry.seal(); registry.close();
  assert.throws(() => registry.fullPathname('db'), /closed/);
});

test('access only reports preopened files and valid read/write access flags', () => {
  const registry = Registry.create({ store: fakeStore(['db']) });
  registry.register(['db']); registry.seal();
  assert.equal(registry.access('db', 0), true);
  assert.equal(registry.access('missing', 0), false);
  assert.equal(registry.access('db', 3), true);
  assert.equal(registry.access('db', 8), false);
});
