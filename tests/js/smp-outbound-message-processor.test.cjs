'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Processor = require('../../assets/js/protocol/smp-outbound-message-processor.js');
const Outbox = require('../../assets/js/protocol/smp-outbox-state.js');
const RatchetSync = require('../../assets/js/protocol/smp-ratchet-sync-state.js');

function setup(sendRequest, syncRecord) {
  const records = new Map();
  if (syncRecord) records.set('simplex/session/ratchet-sync-contact_1', syncRecord);
  let encryptCalls = 0;
  const repository = {
    async commitRatchetStep(contactId, lock, createStep) {
      const step = await lock.run(contactId, () => createStep({ counter: 0 }));
      records.set('simplex/pending/' + step.pending.id, { packet: step.pending.packet, status: 'pending', createdAt: new Date().toISOString() });
      return { pendingId: step.pending.id };
    },
    async get(type, id) { return records.get('simplex/' + type + '/' + id) || null; },
    async put(type, id, value) { records.set('simplex/' + type + '/' + id, value); }
  };
  return {
    records,
    getEncryptCalls: () => encryptCalls,
    processor: Processor.create({
      repository, lockManager: { run: async (_id, fn) => fn() },
      runtime: { state: 'authenticated', sendRequest },
      outboxState: Outbox,
      ratchetSyncState: RatchetSync,
      commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
      responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
      authorizeContact: async () => true,
      encodeAndEncrypt: async ({ ratchetState, text }) => {
        encryptCalls += 1;
        return { nextState: { counter: ratchetState.counter + 1 }, packet: new Uint8Array([text.length, 2, 3]) };
      }
    })
  };
}

test('persists encrypted packet before transmission and records router acceptance, not recipient delivery', async () => {
  let requestCalled = false;
  const env = setup(() => { requestCalled = true; return { promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }; });
  const result = await env.processor.sendText('contact_1', 'hello');
  assert.equal(requestCalled, true);
  assert.equal(result.status, 'accepted_by_smp');
  assert.equal(env.getEncryptCalls(), 1);
  const pendingEntry = Array.from(env.records.entries()).find(([key]) => key.startsWith('simplex/pending/'));
  assert.ok(pendingEntry, 'durable outbox record must exist');
  const pending = pendingEntry[1];
  assert.equal(pending.status, 'awaiting_ack');
  assert.equal(Outbox.mayTransmit({ id: 'pending', status: pending.status }), false);
  assert.equal(Object.prototype.hasOwnProperty.call(pending, 'acknowledgedAt'), false);
});

test('blocks application sends while a ratchet resynchronization is pending', async () => {
  let requestCalled = false;
  const env = setup(() => { requestCalled = true; return { promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }; }, {
    version: 1, ratchetSyncPending: true, state: RatchetSync.STATES.STARTED
  });
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /resynchronization completes/);
  assert.equal(env.getEncryptCalls(), 0);
  assert.equal(requestCalled, false);
  assert.equal(Array.from(env.records.keys()).some(key => key.startsWith('simplex/pending/')), false);
});

test('blocks application sends in every state that requires or is negotiating resynchronization', async () => {
  for (const state of [RatchetSync.STATES.REQUIRED, RatchetSync.STATES.STARTED, RatchetSync.STATES.AGREED]) {
    const env = setup(() => { throw new Error('must not transmit'); }, { version: 1, ratchetSyncPending: false, state });
    await assert.rejects(env.processor.sendText('contact_1', 'hello'), /resynchronization completes/);
    assert.equal(env.getEncryptCalls(), 0);
  }
});

test('allows sends when no synchronization is pending or required', async () => {
  const env = setup(() => ({ promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }), {
    version: 1, ratchetSyncPending: false, state: RatchetSync.STATES.OK
  });
  const result = await env.processor.sendText('contact_1', 'hello');
  assert.equal(result.status, 'accepted_by_smp');
  const pendingEntry = Array.from(env.records.entries()).find(([key]) => key.startsWith('simplex/pending/'));
  assert.ok(pendingEntry, 'durable outbox record must exist');
  assert.equal(pendingEntry[1].status, 'awaiting_ack');
});

