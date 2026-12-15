const test = require('node:test');
const assert = require('node:assert/strict');
const { EncryptedThreadStore } = require('../../assets/js/storage/encrypted-thread-store.js');

function setup(options) {
  const records = new Map();
  const sessionStore = {
    async get(id) { return records.get(id) || null; },
    async put(id, value) { records.set(id, structuredClone(value)); },
    async list() { return [...records.keys()].map((id) => ({ id })); },
    async putMany(items) {
      const staged = items.map((item) => [item.id, structuredClone(item.value)]);
      staged.forEach(([id, value]) => records.set(id, value));
    }
  };
  const locks = new Map();
  const withLock = async (key, callback) => {
    const previous = locks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    locks.set(key, previous.then(() => current));
    await previous;
    try { return await callback(); } finally { release(); }
  };
  return { thread: new EncryptedThreadStore({ sessionStore, withLock, ...(options || {}) }), records };
}
function msg(overrides) {
  return { messageId: 'abcdefghijklmnop', direction: 'outbound', ciphertext: new Uint8Array([1,2,3,4]), createdAt: 100, deliveryState: 'queued', ...(overrides || {}) };
}

test('persists only ciphertext and bounded protocol metadata in the vault session', async () => {
  const { thread, records } = setup();
  await thread.append(12, msg());
  const stored = records.get('simplex/thread/12/abcdefghijklmnop');
  assert.equal(stored.schema, 1);
  assert.equal(stored.ciphertext, 'AQIDBA==');
  assert.equal(Object.hasOwn(stored, 'text'), false);
  assert.equal(Object.hasOwn(stored, 'plaintext'), false);
});

test('snapshots single-message bytes and metadata before waiting for the contact lock', async () => {
  const records = new Map();
  const sessionStore = {
    async get(id) { return records.get(id) || null; },
    async put(id, value) { records.set(id, structuredClone(value)); },
    async list() { return [...records.keys()].map((id) => ({ id })); }
  };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const thread = new EncryptedThreadStore({
    sessionStore,
    withLock: async (_key, callback) => { await gate; return callback(); }
  });
  const input = msg();
  const pending = thread.append(12, input);
  input.ciphertext.fill(9);
  input.messageId = 'qrstuvwxyzABCDEF';
  input.createdAt = 999;
  input.deliveryState = 'failed';
  release();
  await pending;
  const stored = records.get('simplex/thread/12/abcdefghijklmnop');
  assert.equal(stored.ciphertext, 'AQIDBA==');
  assert.equal(stored.createdAt, 100);
  assert.equal(stored.deliveryState, 'queued');
  assert.equal(records.has('simplex/thread/12/qrstuvwxyzABCDEF'), false);
});

test('snapshots every batch message before waiting for the contact lock', async () => {
  const records = new Map();
  const sessionStore = {
    async get(id) { return records.get(id) || null; },
    async put(id, value) { records.set(id, structuredClone(value)); },
    async list() { return [...records.keys()].map((id) => ({ id })); },
    async putMany(items) {
      items.forEach((item) => records.set(item.id, structuredClone(item.value)));
    }
  };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const thread = new EncryptedThreadStore({
    sessionStore,
    withLock: async (_key, callback) => { await gate; return callback(); }
  });
  const first = msg();
  const batch = [first, msg({ messageId: 'qrstuvwxyzABCDEF', createdAt: 101 })];
  const pending = thread.appendMany(12, batch);
  first.ciphertext.fill(8);
  first.messageId = 'tampered-message-id';
  first.createdAt = 777;
  batch.reverse();
  batch.length = 1;
  release();
  const result = await pending;
  assert.equal(result.inserted, 2);
  assert.equal(result.duplicates, 0);
  assert.equal(records.get('simplex/thread/12/abcdefghijklmnop').ciphertext, 'AQIDBA==');
  assert.equal(records.get('simplex/thread/12/abcdefghijklmnop').createdAt, 100);
  assert.equal(records.has('simplex/thread/12/tampered-message-id'), false);
});

