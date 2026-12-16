const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../../assets/js/protocol/smp-router-response-parser.js');
const { create } = require('../../assets/js/protocol/smp-inbound-notification-handler.js');
const enc = (value) => new TextEncoder().encode(value);
const envelope = (command, overrides = {}) => ({
  correlationId: new Uint8Array(0),
  entityId: new Uint8Array(16).fill(3),
  command,
  ...overrides
});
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
    resolveContactForQueue: async () => 'contact_1',
    authorizeContact: async () => true,
    onOtherNotification: async (response, queueId) => calls.push(['delegate', response.type, queueId]),
    ...overrides
  });
  return { handler, calls };
}

test('routes binary SMP MSG notification with its queue ID to durable delivery ledger', async () => {
  const f = setup();
  const result = await f.handler.handleEnvelope(envelope(msgFrame()));
  assert.equal(result.status, 'message');
  assert.equal(result.delivery.status, 'acknowledged');
  assert.deepEqual(f.calls.map((call) => call[0]), ['persist-and-ack']);
  assert.deepEqual(Array.from(f.calls[0][1].messageId), new Array(24).fill(7));
  assert.deepEqual(Array.from(f.calls[0][1].queueId), new Array(16).fill(3));
  assert.deepEqual(Array.from(f.calls[0][1].ciphertext), [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]);
});


test('does not persist or ACK an inbound message when contact membership is revoked', async () => {
  const f = setup({ authorizeContact: async () => ({ allowed: false }) });
  await assert.rejects(f.handler.handleEnvelope(envelope(msgFrame())), /membership is not authorized/);
  assert.equal(f.calls.length, 0);
});

test('fails closed for an inbound queue without a contact binding', async () => {
  const f = setup({ resolveContactForQueue: async () => null });
  await assert.rejects(f.handler.handleEnvelope(envelope(msgFrame())), /not bound to a known contact/);
  assert.equal(f.calls.length, 0);
});

test('delegates non-message notifications with their queue context', async () => {
  const f = setup();
  const result = await f.handler.handleEnvelope(envelope(enc('END')));
  assert.deepEqual(result, { status: 'delegated', type: 'END' });
  assert.equal(f.calls[0][0], 'delegate');
  assert.equal(f.calls[0][1], 'END');
  assert.deepEqual(Array.from(f.calls[0][2]), new Array(16).fill(3));
});

test('ignores non-notification responses and rejects malformed commands', async () => {
  const f = setup();
  assert.deepEqual(await f.handler.handleEnvelope(envelope(enc('PONG'))), {
    status: 'ignored', reason: 'not-a-notification', type: 'PONG'
  });
  await assert.rejects(f.handler.handleEnvelope(envelope(new Uint8Array([0xff]))), /UTF-8/);
  assert.equal(f.calls.length, 0);
});

test('rejects correlated responses and invalid queue IDs before dispatch', async () => {
  const f = setup();
  await assert.rejects(
    f.handler.handleEnvelope(envelope(msgFrame(), { correlationId: new Uint8Array(24).fill(1) })),
    /uncorrelated/
  );
  await assert.rejects(
    f.handler.handleEnvelope(envelope(msgFrame(), { entityId: new Uint8Array(8) })),
    /16 to 24 bytes/
  );
  assert.equal(f.calls.length, 0);
});

test('fails closed when parser does not provide binary router ID and body', async () => {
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
  await assert.rejects(f.handler.handleEnvelope(envelope(msgFrame())), /binary router ID and encrypted body/);
  assert.equal(f.calls.length, 0);
});

test('propagates parser and durable ledger errors without reporting delivery', async () => {
  const parseFailure = setup({
    responseParser: { parse: () => { throw new Error('unsupported protocol encoding'); } }
  });
  await assert.rejects(parseFailure.handler.handleEnvelope(envelope(msgFrame())), /unsupported protocol encoding/);
  const ledgerFailure = setup({
    deliveryLedger: { process: async () => { throw new Error('vault locked'); } }
  });
  await assert.rejects(ledgerFailure.handler.handleEnvelope(envelope(msgFrame())), /vault locked/);
});
