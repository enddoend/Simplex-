const test = require('node:test');
const assert = require('node:assert/strict');
const bridgeApi = require('../../assets/js/storage/smp-agent-vault-bridge.js');

function fixture() {
  const records = new Map();
  const locks = [];
  let active = true;
  const store = {
    async get(id) { return records.has(id) ? records.get(id) : null; },
    async put(id, value) { records.set(id, value); },
    async putMany(rows) { rows.forEach((row) => records.set(row.id, row.value)); },
    async list() { return Array.from(records.keys()).map((id) => ({ id })); },
    async delete(id) { records.delete(id); },
    async close() {}
  };
  const bridge = bridgeApi.create({
    sessionStore: store,
    async withLock(name, operation) {
      locks.push(name);
      if (!active) throw new Error('test lock closed');
      return operation();
    }
  });
  return { bridge, records, locks, store };
}

test('stores and retrieves Agent records through the encrypted session abstraction', async () => {
  const { bridge, records } = fixture();
  const bytes = new Uint8Array([1, 2, 3]);
  await bridge.put('ratchet', 'contact-1', { counter: 3, state: 'active', bytes });
  bytes[0] = 99;
  const value = await bridge.get('ratchet', 'contact-1');
  assert.equal(value.counter, 3);
  assert.equal(value.state, 'active');
  assert.deepEqual(Array.from(value.bytes), [1, 2, 3]);
  assert.equal(records.has('simplex/agent/ratchet/contact-1'), true);
});

test('isolates storage namespaces and lists only keys in the requested namespace', async () => {
  const { bridge } = fixture();
  await bridge.put('queue', 'q1', { status: 'secured' });
  await bridge.put('connection', 'c1', { status: 'active' });
  assert.deepEqual(await bridge.list('queue'), ['q1']);
  assert.deepEqual(await bridge.list('connection'), ['c1']);
});

test('uses one atomic vault batch for multi-record protocol updates', async () => {
  const { bridge, records, locks } = fixture();
  await bridge.putMany('ratchet', [
    { key: 'state-1', value: { counter: 1 } },
    { key: 'outbox-1', value: { packet: new Uint8Array([4, 5]) } }
  ]);
  assert.equal(records.size, 2);
  assert.equal(locks.at(-1), 'simplex-agent-vault-ratchet');
});

test('rejects namespace traversal, invalid keys and duplicate batch keys', async () => {
  const { bridge } = fixture();
  await assert.rejects(bridge.put('../vault', 'x', { a: 1 }), /namespace is not permitted/);
  await assert.rejects(bridge.put('ratchet', '../secret', { a: 1 }), /key is invalid/);
  await assert.rejects(bridge.putMany('ratchet', [
    { key: 'same', value: { a: 1 } },
    { key: 'same', value: { a: 2 } }
  ]), /duplicate keys/);
});

test('rejects accessor-backed and unsupported record values', async () => {
  const { bridge } = fixture();
  let called = false;
  const unsafe = {};
  Object.defineProperty(unsafe, 'secret', { get() { called = true; return 'x'; } });
  await assert.rejects(bridge.put('agent', 'unsafe', unsafe), /cannot contain accessors/);
  assert.equal(called, false);
  await bridge.put('agent', 'nested', { nested: { secret: true }, list: [{ count: 2 }] });
  const restored = await bridge.get('agent', 'nested');
  assert.equal(restored.nested.secret, true);
  assert.equal(restored.list[0].count, 2);
});

test('requires atomic putMany support for multi-record protocol writes', async () => {
  const store = {
    async get() { return null; },
    async put() {},
    async list() { return []; },
    async delete() {},
    async close() {}
  };
  const bridge = bridgeApi.create({
    sessionStore: store,
    async withLock(name, operation) { return operation(); }
  });
  await assert.rejects(bridge.putMany('ratchet', [{ key: 'one', value: { counter: 1 } }]), /Atomic Agent batch storage/);
});

test('close immediately blocks all subsequent reads and writes', async () => {
  const { bridge } = fixture();
  assert.equal(await bridge.close(), true);
  assert.equal(bridge.isActive(), false);
  await assert.rejects(bridge.get('agent', 'state'), /locked/);
  await assert.rejects(bridge.put('agent', 'state', { ready: false }), /locked/);
});

test('rejects accessor-backed Agent batch fields without invoking getters', async () => {
  const { bridge } = fixture();
  let invoked = false;
  const record = { value: { counter: 1 } };
  Object.defineProperty(record, 'key', {
    enumerable: true,
    get() { invoked = true; return 'ratchet-1'; }
  });
  await assert.rejects(bridge.putMany('ratchet', [record]), /own data properties/);
  assert.equal(invoked, false);
});

test('rejects extra Agent batch fields and non-plain records', async () => {
  const { bridge } = fixture();
  await assert.rejects(bridge.putMany('agent', [
    { key: 'one', value: { state: true }, extra: 'unexpected' }
  ]), /exactly key and value/);
  await assert.rejects(bridge.putMany('agent', [
    Object.assign(Object.create({ inherited: true }), { key: 'two', value: { state: true } })
  ]), /plain object/);
});

test('ignores accessor-backed IDs returned by a compromised list adapter', async () => {
  const store = {
    async get() { return null; },
    async put() {},
    async putMany() {},
    async list() {
      let invoked = false;
      const row = {};
      Object.defineProperty(row, 'id', {
        enumerable: true,
        get() { invoked = true; throw new Error('getter executed'); }
      });
      assert.equal(invoked, false);
      return [row, { id: 'simplex/agent/queue/safe-key' }];
    },
    async delete() {},
    async close() {}
  };
  const bridge = bridgeApi.create({
    sessionStore: store,
    async withLock(name, operation) { return operation(); }
  });
  assert.deepEqual(await bridge.list('queue'), ['safe-key']);
});

