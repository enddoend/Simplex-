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


test('commits inbound ratchet state, decoded message and processed ledger atomically', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  await repository.putMany([
    { type: 'received', id: 'msg-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', value: {
      version: 1, messageId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      ciphertext: new Uint8Array([9, 8, 7]), receivedAt: '2026-12-15T00:00:00.000Z'
    } },
    { type: 'session', id: 'ack-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', value: {
      version: 1, status: 'acknowledged', messageId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', receivedAt: '2026-12-15T00:00:00.000Z',
      acknowledgedAt: '2026-12-15T00:00:01.000Z'
    } }
  ]);
  let lockHeld = false;
  let batchCount = 0;
  const originalPutMany = store.putMany;
  store.putMany = async (...args) => {
    assert.equal(lockHeld, true);
    batchCount += 1;
    return originalPutMany(...args);
  };
  const lockManager = {
    async run(contactId, operation) {
      assert.equal(contactId, 'creator-7-subscriber-12');
      lockHeld = true;
      try { return await operation(); }
      finally { lockHeld = false; }
    }
  };
  await repository.initializeAgentChain('creator-7-subscriber-12', 0n, new Uint8Array(0), lockManager);
  const result = await repository.commitInboundRatchetStep(
    'creator-7-subscriber-12',
    lockManager,
    { messageRecordId: 'msg-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ledgerRecordId: 'ack-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    async (currentState, stored) => {
      assert.equal(currentState, null);
      assert.deepEqual(Array.from(stored.ciphertext), [9, 8, 7]);
      return {
        nextState: { receiveCounter: 1, chainKey: 'next-chain-secret' },
        message: { format: 'chat-message-v1', body: 'hello', sender: 'creator' },
        chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32).fill(3), hashAlgorithm: 'SHA-256' }
      };
    }
  );
  assert.equal(result.status, 'processed');
  assert.equal(batchCount, 1);
  assert.equal(lockHeld, false);
  assert.equal((await repository.get('ratchet', 'creator-7-subscriber-12')).receiveCounter, 1);
  const received = await repository.get('received', 'msg-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  assert.equal(received.status, 'processed');
  assert.equal(received.message.body, 'hello');
  assert.deepEqual(Array.from(received.ciphertext), [9, 8, 7]);
  assert.equal((await repository.get('session', 'ack-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status, 'processed');
});

test('does not advance inbound ratchet or expose decoded data when crypto stage fails', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: 'msg-cccccccccccccccccccccccccccccccccccccccccccccccc', value: {
      messageId: 'cccccccccccccccccccccccccccccccccccccccccccccccc', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', ciphertext: new Uint8Array([1, 2])
    } },
    { type: 'session', id: 'ack-cccccccccccccccccccccccccccccccccccccccccccccccc', value: { version: 1, status: 'acknowledged', messageId: 'cccccccccccccccccccccccccccccccccccccccccccccccc', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  await repository.initializeAgentChain('contact-fail', 0n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-fail', lockManager,
    { messageRecordId: 'msg-cccccccccccccccccccccccccccccccccccccccccccccccc', ledgerRecordId: 'ack-cccccccccccccccccccccccccccccccccccccccccccccccc' },
    async () => { throw new Error('router authentication failed'); }
  ), /router authentication failed/);
  assert.equal(await repository.get('ratchet', 'contact-fail'), null);
  assert.equal((await repository.get('received', 'msg-cccccccccccccccccccccccccccccccccccccccccccccccc')).status, undefined);
  assert.equal((await repository.get('session', 'ack-cccccccccccccccccccccccccccccccccccccccccccccccc')).status, 'acknowledged');
});

test('requires acknowledged delivery and suppresses already processed inbound duplicates', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: 'msg-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', value: {
      messageId: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', ciphertext: new Uint8Array([1])
    } },
    { type: 'session', id: 'ack-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', value: { version: 1, status: 'ack_pending', messageId: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  const delivery = { messageRecordId: 'msg-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', ledgerRecordId: 'ack-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' };
  await repository.initializeAgentChain('contact-1', 0n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep('contact-1', lockManager, delivery, async () => ({
    nextState: {}, message: { body: 'must not process' }
  })), /durably acknowledged/);
  await repository.put('session', 'ack-eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', { version: 1, status: 'processed', messageId: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' });
  const result = await repository.commitInboundRatchetStep('contact-1', lockManager, delivery, async () => {
    throw new Error('must not be called for duplicate');
  });
  assert.equal(result.status, 'duplicate');
});

test('rejects malformed inbound step results without partial state writes', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: 'msg-111111111111111111111111111111111111111111111111', value: {
      messageId: '111111111111111111111111111111111111111111111111', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', ciphertext: new Uint8Array([1])
    } },
    { type: 'session', id: 'ack-111111111111111111111111111111111111111111111111', value: { version: 1, status: 'acknowledged', messageId: '111111111111111111111111111111111111111111111111', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  await repository.initializeAgentChain('contact-invalid', 0n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-invalid', lockManager,
    { messageRecordId: 'msg-111111111111111111111111111111111111111111111111', ledgerRecordId: 'ack-111111111111111111111111111111111111111111111111' },
    async () => ({ nextState: { receiveCounter: 1 } })
  ), /decoded message record/);
  assert.equal(await repository.get('ratchet', 'contact-invalid'), null);
  assert.equal((await repository.get('session', 'ack-111111111111111111111111111111111111111111111111')).status, 'acknowledged');
});


test('rejects a ledger bound to another recipient queue before ratchet processing', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: 'msg-999999999999999999999999999999999999999999999999', value: {
      messageId: '999999999999999999999999999999999999999999999999', queueId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', ciphertext: new Uint8Array([4, 5, 6])
    } },
    { type: 'session', id: 'ack-999999999999999999999999999999999999999999999999', value: {
      version: 1, status: 'acknowledged', messageId: '999999999999999999999999999999999999999999999999', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  let called = false;
  await repository.initializeAgentChain('contact-queue-mismatch', 0n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-queue-mismatch',
    lockManager,
    { messageRecordId: 'msg-999999999999999999999999999999999999999999999999', ledgerRecordId: 'ack-999999999999999999999999999999999999999999999999' },
    async () => { called = true; return { nextState: {}, message: { body: 'never' } }; }
  ), /same queue delivery/);
  assert.equal(called, false);
  assert.equal(await repository.get('ratchet', 'contact-queue-mismatch'), null);
});

test('initializes and persists a protocol-derived agent chain exactly once', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  const lockManager = { async run(_id, operation) { return operation(); } };
  const initialHash = new Uint8Array(32).fill(0x5a);
  const result = await repository.initializeAgentChain('contact-chain', 42n, initialHash, lockManager);
  assert.deepEqual(result, { contactId: 'contact-chain', nextMessageId: 42n });
  const stored = await repository.get('session', 'chain-contact-chain');
  assert.equal(stored.nextMessageId, 42n);
  assert.equal(stored.hashAlgorithm, 'SHA-256');
  assert.deepEqual(stored.previousHash, initialHash);
  await assert.rejects(
    repository.initializeAgentChain('contact-chain', 0n, new Uint8Array(0), lockManager),
    /already initialized/
  );
  assert.equal((await repository.get('session', 'chain-contact-chain')).nextMessageId, 42n);
});

