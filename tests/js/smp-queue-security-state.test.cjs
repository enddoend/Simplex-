const test = require('node:test');
const assert = require('node:assert/strict');
const queueStateApi = require('../../assets/js/protocol/smp-queue-security-state.js');

const id = (fill = 7) => new Uint8Array(16).fill(fill);
const proof = () => new Uint8Array([1, 2, 3, 4]);

function event(type, queueId, sequence) {
  return { type, queueId, sequence, proof: proof() };
}

test('requires an explicit trusted event verifier', () => {
  assert.throws(() => queueStateApi.create({}), /trusted asynchronous queue-event verifier/);
  assert.throws(() => queueStateApi.create({ verifyEvent: true }), /trusted asynchronous queue-event verifier/);
});

test('creates unsecured state only after the event verifier accepts queue creation', async () => {
  const calls = [];
  const state = queueStateApi.create({
    async verifyEvent(input) {
      calls.push(input);
      return true;
    }
  });
  assert.equal(state.getState(id()), null);
  assert.deepEqual(await state.applyEvent(event('sender_queue_created', id(), 1)), {
    state: 'unsecured', sequence: 1
  });
  assert.equal(state.getState(id()), 'unsecured');
  assert.equal(calls.length, 1);
  assert.equal(Object.isFrozen(calls[0]), true);
  assert.notEqual(calls[0].queueId, id());
});

test('rejects unverified events without changing queue state', async () => {
  const state = queueStateApi.create({ verifyEvent: async () => false });
  await assert.rejects(state.applyEvent(event('sender_queue_created', id(), 1)), /not cryptographically verified/);
  assert.equal(state.getState(id()), null);
});

test('allows only the monotonic unsecured to secured transition', async () => {
  const state = queueStateApi.create({ verifyEvent: async () => true });
  await state.applyEvent(event('sender_queue_created', id(), 1));
  await assert.rejects(state.applyEvent(event('sender_queue_created', id(), 2)), /cannot replace/);
  await state.applyEvent(event('sender_queue_secured', id(), 2));
  assert.equal(state.getState(id()), 'secured');
  await assert.rejects(state.applyEvent(event('sender_queue_secured', id(), 3)), /Only an existing unsecured/);
  await assert.rejects(state.applyEvent(event('sender_queue_created', id(), 3)), /cannot replace/);
});

test('rejects replayed or non-monotonic queue event sequence numbers', async () => {
  const state = queueStateApi.create({ verifyEvent: async () => true });
  await state.applyEvent(event('sender_queue_created', id(), 5));
  await assert.rejects(state.applyEvent(event('sender_queue_secured', id(), 5)), /sequence must strictly increase/);
  assert.equal(state.getState(id()), 'unsecured');
});

test('uses a tombstone after deletion and never resurrects a deleted queue', async () => {
  const state = queueStateApi.create({ verifyEvent: async () => true });
  await state.applyEvent(event('sender_queue_created', id(), 1));
  await state.applyEvent(event('sender_queue_deleted', id(), 2));
  assert.equal(state.getState(id()), null);
  await assert.rejects(state.applyEvent(event('sender_queue_created', id(), 3)), /cannot replace/);
  await assert.rejects(state.applyEvent(event('sender_queue_secured', id(), 3)), /Only an existing unsecured/);
});

test('validates queue IDs, event proofs, sequences and event names', async () => {
  const state = queueStateApi.create({ verifyEvent: async () => true });
  await assert.rejects(state.applyEvent(event('sender_queue_created', new Uint8Array(8), 1)), /16–24 bytes/);
  await assert.rejects(state.applyEvent(event('sender_queue_created', id(), 0)), /positive safe integer/);
  await assert.rejects(state.applyEvent({ type: 'sender_queue_created', queueId: id(), sequence: 1, proof: new Uint8Array(0) }), /proof must contain/);
  await assert.rejects(state.applyEvent(event('unknown', id(), 1)), /Unsupported authenticated/);
});

test('copies the queue ID before verification and state lookup', async () => {
  let verifierId;
  const original = id(9);
  const state = queueStateApi.create({
    async verifyEvent(input) {
      verifierId = input.queueId;
      input.queueId.fill(0);
      return true;
    }
  });
  await state.applyEvent(event('sender_queue_created', original, 1));
  assert.notEqual(verifierId, original);
  assert.equal(state.getState(original), 'unsecured');
});

test('concurrent lifecycle events cannot overwrite each other after async verification', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let verificationCount = 0;
  const state = queueStateApi.create({
    async verifyEvent() {
      verificationCount += 1;
      if (verificationCount === 1) await gate;
      return true;
    }
  });
  const first = state.applyEvent(event('sender_queue_created', id(), 1));
  const second = state.applyEvent(event('sender_queue_created', id(), 2));
  release();
  const results = await Promise.allSettled([first, second]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter(result => result.status === 'rejected').length, 1);
  assert.equal(state.getState(id()), 'unsecured');
});
