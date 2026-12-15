const test = require('node:test');
const assert = require('node:assert/strict');
const runtimeApi = require('../../assets/js/protocol/smp-connection-runtime.js');

function fixture(queueSendGate) {
  let frameHandler;
  let stateHandler;
  const sent = [];
  const received = [];
  let capturedQueueSendGate = null;
  let transportState = 'closed';
  const session = {
    state: 'idle',
    beginConnect() { this.state = 'connecting'; },
    transportOpened() { this.state = 'transport_open'; },
    beginHandshake() { this.state = 'handshaking'; },
    authenticate() { this.state = 'authenticated'; },
    fail() { this.state = 'failed'; },
    beginClose() { this.state = 'closing'; },
    finishClose() { this.state = 'closed'; },
    degrade() { this.state = 'degraded'; },
    assertAuthenticated() {
      if (this.state !== 'authenticated') throw new Error('not authenticated');
    }
  };
  const trustGate = { verify: async () => ({ ok: true }), isEvidence: (v) => !!(v && v.ok) };
  const runtime = runtimeApi.create({
    endpoint: 'wss://relay.example/smp',
    session,
    trustGate,
    transportApi: { create(options) {
      frameHandler = options.onFrame;
      stateHandler = options.onState;
      return {
        async connect() { transportState = 'open'; options.onState({ state: 'open' }); },
        send(bytes) { sent.push(bytes); },
        close() { transportState = 'closed'; options.onState({ state: 'closed', detail: 'local-close' }); },
        getState() { return transportState; }
      };
    }},
    queueSendGate,
    wirePipelineApi: { create(options) {
      capturedQueueSendGate = options.queueSendGate;
      return {
        receiveFrame(frame) { received.push(frame); return { accepted: true }; },
        sendRequest(command, fields) { return { command, fields }; },
        close() {}
      };
    }},
    handshakeCoordinatorApi: { create(options) {
      return {
        async connect(context) {
          session.beginConnect();
          await options.openTransport(context);
          session.transportOpened();
          session.beginHandshake();
          const evidence = await options.exchangeHandshake(context);
          const verified = await trustGate.verify(evidence);
          if (!trustGate.isEvidence(verified)) throw new Error('bad evidence');
          session.authenticate(verified);
          return { authenticated: true, evidence: verified };
        },
        async close() { session.beginClose(); await options.closeTransport(); session.finishClose(); }
      };
    }},
    blockCodec: { encode() {}, decode() {} },
    transmissionCodec: { encode() {}, decode() {} },
    correlationManager: { request() {}, close() {} },
    dispatcher: { create() { return { dispatch() {} }; }},
    exchangeHandshake: async () => ({ handshake: 'mock' })
  });
  return { runtime, session, received, sent, getQueueSendGate: () => capturedQueueSendGate, getFrameHandler: () => frameHandler, emitState: (event) => stateHandler(event) };
}

test('composes transport and wire receive path and blocks commands until authenticated', async () => {
  const f = fixture();
  assert.throws(() => f.runtime.sendRequest(new Uint8Array([1])), /not authenticated/);
  const result = await f.runtime.connect({ test: true });
  assert.equal(result.authenticated, true);
  assert.equal(f.runtime.state, 'authenticated');
  const frame = new Uint8Array([1, 2, 3]);
  f.getFrameHandler()(frame);
  assert.equal(f.received.length, 1);
  const command = f.runtime.sendRequest(new TextEncoder().encode('PING'));
  assert.equal(new TextDecoder().decode(command.command), 'PING');
});

test('degrades authenticated session when relay transport closes unexpectedly', async () => {
  const f = fixture();
  await f.runtime.connect();
  // Simulate the transport's real close event callback.
  f.emitState({ state: 'closed', detail: 'remote-close' });
  assert.equal(f.runtime.state, 'degraded');
});

test('closes the runtime and prevents reconnect or further commands', async () => {
  const f = fixture();
  await f.runtime.connect();
  assert.equal(await f.runtime.close(), true);
  assert.equal(f.runtime.state, 'closed');
  assert.equal(f.runtime.isClosed, true);
  await assert.rejects(f.runtime.connect(), /runtime is closed/);
  assert.throws(() => f.runtime.sendRequest(new Uint8Array([1])), /runtime is closed/);
  assert.equal(await f.runtime.close(), false);
});


test('passes the configured atomic queue SEND gate into the wire pipeline', () => {
  const gate = { async run() {} };
  const f = fixture(gate);
  assert.equal(f.getQueueSendGate(), gate);
});


test('blocks SEND at the connection runtime boundary when no atomic gate is configured', async () => {
  const f = fixture();
  await f.runtime.connect();
  assert.throws(() => f.runtime.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(3), authorization: new Uint8Array([1]) }
  ), /atomic cross-tab queue SEND gate/);
});

test('allows SEND to reach the wire pipeline only when a queue gate is injected', async () => {
  const gate = { async run() {} };
  const f = fixture(gate);
  await f.runtime.connect();
  const request = f.runtime.sendRequest(
    new TextEncoder().encode('SEND T ciphertext'),
    { entityId: new Uint8Array(16).fill(5), authorization: new Uint8Array([1]) }
  );
  assert.equal(new TextDecoder().decode(request.command), 'SEND T ciphertext');
});