test('rejects malformed initial agent chain state before storage', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  const lockManager = { async run(_id, operation) { return operation(); } };
  await assert.rejects(repository.initializeAgentChain('contact-bad', -1n, new Uint8Array(0), lockManager), /unsigned 64-bit/);
  await assert.rejects(repository.initializeAgentChain('contact-bad', 1n, new Uint8Array(31), lockManager), /32-byte/);
  assert.equal(await repository.get('session', 'chain-contact-bad'), null);
});

test('fails closed on inbound delivery when agent chain was not initialized', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.putMany([
    { type: 'received', id: 'msg-dddddddddddddddddddddddddddddddddddddddddddddddd', value: {
      messageId: 'dddddddddddddddddddddddddddddddddddddddddddddddd', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', ciphertext: new Uint8Array([1])
    } },
    { type: 'session', id: 'ack-dddddddddddddddddddddddddddddddddddddddddddddddd', value: {
      version: 1, status: 'acknowledged', messageId: 'dddddddddddddddddddddddddddddddddddddddddddddddd', queueId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  let decryptCalled = false;
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-no-chain', lockManager,
    { messageRecordId: 'msg-dddddddddddddddddddddddddddddddddddddddddddddddd', ledgerRecordId: 'ack-dddddddddddddddddddddddddddddddddddddddddddddddd' },
    async () => { decryptCalled = true; return { nextState: {}, message: {} }; }
  ), /chain state is missing or invalid/);
  assert.equal(decryptCalled, false);
  assert.equal(await repository.get('ratchet', 'contact-no-chain'), null);
});


test('rejects skipped inbound agent message IDs without committing any state', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const messageId = 'abababababababababababababababababababababababab';
  const queueId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  await repository.putMany([
    { type: 'received', id: 'msg-' + messageId, value: { messageId, queueId, ciphertext: new Uint8Array([1, 2]) } },
    { type: 'session', id: 'ack-' + messageId, value: { version: 1, status: 'acknowledged', messageId, queueId } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  await repository.initializeAgentChain('contact-skip', 4n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-skip', lockManager,
    { messageRecordId: 'msg-' + messageId, ledgerRecordId: 'ack-' + messageId },
    async () => ({
      nextState: { receiveCounter: 1 },
      message: { body: 'must not commit' },
      chainState: { nextMessageId: 6n, previousHash: new Uint8Array(32).fill(7), hashAlgorithm: 'SHA-256' }
    })
  ), /exact successor/);
  assert.equal(await repository.get('ratchet', 'contact-skip'), null);
  assert.equal((await repository.get('session', 'chain-contact-skip')).nextMessageId, 4n);
  assert.equal((await repository.get('session', 'ack-' + messageId)).status, 'acknowledged');
});

test('requires a SHA-256 digest for the next inbound agent chain state', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const messageId = 'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd';
  const queueId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  await repository.putMany([
    { type: 'received', id: 'msg-' + messageId, value: { messageId, queueId, ciphertext: new Uint8Array([1]) } },
    { type: 'session', id: 'ack-' + messageId, value: { version: 1, status: 'acknowledged', messageId, queueId } }
  ]);
  const lockManager = { async run(_id, operation) { return operation(); } };
  await repository.initializeAgentChain('contact-empty-hash', 0n, new Uint8Array(0), lockManager);
  await assert.rejects(repository.commitInboundRatchetStep(
    'contact-empty-hash', lockManager,
    { messageRecordId: 'msg-' + messageId, ledgerRecordId: 'ack-' + messageId },
    async () => ({
      nextState: { receiveCounter: 1 },
      message: { body: 'must not commit' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' }
    })
  ), /Next SimpleX agent chain state is invalid/);
  assert.equal(await repository.get('ratchet', 'contact-empty-hash'), null);
  assert.equal((await repository.get('session', 'chain-contact-empty-hash')).nextMessageId, 0n);
});


test('completes pending EREADY synchronization under the contact lock without advancing the agent chain', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  const chain = {
    nextMessageId: 42n,
    previousHash: new Uint8Array(32).fill(9),
    hashAlgorithm: 'SHA-256'
  };
  const pending = {
    version: 1,
    ratchetSyncPending: true,
    lastDecryptedExternalMessageId: 77n,
    initiatedAt: 'test'
  };
  await repository.put('session', 'chain-contact-a', chain);
  await repository.put('session', 'ratchet-sync-contact-a', pending);
  let held = false;
  const lockManager = {
    async run(id, operation) {
      assert.equal(id, 'contact-a');
      held = true;
      try { return await operation(); } finally { held = false; }
    }
  };
  const validator = {
    validate(message, expected) {
      assert.equal(held, true);
      assert.deepEqual(message, { type: 'ratchet_ready', readyMessageId: 77n });
      assert.equal(expected.lastDecryptedExternalMessageId, 77n);
      return { accepted: true, lastDecryptedExternalMessageId: 77n, ratchetSyncPending: false };
    }
  };
  const result = await repository.completeAgentRatchetResync(
    'contact-a', lockManager, { type: 'ratchet_ready', readyMessageId: 77n }, validator
  );
  assert.equal(result.status, 'completed');
  assert.equal(result.lastDecryptedExternalMessageId, 77n);
  const savedSync = await repository.get('session', 'ratchet-sync-contact-a');
  assert.equal(savedSync.ratchetSyncPending, false);
  assert.equal(savedSync.confirmedLastDecryptedExternalMessageId, 77n);
  assert.deepEqual(await repository.get('session', 'chain-contact-a'), chain);
  assert.equal(held, false);
});

test('does not complete EREADY synchronization when validator rejects the message', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.put('session', 'chain-contact-b', {
    nextMessageId: 8n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256'
  });
  await repository.put('session', 'ratchet-sync-contact-b', {
    version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 10n
  });
  const lockManager = { run: async (_id, operation) => operation() };
  const validator = { validate() { throw new Error('EREADY mismatch'); } };
  await assert.rejects(
    repository.completeAgentRatchetResync('contact-b', lockManager, {}, validator),
    /EREADY mismatch/
  );
  const saved = await repository.get('session', 'ratchet-sync-contact-b');
  assert.equal(saved.ratchetSyncPending, true);
});