test('returns ciphertext records in deterministic chronological order', async () => {
  const { thread } = setup();
  await thread.append(12, msg({ messageId: 'abcdefghijklmnop', createdAt: 200 }));
  await thread.append(12, msg({ messageId: 'qrstuvwxyzABCDEF', createdAt: 100 }));
  const rows = await thread.list(12);
  assert.deepEqual(rows.map((row) => row.createdAt), [100, 200]);
  assert.deepEqual([...rows[0].ciphertext], [1,2,3,4]);
});

test('reads a thread under the same exclusive contact lock as writes', async () => {
  let release;
  let listCalls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const sessionStore = {
    async get() { return null; },
    async put() {},
    async list() { listCalls += 1; return []; }
  };
  const thread = new EncryptedThreadStore({
    sessionStore,
    withLock: async (_key, callback) => { await gate; return callback(); }
  });
  const pending = thread.list(12);
  await Promise.resolve();
  assert.equal(listCalls, 0);
  release();
  assert.deepEqual(await pending, []);
  assert.equal(listCalls, 1);
});

test('deduplicates message IDs under the per-contact lock', async () => {
  const { thread } = setup();
  const first = await thread.append(12, msg());
  const second = await thread.append(12, msg());
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
});

test('requires authenticated SMP receipt verification for peer delivery states', async () => {
  const { thread } = setup();
  await thread.append(12, msg());
  assert.equal(await thread.updateDelivery(12, 'abcdefghijklmnop', 'sent'), true);
  await assert.rejects(thread.updateDelivery(12, 'abcdefghijklmnop', 'acknowledged', { proof: 'untrusted' }), /authenticated SMP delivery receipt/);
  await assert.rejects(thread.updateDelivery(12, 'abcdefghijklmnop', 'received'), /authenticated SMP delivery receipt/);
  await assert.rejects(thread.updateDelivery(12, 'abcdefghijklmnop', 'queued'), /Invalid message delivery-state/);
});

test('accepts received and acknowledged only after the injected SMP receipt verifier approves', async () => {
  const { thread } = setup({ verifyReceipt: async ({ receipt, nextState, messageId }) => receipt.valid === true && receipt.state === nextState && receipt.messageId === messageId });
  await thread.append(12, msg());
  await thread.updateDelivery(12, 'abcdefghijklmnop', 'sent');
  await assert.rejects(thread.updateDelivery(12, 'abcdefghijklmnop', 'received', { valid: false, state: 'received', messageId: 'abcdefghijklmnop' }), /authenticated SMP delivery receipt/);
  assert.equal(await thread.updateDelivery(12, 'abcdefghijklmnop', 'received', { valid: true, state: 'received', messageId: 'abcdefghijklmnop' }), true);
  assert.equal(await thread.updateDelivery(12, 'abcdefghijklmnop', 'acknowledged', { valid: true, state: 'acknowledged', messageId: 'abcdefghijklmnop' }), true);
});

test('snapshots and freezes receipt metadata before asynchronous verification', async () => {
  let observed;
  const { thread } = setup({
    verifyReceipt: async ({ receipt }) => {
      observed = receipt;
      assert.equal(Object.isFrozen(receipt), true);
      assert.equal(Object.isFrozen(receipt.proof), true);
      return receipt.proof.value === 'original' && receipt.bytes[0] === 7;
    }
  });
  await thread.append(12, msg());
  await thread.updateDelivery(12, 'abcdefghijklmnop', 'sent');
  const receipt = { proof: { value: 'original' }, bytes: new Uint8Array([7, 8]) };
  const pending = thread.updateDelivery(12, 'abcdefghijklmnop', 'received', receipt);
  receipt.proof.value = 'tampered';
  receipt.bytes[0] = 99;
  await pending;
  assert.equal(observed.proof.value, 'original');
  assert.deepEqual([...observed.bytes], [7, 8]);
});

test('rejects non-byte typed arrays in receipt metadata', async () => {
  let verifierCalls = 0;
  const { thread } = setup({
    verifyReceipt: async () => { verifierCalls += 1; return true; }
  });
  await thread.append(12, msg());
  await thread.updateDelivery(12, 'abcdefghijklmnop', 'sent');
  await assert.rejects(
    thread.updateDelivery(12, 'abcdefghijklmnop', 'received', { values: new Uint16Array([1, 2]) }),
    /only Uint8Array and DataView/
  );
  assert.equal(verifierCalls, 0);
});

