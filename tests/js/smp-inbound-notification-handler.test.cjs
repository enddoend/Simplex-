const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../../assets/js/protocol/smp-router-response-parser.js');
const { create } = require('../../assets/js/protocol/smp-inbound-notification-handler.js');
const enc = (value) => new TextEncoder().encode(value);

function setup(overrides = {}) {
  const calls = [];
  const ledger = {
    async process(message) { calls.push(['persist-and-ack', message]); return { status: 'acknowledged' }; }
  };
  const handler = create({
    responseParser: parser,
    deliveryLedger: ledger,
    decodeMessagePayload: async (response) => {
      calls.push(['decode', response.type]);
      return { messageId: new Uint8Array(24).fill(7), ciphertext: new Uint8Array([1, 2, 3]) };
    },
    onOtherNotification: async (response) => calls.push(['delegate', response.type]),
    ...overrides
  });
  return { handler, calls };
}

test('decodes MSG notification and sends it through durable delivery ledger', async () => {
  const f = setup();
  const result = await f.handler.handle(enc('MSG opaque'));
  assert.equal(result.status, 'message');
  assert.equal(result.delivery.status, 'acknowledged');
  assert.deepEqual(f.calls.map((call) => call[0]), ['decode', 'persist-and-ack']);
});

test('delegates non-message notifications without attempting message decode', async () => {
  const f = setup();
  const result = await f.handler.handle(enc('END'));
  assert.deepEqual(result, { status: 'delegated', type: 'END' });
  assert.deepEqual(f.calls, [['delegate', 'END']]);
});

test('ignores correlated responses and rejects malformed frames', async () => {
  const f = setup();
  assert.deepEqual(await f.handler.handle(enc('PONG')), { status: 'ignored', reason: 'not-a-notification', type: 'PONG' });
  await assert.rejects(f.handler.handle(new Uint8Array([0xff])), /UTF-8/);
  assert.equal(f.calls.length, 0);
});

test('fails closed when protocol-specific decoder returns invalid fields', async () => {
  const f = setup({ decodeMessagePayload: async () => ({ messageId: 'text', ciphertext: new Uint8Array([1]) }) });
  await assert.rejects(f.handler.handle(enc('MSG opaque')), /binary messageId and ciphertext/);
  assert.equal(f.calls.some((call) => call[0] === 'persist-and-ack'), false);
});

test('propagates decoder and durable ledger errors without reporting delivery', async () => {
  const decodeFailure = setup({ decodeMessagePayload: async () => { throw new Error('unsupported protocol encoding'); } });
  await assert.rejects(decodeFailure.handler.handle(enc('MSG opaque')), /unsupported protocol encoding/);
  const ledgerFailure = setup({ deliveryLedger: { process: async () => { throw new Error('vault locked'); } } });
  await assert.rejects(ledgerFailure.handler.handle(enc('MSG opaque')), /vault locked/);
});