test('refuses EREADY completion without a valid pending sync and existing chain state', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const lockManager = { run: async (_id, operation) => operation() };
  const validator = { validate() { throw new Error('must not be called'); } };
  await assert.rejects(
    repository.completeAgentRatchetResync('missing', lockManager, {}, validator),
    /pending ratchet synchronization/
  );
  await repository.put('session', 'ratchet-sync-no-chain', {
    version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 1n
  });
  await assert.rejects(
    repository.completeAgentRatchetResync('no-chain', lockManager, {}, validator),
    /ordinary agent message chain/
  );
});


test('begins authenticated EREADY synchronization with existing ratchet and chain state in one locked batch', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  const currentRatchet = { sendCounter: 5, receiveCounter: 9 };
  const chainState = { nextMessageId: 42n, previousHash: new Uint8Array(32).fill(2), hashAlgorithm: 'SHA-256' };
  await repository.put('ratchet', 'contact-sync', currentRatchet);
  await repository.put('session', 'chain-contact-sync', chainState);
  let lockHeld = false;
  let batches = 0;
  const putMany = store.putMany;
  store.putMany = async (records) => {
    assert.equal(lockHeld, true);
    batches += 1;
    return putMany(records);
  };
  const lockManager = {
    async run(id, operation) {
      assert.equal(id, 'contact-sync');
      lockHeld = true;
      try { return await operation(); } finally { lockHeld = false; }
    }
  };
  const result = await repository.beginAgentRatchetResync('contact-sync', lockManager, async (ratchet, chain) => {
    assert.deepEqual(ratchet, currentRatchet);
    assert.deepEqual(chain, chainState);
    return {
      nextState: { ...ratchet, syncCounter: 1 },
      syncState: {
        version: 1, ratchetSyncPending: true,
        lastDecryptedExternalMessageId: 77n,
        evidence: 'authenticated-ratchet-engine'
      }
    };
  });
  assert.equal(result.status, 'pending');
  assert.equal(result.lastDecryptedExternalMessageId, 77n);
  assert.equal(batches, 1);
  assert.equal(lockHeld, false);
  assert.equal((await repository.get('ratchet', 'contact-sync')).syncCounter, 1);
  const sync = await repository.get('session', 'ratchet-sync-contact-sync');
  assert.equal(sync.ratchetSyncPending, true);
  assert.equal(sync.lastDecryptedExternalMessageId, 77n);
  assert.equal(sync.evidence, 'authenticated-ratchet-engine');
  assert.equal((await repository.get('session', 'chain-contact-sync')).nextMessageId, 42n);
});

