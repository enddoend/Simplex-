const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../../assets/js/protocol/smp-router-response-parser.js');
const { create } = require('../../assets/js/protocol/smp-inbound-notification-handler.js');
const enc = (value) => new TextEncoder().encode(value);
const msgFrame = () => {
  const id = new Uint8Array(24).fill(7);
  const body = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
  const frame = new Uint8Array(4 + 1 + id.length + body.length);
  frame.set(enc('MSG '), 0);
  frame[4] = id.length;
  frame.set(id, 5);
  frame.set(body, 29);
  return frame;
};

function setup(overrides = {}) {
  const calls = [];
  const ledger = {
    async process(message) {
      calls.push(['persist-and-ack', message]);
      return { status: 'acknowledged' };
    }
  };
  const handler = create({
    responseParser: parser,
    deliveryLedger: ledger,
    onOtherNotification: async (response) => calls.push(['delegate', response.type]),
    ...overrides
  });
  return { handler, calls };
}

test('routes binary SMP MSG notification to durable delivery ledger', async () => {
  const f = setup();
  const result = await f.handler.handle(msgFrame());
  assert.equal(result.status, 'message');
  assert.equal(result.delivery.status, 'acknowledged');
  assert.deepEqual(f.calls.map((call) => call[0]), ['persist-and-ack']);
  assert.deepEqual(Array.from(f.calls[0][1].messageId), new Array(24).fill(7));
  assert.deepEqual(Array.from(f.calls[0][1].ciphertext), [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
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

test('fails closed when the parser does not provide binary router ID and body', async () => {
  const f = setup({
    responseParser: {
      parse: () => ({
        type: 'MSG',
        category: 'notification',
        messageId: 'text',
        encryptedBody: new Uint8Array([1])
      })
    }
  });
  await assert.rejects(f.handler.handle(msgFrame()), /binary router ID and encrypted body/);
  assert.equal(f.calls.length, 0);
});

test('propagates parser and durable ledger errors without reporting delivery', async () => {
  const parseFailure = setup({
    responseParser: { parse: () => { throw new Error('unsupported protocol encoding'); } }
  });
  await assert.rejects(parseFailure.handler.handle(msgFrame()), /unsupported protocol encoding/);
  const ledgerFailure = setup({
    deliveryLedger: { process: async () => { throw new Error('vault locked'); } }
  });
  await assert.rejects(ledgerFailure.handler.handle(msgFrame()), /vault locked/);
});
