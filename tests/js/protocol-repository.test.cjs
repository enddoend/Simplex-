const test = require('node:test');
const assert = require('node:assert/strict');
const { ProtocolRepository } = require('../../assets/js/protocol/protocol-repository.js');

function makeStore() {
  const records = new Map();
  return {
    records,
    async put(id, value) { records.set(id, { id, value, updatedAt: 'now' }); },
    async get(id) { return records.has(id) ? records.get(id).value : null; },
    async putMany(batch) {
      const next = new Map(records);
      batch.forEach((record) => next.set(record.id, { ...record, updatedAt: 'now' }));
      records.clear();
      next.forEach((value, key) => records.set(key, value));
    },
    async getMany(ids) { return ids.map((id) => ({ id, value: records.has(id) ? records.get(id).value : null })); },
    async list() { return Array.from(records.values(), ({ id, updatedAt }) => ({ id, updatedAt })); },
    async delete(id) { records.delete(id); },
    async deleteMany(ids) { ids.forEach((id) => records.delete(id)); },
    async close() { this.closed = true; }
  };
}

test('namespaces protocol records by type and keeps metadata opaque', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  await repository.put('contact', 'alice', { displayName: 'Alice', secret: 'private' }, 'passphrase');
  await repository.put('queue', 'alice', { queueKey: 'secret-key' }, 'passphrase');
  assert.deepEqual(await repository.list('contact'), [{ id: 'alice', updatedAt: 'now' }]);
  assert.equal(store.records.has('simplex/contact/alice'), true);
  assert.equal(store.records.has('simplex/queue/alice'), true);
});

test('persists ratchet state and retry packet in one batch call', async () => {
  const store = makeStore();
  let calls = 0;
  const putMany = store.putMany;
  store.putMany = async (...args) => { calls += 1; return putMany(...args); };
  const repository = new ProtocolRepository({ store });
  await repository.putMany([
    { type: 'ratchet', id: 'contact-1', value: { sendCounter: 4 } },
    { type: 'pending', id: 'message-1', value: { packet: 'ciphertext' } }
  ], 'passphrase');
  assert.equal(calls, 1);
  assert.equal((await repository.get('ratchet', 'contact-1', 'passphrase')).sendCounter, 4);
  assert.equal((await repository.get('pending', 'message-1', 'passphrase')).packet, 'ciphertext');
});

test('scans and deletes matching records without exposing cross-type entries', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: '1', value: { status: 'read' } },
    { type: 'received', id: '2', value: { status: 'new' } },
    { type: 'contact', id: '1', value: { status: 'active' } }
  ], 'passphrase');
  const rows = await repository.scan('received', 'passphrase');
  assert.equal(rows.length, 2);
  assert.equal(await repository.deleteWhere('received', (value) => value.status === 'read', 'passphrase'), 1);
  assert.deepEqual((await repository.scan('received', 'passphrase')).map((row) => row.id), ['2']);
  assert.equal((await repository.scan('contact', 'passphrase')).length, 1);
});

test('rejects unsupported types, traversal IDs and duplicate batch keys', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await assert.rejects(repository.put('unknown', 'x', {}, 'passphrase'), TypeError);
  await assert.rejects(repository.put('contact', '../x', {}, 'passphrase'), TypeError);
  await assert.rejects(repository.putMany([
    { type: 'contact', id: 'same', value: 1 },
    { type: 'contact', id: 'same', value: 2 }
  ], 'passphrase'), /duplicate/);
});


test('unlocks a protocol repository through the vault session API', async () => {
  const sessionStore = makeStore();
  let suppliedPassphrase = null;
  const repository = await ProtocolRepository.unlock({
    async unlockProtocolStore(passphrase) {
      suppliedPassphrase = passphrase;
      return sessionStore;
    }
  }, 'user supplied passphrase');
  assert.equal(suppliedPassphrase, 'user supplied passphrase');
  await repository.put('ratchet', 'contact-a', { counter: 2 }, undefined);
  assert.deepEqual(await repository.get('ratchet', 'contact-a'), { counter: 2 });
  await repository.lock();
  assert.equal(sessionStore.closed, true);
});


test('commits next ratchet state and pending ciphertext as one locked batch', async () => {
  const store = makeStore();
  let lockHeld = false;
  let batchCalls = 0;
  const putMany = store.putMany;
  store.putMany = async (...args) => {
    assert.equal(lockHeld, true, 'durable state write must remain inside the contact lock');
    batchCalls += 1;
    return putMany(...args);
  };
  const repository = new ProtocolRepository({ store });
  const lockManager = {
    async run(contactId, operation) {
      assert.equal(contactId, 'contact-a');
      lockHeld = true;
      try { return await operation(); }
      finally { lockHeld = false; }
    }
  };
  const result = await repository.commitRatchetStep('contact-a', lockManager, async (current) => {
    assert.equal(lockHeld, true);
    assert.equal(current, null);
    return {
      nextState: { sendCounter: 1, chainKey: 'next-secret' },
      pending: { id: 'message-1', packet: { encryptedEnvelope: 'ciphertext' } }
    };
  });
  assert.deepEqual(result, { pendingId: 'message-1' });
  assert.equal(batchCalls, 1);
  assert.deepEqual(await repository.get('ratchet', 'contact-a'), { sendCounter: 1, chainKey: 'next-secret' });
  const pending = await repository.get('pending', 'message-1');
  assert.deepEqual(pending.packet, { encryptedEnvelope: 'ciphertext' });
  assert.equal(pending.status, 'pending');
  assert.equal(Number.isNaN(Date.parse(pending.createdAt)), false);
  assert.equal(lockHeld, false);
});

test('does not overwrite an existing pending packet or partially advance ratchet state', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  await repository.put('pending', 'message-existing', { packet: 'existing' });
  let writes = 0;
  const original = store.putMany;
  store.putMany = async (...args) => { writes += 1; return original(...args); };
  const lockManager = { async run(_contactId, operation) { return operation(); } };
  await assert.rejects(repository.commitRatchetStep('contact-a', lockManager, async () => ({
    nextState: { sendCounter: 99 },
    pending: { id: 'message-existing', packet: 'new-packet' }
  })), /already exists/);
  assert.equal(writes, 0);
  assert.equal(await repository.get('ratchet', 'contact-a'), null);
});

test('requires a cross-tab lock manager and durable packet', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await assert.rejects(repository.commitRatchetStep('contact-a', null, async () => ({})), /lock manager/);
  const lockManager = { async run(_contactId, operation) { return operation(); } };
  await assert.rejects(repository.commitRatchetStep('contact-a', lockManager, async () => ({
    nextState: { sendCounter: 1 },
    pending: { id: 'message-1' }
  })), /outbox packet/);
});

test('lock closes storage and rejects further access', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  await repository.lock();
  assert.equal(store.closed, true);
  await assert.rejects(repository.list('contact'), /locked/);
});