test('rejects replacing an already pending ratchet synchronization record', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.put('ratchet', 'pending-contact', { counter: 1 });
  await repository.put('session', 'chain-pending-contact', {
    nextMessageId: 1n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256'
  });
  await repository.put('session', 'ratchet-sync-pending-contact', {
    version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 5n,
    evidence: 'authenticated-ratchet-engine'
  });
  const lockManager = { run: async (_id, operation) => operation() };
  await assert.rejects(repository.beginAgentRatchetResync('pending-contact', lockManager, async () => {
    throw new Error('factory must not run');
  }), /already pending/);
});

test('rejects synchronization state without authenticated engine evidence', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  await repository.put('ratchet', 'weak-contact', { counter: 1 });
  await repository.put('session', 'chain-weak-contact', {
    nextMessageId: 1n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256'
  });
  const lockManager = { run: async (_id, operation) => operation() };
  await assert.rejects(repository.beginAgentRatchetResync('weak-contact', lockManager, async () => ({
    nextState: { counter: 2 },
    syncState: { version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 5n, evidence: 'caller-asserted' }
  })), /authenticated pending synchronization record/);
  assert.equal(await repository.get('session', 'ratchet-sync-weak-contact'), null);
});


test('commits inbound EREADY, ratchet, ordinary chain and delivery ledger atomically', async () => {
  const store = makeStore();
  const repository = new ProtocolRepository({ store });
  const routerId = 'abababababababababababababababababababababababab';
  const queueId = 'cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd';
  const contactId = 'contact-eready-atomic';
  const originalChain = {
    nextMessageId: 4n,
    previousHash: new Uint8Array(32).fill(6),
    hashAlgorithm: 'SHA-256'
  };
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 3 } },
    { type: 'session', id: 'chain-' + contactId, value: originalChain },
    { type: 'session', id: 'ratchet-sync-' + contactId, value: {
      version: 1, ratchetSyncPending: true,
      lastDecryptedExternalMessageId: 19n,
      evidence: 'authenticated-ratchet-engine'
    } },
    { type: 'received', id: 'msg-' + routerId, value: {
      version: 1, messageId: routerId, queueId,
      ciphertext: new Uint8Array([7, 8]), receivedAt: 'test'
    } },
    { type: 'session', id: 'ack-' + routerId, value: {
      version: 1, status: 'acknowledged', messageId: routerId, queueId
    } }
  ]);
  const lockManager = { run: async (_id, operation) => operation() };
  const nextHash = new Uint8Array(32).fill(11);
  const result = await repository.commitInboundRatchetStep(
    contactId, lockManager,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async (_ratchet, _stored, chainState, syncState) => {
      assert.equal(chainState.nextMessageId, 4n);
      assert.equal(syncState.ratchetSyncPending, true);
      return {
        nextState: { receiveCounter: 4 },
        message: { type: 'control', body: 'ratchet_ready' },
        agentMessage: { type: 'ratchet_ready' },
        ereadyCompletion: {
          accepted: true, ratchetSyncPending: false,
          lastDecryptedExternalMessageId: 19n
        },
        chainState: { nextMessageId: 5n, previousHash: nextHash, hashAlgorithm: 'SHA-256' }
      };
    }
  );
  assert.equal(result.status, 'processed');
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 4);
  assert.equal((await repository.get('session', 'chain-' + contactId)).nextMessageId, 5n);
  const sync = await repository.get('session', 'ratchet-sync-' + contactId);
  assert.equal(sync.ratchetSyncPending, false);
  assert.equal(sync.confirmedLastDecryptedExternalMessageId, 19n);
  assert.equal((await repository.get('received', 'msg-' + routerId)).status, 'processed');
  assert.equal((await repository.get('session', 'ack-' + routerId)).status, 'processed');
});