test('rejects cyclic, accessor-based, sparse and oversized receipt metadata before verification', async () => {
  let verifierCalls = 0;
  const { thread } = setup({
    verifyReceipt: async () => { verifierCalls += 1; return true; }
  });
  await thread.append(12, msg());
  await thread.updateDelivery(12, 'abcdefghijklmnop', 'sent');
  const cyclic = {};
  cyclic.self = cyclic;
  await assert.rejects(
    thread.updateDelivery(12, 'abcdefghijklmnop', 'received', cyclic),
    /cyclic or exceeds/
  );
  const accessor = {};
  Object.defineProperty(accessor, 'proof', { enumerable: true, get() { throw new Error('getter executed'); } });
  await assert.rejects(
    thread.updateDelivery(12, 'abcdefghijklmnop', 'received', accessor),
    /accessors/
  );
  const arrayAccessor = [];
  Object.defineProperty(arrayAccessor, '0', { enumerable: true, get() { throw new Error('array getter executed'); } });
  arrayAccessor.length = 1;
  await assert.rejects(
    thread.updateDelivery(12, 'abcdefghijklmnop', 'received', { values: arrayAccessor }),
    /holes or accessors/
  );
  await assert.rejects(
    thread.updateDelivery(12, 'abcdefghijklmnop', 'received', { bytes: new Uint8Array(65537) }),
    /64 KiB/
  );
  assert.equal(verifierCalls, 0);
});

test('rejects invalid contact, plaintext-like payloads and malformed ciphertext', async () => {
  const { thread } = setup();
  await assert.rejects(thread.append(0, msg()), /contact ID/);
  await assert.rejects(thread.append(12, msg({ ciphertext: 'not-bytes' })), /Uint8Array/);
  await assert.rejects(thread.append(12, msg({ ciphertext: new Uint8Array() })), /bounded/);
  await assert.rejects(thread.append(12, msg({ messageId: 'bad' })), /Message ID/);
});

test('requires an exclusive per-contact lock', () => {
  assert.throws(() => new EncryptedThreadStore({ sessionStore: {}, }), /unlocked encrypted vault/);
  assert.throws(() => new EncryptedThreadStore({ sessionStore: { get(){}, put(){}, list(){} } }), /exclusive lock/);
});


test('appends a bounded inbound batch atomically and reports duplicates', async () => {
  const { thread, records } = setup();
  const result = await thread.appendMany(12, [
    msg({ messageId: 'abcdefghijklmnop' }),
    msg({ messageId: 'qrstuvwxyzABCDEF', direction: 'inbound', createdAt: 101 })
  ]);
  assert.equal(result.inserted, 2);
  assert.equal(result.duplicates, 0);
  assert.equal(records.size, 2);
  const repeated = await thread.appendMany(12, [
    msg({ messageId: 'abcdefghijklmnop' }),
    msg({ messageId: 'qrstuvwxyzABCDEF', direction: 'inbound', createdAt: 101 })
  ]);
  assert.equal(repeated.inserted, 0);
  assert.equal(repeated.duplicates, 2);
});

test('rejects a batch before writing if it exceeds bounds or has duplicate IDs', async () => {
  const { thread, records } = setup();
  await assert.rejects(thread.appendMany(12, []), /between 1 and 100/);
  await assert.rejects(thread.appendMany(12, [msg(), msg()]), /duplicate IDs/);
  await assert.rejects(thread.appendMany(12, Array.from({ length: 101 }, (_, index) =>
    msg({ messageId: 'id_' + String(index).padStart(13, '0') })
  )), /between 1 and 100/);
  assert.equal(records.size, 0);
});

test('does not partially append when the atomic vault batch write fails', async () => {
  const { thread, records } = setup();
  thread.store.putMany = async () => { throw new Error('simulated transaction failure'); };
  await assert.rejects(thread.appendMany(12, [
    msg({ messageId: 'abcdefghijklmnop' }),
    msg({ messageId: 'qrstuvwxyzABCDEF' })
  ]), /simulated transaction failure/);
  assert.equal(records.size, 0);
});