test('marks lost response unknown and refuses automatic retransmission', async () => {
  const env = setup(() => ({ promise: Promise.reject(new Error('socket closed after write')) }));
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /socket closed/);
  const record = Array.from(env.records.values())[0];
  assert.equal(record.status, 'unknown');
  assert.equal(Outbox.mayTransmit({ id: 'pending', status: record.status }), false);
});

test('refuses to create or send a message while session is not authenticated', async () => {
  const env = setup(() => { throw new Error('must not transmit'); });
  const processor = Processor.create({
    repository: {
      commitRatchetStep: async () => { throw new Error('must not commit'); },
      get: async () => null, put: async () => {}
    },
    lockManager: { run: async (_id, fn) => fn() },
    runtime: { state: 'degraded', sendRequest: () => ({ promise: Promise.resolve() }) },
    outboxState: Outbox,
    ratchetSyncState: RatchetSync,
    commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
    responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
    authorizeContact: async () => true,
    encodeAndEncrypt: async () => ({ nextState: {}, packet: new Uint8Array([1]) })
  });
  await assert.rejects(processor.sendText('contact_1', 'hello'), /not authenticated/);
});


test('blocks before ratchet mutation when server membership authorization is denied', async () => {
  let requestCalled = false;
  const env = setup(() => { requestCalled = true; throw new Error('must not transmit'); });
  const denied = Processor.create({
    repository: {
      commitRatchetStep: async () => { throw new Error('ratchet must not mutate'); },
      get: async () => null, put: async () => {}
    },
    lockManager: { run: async (_id, fn) => fn() },
    runtime: { state: 'authenticated', sendRequest: () => { requestCalled = true; } },
    outboxState: Outbox,
    ratchetSyncState: RatchetSync,
    commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
    responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
    authorizeContact: async () => ({ allowed: false }),
    encodeAndEncrypt: async () => { throw new Error('encrypt must not run'); }
  });
  await assert.rejects(denied.sendText('contact_1', 'hello'), /membership is not authorized/);
  assert.equal(requestCalled, false);
  assert.equal(env.getEncryptCalls(), 0);
});

test('rechecks membership immediately before transmission and blocks if it was revoked mid-send', async () => {
  let checks = 0;
  let requestCalled = false;
  const env = setup(() => { requestCalled = true; return { promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }; });
  const guarded = Processor.create({
    repository: {
      commitRatchetStep: async (contactId, lock, createStep) => {
        const step = await lock.run(contactId, () => createStep({ counter: 0 }));
        env.records.set('simplex/pending/' + step.pending.id, { packet: step.pending.packet, status: 'pending', createdAt: new Date().toISOString() });
        return { pendingId: step.pending.id };
      },
      get: async (type, id) => env.records.get('simplex/' + type + '/' + id) || null,
      put: async (type, id, value) => env.records.set('simplex/' + type + '/' + id, value)
    },
    lockManager: { run: async (_id, fn) => fn() },
    runtime: { state: 'authenticated', sendRequest: (...args) => { requestCalled = true; return { promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }; } },
    outboxState: Outbox,
    ratchetSyncState: RatchetSync,
    commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
    responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
    authorizeContact: async () => (++checks === 1 ? { allowed: true } : { allowed: false }),
    encodeAndEncrypt: async ({ ratchetState }) => ({ nextState: { counter: ratchetState.counter + 1 }, packet: new Uint8Array([1, 2]) })
  });
  await assert.rejects(guarded.sendText('contact_1', 'hello'), /membership is not authorized/);
  assert.equal(checks, 2);
  assert.equal(requestCalled, false);
});

test('requires the ratchet synchronization state model', () => {
  assert.throws(() => Processor.create({}), /encrypted protocol repository/);
  const env = setup(() => ({ promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }));
  assert.ok(env.processor);
});


