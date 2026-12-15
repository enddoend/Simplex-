const test = require('node:test');
const assert = require('node:assert/strict');
const Processor = require('../../assets/js/protocol/smp-outbound-message-processor.js');
const Outbox = require('../../assets/js/protocol/smp-outbox-state.js');

function setup(sendRequest) {
  const records = new Map();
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
    processor: Processor.create({
      repository, lockManager: { run: async (_id, fn) => fn() },
      runtime: { state: 'authenticated', sendRequest },
      outboxState: Outbox,
      commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
      responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
      encodeAndEncrypt: async ({ ratchetState, text }) => ({
        nextState: { counter: ratchetState.counter + 1 }, packet: new Uint8Array([text.length, 2, 3])
      })
    })
  };
}

test('persists encrypted packet before transmission and records SMP OK response', async () => {
  let requestCalled = false;
  const env = setup(() => { requestCalled = true; return { promise: Promise.resolve({ command: new TextEncoder().encode('OK') }) }; });
  const result = await env.processor.sendText('contact_1', 'hello');
  assert.equal(requestCalled, true);
  assert.equal(result.status, 'acknowledged');
  assert.equal(Array.from(env.records.values())[0].status, 'acknowledged');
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
    repository: env.processor ? {
      commitRatchetStep: async () => { throw new Error('must not commit'); },
      get: async () => null, put: async () => {}
    } : null,
    lockManager: { run: async (_id, fn) => fn() },
    runtime: { state: 'degraded', sendRequest: () => ({ promise: Promise.resolve() }) },
    outboxState: Outbox,
    commandBuilder: { maxEncryptedMessageBytes: 16048, send: packet => packet },
    responseParser: { parse: bytes => ({ category: 'response', type: String.fromCharCode(...bytes) }) },
    encodeAndEncrypt: async () => ({ nextState: {}, packet: new Uint8Array([1]) })
  });
  await assert.rejects(processor.sendText('contact_1', 'hello'), /not authenticated/);
});