test('rejects inbound EREADY commit if pending expected ID does not match completion', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const routerId = 'ef'.repeat(24);
  const queueId = '12'.repeat(16);
  const contactId = 'contact-eready-mismatch';
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 1 } },
    { type: 'session', id: 'chain-' + contactId, value: {
      nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256'
    } },
    { type: 'session', id: 'ratchet-sync-' + contactId, value: {
      version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 19n
    } },
    { type: 'received', id: 'msg-' + routerId, value: {
      messageId: routerId, queueId, ciphertext: new Uint8Array([1])
    } },
    { type: 'session', id: 'ack-' + routerId, value: {
      version: 1, status: 'acknowledged', messageId: routerId, queueId
    } }
  ]);
  const lockManager = { run: async (_id, operation) => operation() };
  await assert.rejects(repository.commitInboundRatchetStep(
    contactId, lockManager,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 2 },
      message: { type: 'control' },
      agentMessage: { type: 'ratchet_ready' },
      ereadyCompletion: {
        accepted: true, ratchetSyncPending: false,
        lastDecryptedExternalMessageId: 20n
      },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' }
    })
  ), /matching authenticated pending ratchet synchronization/);
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 1);
  assert.equal((await repository.get('session', 'ratchet-sync-' + contactId)).ratchetSyncPending, true);
  assert.equal((await repository.get('received', 'msg-' + routerId)).status, undefined);
});