test('creates an Agent bridge from VaultStore and closes the real key session', async () => {
  const records = new Map();
  let receivedPassphrase;
  let closed = 0;
  const vaultStore = {
    async unlockProtocolStore(passphrase) {
      receivedPassphrase = passphrase;
      return {
        async get(id) { return records.has(id) ? records.get(id) : null; },
        async put(id, value) { records.set(id, value); },
        async putMany(rows) { rows.forEach((row) => records.set(row.id, row.value)); },
        async list() { return Array.from(records.keys()).map((id) => ({ id })); },
        async delete(id) { records.delete(id); },
        async close() { closed += 1; }
      };
    }
  };
  const bridge = await bridgeApi.createFromVaultStore({
    vaultStore,
    passphrase: 'one-time-test-passphrase',
    async withLock(name, operation) { return operation(); }
  });
  assert.equal(receivedPassphrase, 'one-time-test-passphrase');
  await bridge.put('agent', 'identity', { version: 1 });
  assert.equal((await bridge.get('agent', 'identity')).version, 1);
  assert.equal(await bridge.close(), true);
  assert.equal(closed, 1);
  assert.equal(bridge.isActive(), false);
  await assert.rejects(bridge.get('agent', 'identity'), /locked/);
});

test('closes an unlocked VaultStore session if bridge construction fails', async () => {
  let closed = 0;
  const vaultStore = {
    async unlockProtocolStore() {
      return {
        async get() {}, async put() {}, async close() { closed += 1; }
      };
    }
  };
  await assert.rejects(bridgeApi.createFromVaultStore({
    vaultStore,
    passphrase: 'test-passphrase',
    async withLock(name, operation) { return operation(); }
  }), /incomplete or non-closeable protocol session/);
  assert.equal(closed, 1);
});

test('rejects empty passphrases before attempting to unlock VaultStore', async () => {
  let unlocked = false;
  await assert.rejects(bridgeApi.createFromVaultStore({
    vaultStore: {
      async unlockProtocolStore() { unlocked = true; }
    },
    passphrase: '',
    async withLock(name, operation) { return operation(); }
  }), /non-empty vault passphrase/);
  assert.equal(unlocked, false);
});

test('concurrent close calls await one underlying VaultStore shutdown', async () => {
  let releaseClose;
  let closeCalls = 0;
  const sessionStore = {
    async get() { return null; },
    async put() {},
    async putMany() {},
    async list() { return []; },
    async delete() {},
    close() {
      closeCalls += 1;
      return new Promise((resolve) => { releaseClose = resolve; });
    }
  };
  const bridge = bridgeApi.create({
    sessionStore,
    async withLock(name, operation) { return operation(); },
    closeSession: () => sessionStore.close()
  });
  const first = bridge.close();
  const second = bridge.close();
  assert.equal(closeCalls, 1);
  assert.equal(bridge.isActive(), false);
  releaseClose();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(closeCalls, 1);
});


test('close drains in-flight vault operations before zeroizing the session', async () => {
  let releaseRead;
  let closeCalls = 0;
  const sessionStore = {
    get() {
      return new Promise((resolve) => { releaseRead = () => resolve({ state: 'read-complete' }); });
    },
    async put() {},
    async putMany() {},
    async list() { return []; },
    async delete() {},
    async close() { closeCalls += 1; }
  };
  const bridge = bridgeApi.create({
    sessionStore,
    async withLock(name, operation) { return operation(); },
    closeSession: () => sessionStore.close()
  });

  const read = bridge.get('agent', 'state');
  await Promise.resolve();
  const closing = bridge.close();
  assert.equal(bridge.isActive(), false);
  assert.equal(closeCalls, 0);
  await assert.rejects(bridge.get('agent', 'another'), /locked/);

  releaseRead();
  assert.equal((await read).state, 'read-complete');
  assert.equal(await closing, true);
  assert.equal(closeCalls, 1);
});


test('rejects bridge sessions without an explicit shutdown path', () => {
  const store = {
    async get() { return null; },
    async put() {},
    async putMany() {},
    async list() { return []; },
    async delete() {}
  };
  assert.throws(() => bridgeApi.create({
    sessionStore: store,
    async withLock(name, operation) { return operation(); }
  }), /closeable unlocked encrypted IndexedDB vault session/);
});


test('snapshots lock, storage and shutdown capabilities against caller mutation', async () => {
  const records = new Map();
  const sessionStore = {
    async get(id) { return records.has(id) ? records.get(id) : null; },
    async put(id, value) { records.set(id, value); },
    async putMany(rows) { rows.forEach((row) => records.set(row.id, row.value)); },
    async list() { return Array.from(records.keys()).map((id) => ({ id })); },
    async delete(id) { records.delete(id); },
    async close() { closed += 1; }
  };
  let lockCalls = 0;
  let closed = 0;
  const options = {
    sessionStore,
    async withLock(name, operation) {
      lockCalls += 1;
      return operation();
    },
    async closeSession() { closed += 10; }
  };
  const bridge = bridgeApi.create(options);

  options.withLock = async () => { throw new Error('mutated lock must not run'); };
  options.closeSession = async () => { throw new Error('mutated shutdown must not run'); };
  sessionStore.get = async () => { throw new Error('mutated store method must not run'); };
  sessionStore.close = async () => { throw new Error('mutated store close must not run'); };

  await bridge.put('agent', 'stable', { value: 7 });
  assert.equal((await bridge.get('agent', 'stable')).value, 7);
  assert.equal(lockCalls, 2);
  assert.equal(await bridge.close(), true);
  assert.equal(closed, 10);
});
