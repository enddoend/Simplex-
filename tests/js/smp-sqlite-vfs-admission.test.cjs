const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../../assets/js/storage/smp-sqlite-vfs-admission.js');

function fixture(overrides = {}) {
  const calls = [];
  const vfs = {};
  const file = {};
  api.vfsMethods.forEach((name) => {
    vfs[name] = function () { calls.push([name, ...arguments]); return name === 'open' ? { handle: 1 } : 0; };
  });
  api.fileMethods.forEach((name) => {
    file[name] = function () { calls.push([name, ...arguments]); return 0; };
  });
  return {
    calls,
    adapter: {
      contract: api.contract,
      guarantees: Object.fromEntries(api.requiredGuarantees.map((name) => [name, true])),
      vfs,
      file,
      ...overrides
    }
  };
}

test('admits a complete synchronous encrypted SQLite VFS contract', () => {
  const { adapter } = fixture();
  const admitted = api.create(adapter);
  assert.equal(admitted.contract, api.contract);
  assert.equal(admitted.guarantees.encryptedAtRest, true);
  assert.equal(Object.isFrozen(admitted.methods), true);
});

test('snapshots and binds the VFS method surface at admission', () => {
  const { adapter, calls } = fixture();
  const admitted = api.create(adapter);
  const original = adapter.vfs.open;
  adapter.vfs.open = () => { throw new Error('replacement invoked'); };
  assert.deepEqual(admitted.methods.open('db'), { handle: 1 });
  assert.equal(adapter.vfs.open === original, false);
  assert.equal(calls[0][0], 'open');
});

test('rejects a missing SQLite file operation', () => {
  const { adapter } = fixture();
  delete adapter.file.sync;
  assert.throws(() => api.create(adapter), /SQLite file method is required: sync/);
});

test('rejects asynchronous VFS methods instead of adapting promises', () => {
  const { adapter } = fixture();
  adapter.file.sync = async () => 0;
  const admitted = api.create(adapter);
  assert.throws(() => admitted.methods.sync(), /must be synchronous/);
});

test('rejects any guarantee that is not explicitly true', () => {
  const { adapter } = fixture();
  adapter.guarantees.durableSync = false;
  assert.throws(() => api.create(adapter), /durableSync/);
});

test('rejects extra or missing guarantee claims', () => {
  const { adapter } = fixture();
  adapter.guarantees.experimental = true;
  assert.throws(() => api.create(adapter), /match the required contract exactly/);
});

test('rejects accessor-backed guarantee declarations without invoking getters', () => {
  const { adapter } = fixture();
  let invoked = false;
  Object.defineProperty(adapter.guarantees, 'encryptedAtRest', {
    configurable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => api.create(adapter), /own data property/);
  assert.equal(invoked, false);
});

test('rejects unsupported contract versions', () => {
  const { adapter } = fixture();
  adapter.contract = 'simplex-sqlite-vfs-v0';
  assert.throws(() => api.create(adapter), /Unsupported SQLite VFS contract/);
});

test('rejects accessor-backed VFS methods without invoking getters', () => {
  const { adapter } = fixture();
  let invoked = false;
  Object.defineProperty(adapter.vfs, 'open', {
    configurable: true,
    get() { invoked = true; return () => 0; }
  });
  assert.throws(() => api.create(adapter), /own data property/);
  assert.equal(invoked, false);
});

test('does not expose the caller-owned adapter or mutable guarantee object', () => {
  const { adapter } = fixture();
  const admitted = api.create(adapter);
  adapter.guarantees.encryptedAtRest = false;
  assert.equal(admitted.guarantees.encryptedAtRest, true);
  assert.equal(Object.isFrozen(admitted.guarantees), true);
});

test('rejects non-plain adapter and method namespaces', () => {
  const { adapter } = fixture();
  assert.throws(() => api.create(Object.assign(Object.create({ inherited: true }), adapter)), /plain object/);
  const other = fixture().adapter;
  other.file = Object.create(other.file);
  assert.throws(() => api.create(other), /plain object/);
});