test('persists agent receipt identity with the contact-scoped encrypted outbox record', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const lockManager = { async run(_id, operation) { return operation(); } };
  const hash = new Uint8Array(32).fill(0x6a);
  await repository.commitRatchetStep('contact-receipt', lockManager, async () => ({
    nextState: { sendCounter: 1 },
    pending: { id: 'out-receipt-1', packet: new Uint8Array([9, 8]), agentMessageId: 77n, agentMessageHash: hash }
  }));
  const stored = await repository.get('pending', 'out-receipt-1');
  assert.equal(stored.contactId, 'contact-receipt');
  assert.equal(stored.agentMessageId, 77n);
  assert.deepEqual(stored.agentMessageHash, hash);
  assert.notEqual(stored.agentMessageHash, hash);
});

test('rejects incomplete or malformed agent receipt identity before ratchet commit', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const lockManager = { async run(_id, operation) { return operation(); } };
  await assert.rejects(repository.commitRatchetStep('contact-receipt', lockManager, async () => ({
    nextState: {}, pending: { id: 'out-receipt-2', packet: new Uint8Array([1]), agentMessageId: 77n }
  })), /receipt identity/);
  assert.equal(await repository.get('ratchet', 'contact-receipt'), null);
});


test('commits authenticated thread ciphertext in the same atomic batch as inbound ratchet and ledger', async () => {
  const store = makeStore();
  let batchCalls = 0;
  const originalPutMany = store.putMany;
  store.putMany = async (batch) => { batchCalls += 1; return originalPutMany(batch); };
  const repository = new ProtocolRepository({ store });
  const routerId = 'ab'.repeat(24);
  const queueId = 'cd'.repeat(16);
  const contactId = 'simplex-contact-creator-7';
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 0 } },
    { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
    { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([4, 5]) } },
    { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } }
  ]);
  batchCalls = 0;
  const lock = { run: async (_id, operation) => operation() };
  const ciphertext = new Uint8Array([9, 8, 7, 6]);
  await repository.commitInboundRatchetStep(
    contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 1 },
      message: { type: 'text', body: 'decrypted test fixture' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32).fill(2), hashAlgorithm: 'SHA-256' },
      threadRecord: { contactId: 42, ciphertext, createdAt: 123456 }
    })
  );
  assert.equal(batchCalls, 1);
  const stored = await repository.get('thread', '42/' + routerId);
  assert.equal(stored.schema, 1);
  assert.equal(stored.contactId, 42);
  assert.equal(stored.direction, 'inbound');
  assert.equal(stored.ciphertext, 'CQgHBg==');
  assert.equal(stored.deliveryState, 'received');
  assert.equal(stored.createdAt, 123456);
});

test('rejects malformed authenticated thread ciphertext without advancing ratchet', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const routerId = 'ef'.repeat(24);
  const queueId = '12'.repeat(16);
  const contactId = 'simplex-contact-invalid-thread';
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 1 } },
    { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
    { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([1]) } },
    { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } }
  ]);
  const lock = { run: async (_id, operation) => operation() };
  await assert.rejects(repository.commitInboundRatchetStep(
    contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 2 },
      message: { type: 'text' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' },
      threadRecord: { contactId: 0, ciphertext: new Uint8Array([1]), createdAt: 123 }
    })
  ), /thread ciphertext record is invalid/);
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 1);
  assert.equal(await repository.get('thread', '42/' + routerId), null);
});

test('commits verified delivery receipt updates in the same atomic batch as inbound ratchet and ledger', async () => {
  const store = makeStore();
  let batchCalls = 0;
  const originalPutMany = store.putMany;
  store.putMany = async (batch) => { batchCalls += 1; return originalPutMany(batch); };
  const repository = new ProtocolRepository({ store });
  const routerId = 'a1'.repeat(24), queueId = 'b2'.repeat(16), contactId = 'contact-atomic-receipt';
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 0 } },
    { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
    { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([1]) } },
    { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } },
    { type: 'pending', id: 'out-77', value: { contactId, status: 'awaiting_ack', agentMessageId: 77n, agentMessageHash: new Uint8Array(32).fill(3) } }
  ]);
  batchCalls = 0;
  const lock = { run: async (_id, operation) => operation() };
  await repository.commitInboundRatchetStep(contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 1 }, message: { type: 'control' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' },
      additionalRecords: [{ type: 'pending', id: 'out-77', value: {
        contactId, status: 'acknowledged', agentMessageId: 77n,
        agentMessageHash: new Uint8Array(32).fill(3), receiptInfo: new Uint8Array([1, 2]), receiptVerified: true
      } }]
    })
  );
  assert.equal(batchCalls, 1);
  assert.equal((await repository.get('pending', 'out-77')).status, 'acknowledged');
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 1);
});