test('does not overwrite an authenticated delivery receipt that arrives before the SMP OK response', async () => {
  let records;
  const repository = {
    async commitRatchetStep(contactId, lock, createStep) {
      const step = await lock.run(contactId, () => createStep({ counter: 0 }));
      records.set('simplex/pending/' + step.pending.id, {
        packet: step.pending.packet,
        contactId,
        ...(step.pending.agentMessageId !== undefined ? {
          agentMessageId: step.pending.agentMessageId,
          agentMessageHash: step.pending.agentMessageHash
        } : {}),
        status: 'pending'
      });
      return { pendingId: step.pending.id };
    },
    async get(type, id) { return records.get('simplex/' + type + '/' + id) || null; },
    async put(type, id, value) { records.set('simplex/' + type + '/' + id, value); }
  };
  records = new Map();
  const lockManager = { run: async (_id, callback) => callback() };
  const processor = Processor.create({
    repository,
    lockManager,
    runtime: {
      state: 'authenticated',
      sendRequest: () => ({
        promise: (async () => {
          const entry = Array.from(records.entries()).find(([key]) => key.startsWith('simplex/pending/'));
          records.set(entry[0], { ...entry[1], status: 'acknowledged', receiptVerified: true });
          return { command: new TextEncoder().encode('OK') };
        })()
      })
    },
    outboxState: Outbox,
    ratchetSyncState: RatchetSync,
    commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
    responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
    authorizeContact: async () => true,
    encodeAndEncrypt: async ({ ratchetState }) => ({
      nextState: { counter: ratchetState.counter + 1 },
      packet: new Uint8Array([1, 2]),
      agentMessageId: 44n,
      agentMessageHash: new Uint8Array(32).fill(9)
    })
  });
  const result = await processor.sendText('contact_1', 'hello');
  assert.equal(result.status, 'acknowledged');
  const entry = Array.from(records.entries()).find(([key]) => key.startsWith('simplex/pending/'));
  assert.equal(entry[1].status, 'acknowledged');
  assert.equal(entry[1].receiptVerified, true);
});


test('allows outbound messages in recoverable RSAllowed state, matching SimpleXMQ policy', async () => {
  const env = setup(() => ({ promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }), {
    version: 1, ratchetSyncPending: false, state: RatchetSync.STATES.ALLOWED
  });
  const result = await env.processor.sendText('contact_1', 'hello');
  assert.equal(result.status, 'accepted_by_smp');
  assert.equal(env.getEncryptCalls(), 1);
});

test('fails closed on an unknown persisted ratchet synchronization state', async () => {
  let requestCalled = false;
  const env = setup(() => {
    requestCalled = true;
    throw new Error('must not transmit');
  }, { version: 1, ratchetSyncPending: false, state: 'RSFutureUnknown' });
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /Unknown SimpleX ratchet synchronization state/);
  assert.equal(env.getEncryptCalls(), 0);
  assert.equal(requestCalled, false);
  assert.equal(Array.from(env.records.keys()).some(key => key.startsWith('simplex/pending/')), false);
});


test('rejects accessor-backed persisted synchronization fields without invoking getters', async () => {
  let invoked = false;
  const syncRecord = {};
  Object.defineProperty(syncRecord, 'state', {
    enumerable: true,
    get() { invoked = true; return RatchetSync.STATES.OK; }
  });
  const env = setup(() => { throw new Error('must not transmit'); }, syncRecord);
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /must be a data property/);
  assert.equal(invoked, false);
  assert.equal(env.getEncryptCalls(), 0);
});

test('rejects inherited persisted synchronization fields', async () => {
  const syncRecord = Object.create({ state: RatchetSync.STATES.OK });
  const env = setup(() => { throw new Error('must not transmit'); }, syncRecord);
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /must be a plain object/);
  assert.equal(env.getEncryptCalls(), 0);
});

test('rejects malformed persisted pending flags before encryption or transmission', async () => {
  let requestCalled = false;
  const env = setup(() => {
    requestCalled = true;
    throw new Error('must not transmit');
  }, { version: 1, state: RatchetSync.STATES.OK, ratchetSyncPending: 'false' });
  await assert.rejects(env.processor.sendText('contact_1', 'hello'), /pending flag is invalid/);
  assert.equal(env.getEncryptCalls(), 0);
  assert.equal(requestCalled, false);
});
