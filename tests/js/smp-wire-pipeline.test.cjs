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


test('blocks SMP SEND without a queue gate before writing to transport', () => {
  const ctx = setup();
  assert.throws(() => ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(4) }
  ), /atomic cross-tab queue SEND gate/);
  assert.equal(ctx.sent.length, 0);
  ctx.pipeline.close();
});

test('holds the atomic queue gate through the actual wire-pipeline transport write', async () => {
  const order = [];
  const queueId = new Uint8Array(16).fill(8);
  const ctx = setup({
    queueSendGate: {
      async run(id, signed, operation) {
        order.push('lock-acquired');
        assert.deepEqual(id, queueId);
        assert.equal(signed, true);
        const result = await operation('secured');
        order.push('lock-released');
        return result;
      }
    }
  });
  const request = ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: queueId, authorization: new Uint8Array([1, 2, 3]) }
  );
  assert.equal(ctx.sent.length, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['lock-acquired', 'lock-released']);
  assert.equal(ctx.sent.length, 1);
  const [wireTransmission] = Blocks.decode(ctx.sent[0]);
  const decoded = Transmission.decode(wireTransmission);
  assert.deepEqual(decoded.entityId, queueId);
  assert.deepEqual(decoded.authorization, new Uint8Array([1, 2, 3]));
  request.cancel('test cleanup');
  await assert.rejects(request.promise, /test cleanup/);
  ctx.pipeline.close();
});

test('rejects SEND when authoritative queue state disagrees and never writes the frame', async () => {
  const queueId = new Uint8Array(16).fill(9);
  const ctx = setup({
    queueSendGate: {
      async run(id, signed, operation) {
        return operation('unsecured');
      }
    }
  });
  const request = ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: queueId, authorization: new Uint8Array([0xaa]) }
  );
  await assert.rejects(request.promise, /does not match authoritative queue state/);
  assert.equal(ctx.sent.length, 0);
  ctx.pipeline.close();
});

test('rejects malformed sender queue IDs before creating a pending request', () => {
  const ctx = setup({ queueSendGate: { async run() {} } });
  assert.throws(() => ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(4) }
  ), /16–24 byte sender queue ID/);
  ctx.pipeline.close();
});


test('does not write a gated SEND when the pipeline closes while waiting for the queue lock', async () => {
  let enterGate;
  let releaseGate;
  const entered = new Promise(resolve => { enterGate = resolve; });
  const released = new Promise(resolve => { releaseGate = resolve; });
  const queueId = new Uint8Array(16).fill(0x33);
  const ctx = setup({
    queueSendGate: {
      async run(id, signed, operation) {
        enterGate();
        await released;
        return operation('secured');
      }
    }
  });
  const request = ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: queueId, authorization: new Uint8Array([7]) }
  );
  await entered;
  assert.equal(ctx.sent.length, 0);
  ctx.pipeline.close('shutdown while waiting for queue lock');
  await assert.rejects(request.promise, /shutdown while waiting/);
  releaseGate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.sent.length, 0);
});

test('does not write a gated SEND when the gate rejects before authorization', async () => {
  const ctx = setup({
    queueSendGate: {
      async run() { throw new Error('queue lock unavailable'); }
    }
  });
  const request = ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(0x44), authorization: new Uint8Array([8]) }
  );
  await assert.rejects(request.promise, /queue lock unavailable/);
  assert.equal(ctx.sent.length, 0);
  assert.equal(ctx.manager.pendingCount, 0);
  ctx.pipeline.close();
});


test('does not write SEND if the caller cancels while waiting for the queue lock', async () => {
  let enterGate;
  let releaseGate;
  const entered = new Promise(resolve => { enterGate = resolve; });
  const released = new Promise(resolve => { releaseGate = resolve; });
  const ctx = setup({
    queueSendGate: {
      async run(id, signed, operation) {
        enterGate();
        await released;
        return operation('secured');
      }
    }
  });
  const request = ctx.pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(0x55), authorization: new Uint8Array([9]) }
  );
  await entered;
  assert.equal(request.cancel('user cancelled pending send'), true);
  await assert.rejects(request.promise, /user cancelled pending send/);
  releaseGate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ctx.sent.length, 0);
  assert.equal(ctx.manager.pendingCount, 0);
  ctx.pipeline.close();
});

test('does not write SEND if the request times out while waiting for the queue lock', async () => {
  let enterGate;
  let releaseGate;
  const entered = new Promise(resolve => { enterGate = resolve; });
  const released = new Promise(resolve => { releaseGate = resolve; });
  const manager = Correlation.create({
    crypto: { getRandomValues(bytes) { bytes.fill(0x22); } },
    timeoutMs: 10
  });
  const sent = [];
  const transport = { send(frame) { sent.push(frame.slice()); }, close() {} };
  const pipeline = Pipeline.create({
    transport, blockCodec: Blocks, transmissionCodec: Transmission,
    correlationManager: manager, dispatcher: Dispatcher,
    queueSendGate: {
      async run(id, signed, operation) {
        enterGate();
        await released;
        return operation('secured');
      }
    }
  });
  const request = pipeline.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(0x66), authorization: new Uint8Array([10]) }
  );
  await entered;
  await assert.rejects(request.promise, /timed out/);
  releaseGate();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent.length, 0);
  assert.equal(manager.pendingCount, 0);
  pipeline.close();
});


test('does not settle a request when a correlated response names another queue', async () => {
  const queueId = new Uint8Array(16).fill(0x71);
  const otherQueueId = new Uint8Array(16).fill(0x72);
  const ctx = setup();
  const request = ctx.pipeline.sendRequest(new TextEncoder().encode('GET'), { entityId: queueId });
  const [outgoing] = Blocks.decode(ctx.sent[0]);
  const sentEnvelope = Transmission.decode(outgoing);
  const wrongResponse = Transmission.encode({
    authorization: new Uint8Array(0),
    correlationId: sentEnvelope.correlationId,
    entityId: otherQueueId,
    command: new TextEncoder().encode('OK')
  });
  const wrongResult = ctx.pipeline.receiveFrame(Blocks.encode([wrongResponse]));
  assert.equal(wrongResult.accepted, true);
  assert.equal(wrongResult.results[0].matched, false);
  assert.equal(request.isPending, true);
  const correctResponse = Transmission.encode({
    authorization: new Uint8Array(0),
    correlationId: sentEnvelope.correlationId,
    entityId: queueId,
    command: new TextEncoder().encode('OK')
  });
  const correctResult = ctx.pipeline.receiveFrame(Blocks.encode([correctResponse]));
  assert.equal(correctResult.results[0].matched, true);
  const resolved = await request.promise;
  assert.deepEqual(resolved.entityId, queueId);
  ctx.pipeline.close();
});