test('rejects unverified additional inbound records before any ratchet commit', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const routerId = 'c3'.repeat(24), queueId = 'd4'.repeat(16), contactId = 'contact-unverified-additional';
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 4 } },
    { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
    { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([1]) } },
    { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } }
  ]);
  const lock = { run: async (_id, operation) => operation() };
  await assert.rejects(repository.commitInboundRatchetStep(contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 5 }, message: { type: 'control' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' },
      additionalRecords: [{ type: 'pending', id: 'out-x', value: { status: 'acknowledged', receiptVerified: false } }]
    })
  ), /Only fully correlated, verified outbox receipt updates/);
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 4);
});

test('rejects receipt updates that invent an outbox record or change its immutable identity', async () => {
  const routerId = 'e5'.repeat(24), queueId = 'f6'.repeat(16), contactId = 'contact-receipt-binding';
  const setupRepository = async () => {
    const repository = new ProtocolRepository({ store: makeStore() });
    await repository.putMany([
      { type: 'ratchet', id: contactId, value: { receiveCounter: 0 } },
      { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
      { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([1]) } },
      { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } },
      { type: 'pending', id: 'out-bound', value: { contactId, status: 'awaiting_ack', agentMessageId: 8n, agentMessageHash: new Uint8Array(32).fill(8) } }
    ]);
    return repository;
  };
  const lock = { run: async (_id, operation) => operation() };
  const makeStep = (id, agentMessageId, hash) => async () => ({
    nextState: { receiveCounter: 1 }, message: { type: 'control' },
    chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' },
    additionalRecords: [{ type: 'pending', id, value: {
      contactId, status: 'acknowledged', receiptVerified: true,
      agentMessageId, agentMessageHash: hash, receiptInfo: new Uint8Array([1])
    } }]
  });
  let repository = await setupRepository();
  await assert.rejects(repository.commitInboundRatchetStep(contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    makeStep('out-invented', 8n, new Uint8Array(32).fill(8))
  ), /does not match an existing eligible outbox record/);
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 0);

  repository = await setupRepository();
  await assert.rejects(repository.commitInboundRatchetStep(contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    makeStep('out-bound', 8n, new Uint8Array(32).fill(9))
  ), /does not match an existing eligible outbox record/);
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 0);
});

test('allows a verified receipt to resolve an ambiguous unknown outbox delivery', async () => {
  const repository = new ProtocolRepository({ store: makeStore() });
  const routerId = 'a7'.repeat(24), queueId = 'b8'.repeat(16), contactId = 'contact-unknown-receipt';
  const hash = new Uint8Array(32).fill(0x42);
  await repository.putMany([
    { type: 'ratchet', id: contactId, value: { receiveCounter: 2 } },
    { type: 'session', id: 'chain-' + contactId, value: { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' } },
    { type: 'received', id: 'msg-' + routerId, value: { messageId: routerId, queueId, ciphertext: new Uint8Array([1]) } },
    { type: 'session', id: 'ack-' + routerId, value: { version: 1, status: 'acknowledged', messageId: routerId, queueId } },
    { type: 'pending', id: 'out-unknown', value: {
      contactId, status: 'unknown', agentMessageId: 91n, agentMessageHash: hash
    } }
  ]);
  const lock = { run: async (_id, operation) => operation() };
  await repository.commitInboundRatchetStep(contactId, lock,
    { messageRecordId: 'msg-' + routerId, ledgerRecordId: 'ack-' + routerId },
    async () => ({
      nextState: { receiveCounter: 3 }, message: { type: 'delivery_receipts' },
      chainState: { nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' },
      additionalRecords: [{ type: 'pending', id: 'out-unknown', value: {
        contactId, status: 'acknowledged', receiptVerified: true,
        agentMessageId: 91n, agentMessageHash: hash, receiptInfo: new Uint8Array([4])
      } }]
    })
  );
  assert.equal((await repository.get('pending', 'out-unknown')).status, 'acknowledged');
  assert.equal((await repository.get('ratchet', contactId)).receiveCounter, 3);
});
