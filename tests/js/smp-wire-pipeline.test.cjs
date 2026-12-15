const test = require('node:test');
const assert = require('node:assert/strict');
const Pipeline = require('../../assets/js/protocol/smp-wire-pipeline.js');
const Blocks = require('../../assets/js/protocol/smp-block-codec.js');
const Transmission = require('../../assets/js/protocol/smp-transmission-codec.js');
const Correlation = require('../../assets/js/protocol/smp-correlation-manager.js');
const Dispatcher = require('../../assets/js/protocol/smp-response-dispatcher.js');

function setup(extra) {
  const sent = [];
  let closed = 0;
  const manager = Correlation.create({
    crypto: { getRandomValues(bytes) { bytes.fill(7); } },
    setTimeout: () => 1,
    clearTimeout() {}
  });
  const transport = { send(frame) { sent.push(frame.slice()); }, close() { closed += 1; } };
  const pipeline = Pipeline.create({
    transport, blockCodec: Blocks, transmissionCodec: Transmission,
    correlationManager: manager, dispatcher: Dispatcher, ...(extra || {})
  });
  return { pipeline, manager, sent, get closed() { return closed; } };
}

test('encodes a request through transmission and fixed SMP block layers', async () => {
  const ctx = setup();
  const request = ctx.pipeline.sendRequest(new TextEncoder().encode('PING'));
  assert.equal(ctx.sent.length, 1);
  assert.equal(ctx.sent[0].byteLength, 16384);
  const [transmission] = Blocks.decode(ctx.sent[0]);
  const decoded = Transmission.decode(transmission);
  assert.equal(new TextDecoder().decode(decoded.command), 'PING');
  assert.equal(decoded.correlationId.byteLength, 24);
  request.cancel('test cleanup');
  await assert.rejects(request.promise, /test cleanup/);
  ctx.pipeline.close();
});

test('routes a correlated router response back to the pending request', async () => {
  const ctx = setup();
  const request = ctx.pipeline.sendRequest(new TextEncoder().encode('PING'));
  const [outgoing] = Blocks.decode(ctx.sent[0]);
  const sentEnvelope = Transmission.decode(outgoing);
  const response = Transmission.encode({
    authorization: new Uint8Array(0),
    correlationId: sentEnvelope.correlationId,
    entityId: new Uint8Array(0),
    command: new TextEncoder().encode('PONG')
  });
  const result = ctx.pipeline.receiveFrame(Blocks.encode([response]));
  assert.equal(result.accepted, true);
  assert.equal(result.count, 1);
  const resolved = await request.promise;
  assert.equal(new TextDecoder().decode(resolved.command), 'PONG');
  ctx.pipeline.close();
});

test('delivers empty-correlation frames as notifications', () => {
  let notified = 0;
  const ctx = setup({ onNotification() { notified += 1; } });
  const response = Transmission.encode({
    authorization: new Uint8Array(0),
    correlationId: new Uint8Array(0),
    entityId: new Uint8Array(0),
    command: new TextEncoder().encode('MSG')
  });
  assert.equal(ctx.pipeline.receiveFrame(Blocks.encode([response])).accepted, true);
  assert.equal(notified, 1);
  ctx.pipeline.close();
});

test('rejects malformed frames without crashing and reports the error', () => {
  let errors = 0;
  const ctx = setup({ onFrameError() { errors += 1; } });
  assert.equal(ctx.pipeline.receiveFrame(new Uint8Array([1, 2])).accepted, false);
  assert.equal(errors, 1);
  ctx.pipeline.close();
});

test('cancels pending requests and closes transport exactly once', async () => {
  const ctx = setup();
  const request = ctx.pipeline.sendRequest(new TextEncoder().encode('PING'));
  ctx.pipeline.close();
  await assert.rejects(request.promise, /closed/);
  assert.equal(ctx.closed, 1);
  assert.equal(ctx.pipeline.close(), false);
});
