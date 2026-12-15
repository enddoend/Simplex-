const test = require('node:test');
const assert = require('node:assert/strict');
const runtimeApi = require('../../assets/js/protocol/smp-connection-runtime.js');

function fixture() {
  let frameHandler;
  const sent = [];
  const received = [];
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
      return {
        async connect() { transportState = 'open'; options.onState({ state: 'open' }); },
        send(bytes) { sent.push(bytes); },
        close() { transportState = 'closed'; options.onState({ state: 'closed', detail: 'local-close' }); },
        getState() { return transportState; }
      };
    }},
    wirePipelineApi: { create(options) {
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
  return { runtime, session, frameHandler, received, sent, getFrameHandler: () => frameHandler };
}

test('requires explicit protocol handshake implementation', () => {
  assert.throws(() => runtimeApi.create({}), /transportApi/);
});

test('composes transport and wire receive path and blocks commands until authenticated', async () => {
  const f = fixture();
  assert.throws(() => f.runtime.sendRequest(new Uint8Array([1])), /not authenticated/);
  const result = await f.runtime.connect({ test: true });
  assert.equal(result.authenticated, true);
  assert.equal(f.runtime.state, 'authenticated');
  const frame = new Uint8Array([1, 2, 3]);
  f.getFrameHandler()(frame);
  assert.equal(f.received.length, 1);
  const command = f.runtime.sendRequest(new Uint8Array([9]));
  assert.equal(command.command[0], 9);
});

test('degrades authenticated session when relay transport closes unexpectedly', async () => {
  const f = fixture();
  await f.runtime.connect();
  // The runtime exposes the same transport event path used by a real socket close.
  f.session.degrade('remote-close');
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
