const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-session-supervisor.js');
const TrustGate = require('../../assets/js/protocol/smp-router-trust-gate.js');

function trust() {
  return TrustGate.create({
    expectedFingerprint: 'ab'.repeat(32),
    verifyRouterIdentity: async ({ expectedFingerprint }) => ({ valid: true, fingerprint: expectedFingerprint }),
    verifyServiceSignature: async () => true
  });
}
async function evidence(gate) {
  return gate.verify({
    routerHello: new Uint8Array([1]),
    handshakeResponse: new Uint8Array([2]),
    transcript: new Uint8Array([3]),
    serviceSignature: new Uint8Array([4])
  });
}

test('requires verified router evidence before authenticated state', async () => {
  const events = [];
  const trustGate = trust();
  const session = create({ trustGate, onState: (event) => events.push(event.state) });
  assert.throws(() => session.assertAuthenticated(), /authentication/);
  session.beginConnect();
  session.transportOpened();
  session.beginHandshake();
  assert.throws(() => session.authenticate(), /verified router identity/);
  session.authenticate(await evidence(trustGate));
  assert.equal(session.assertAuthenticated(), true);
  assert.deepEqual(events, ['connecting', 'transport_open', 'handshaking', 'authenticated']);
  assert.equal(session.generation, 1);
});

test('rejects forged evidence and repeated command access after degradation', async () => {
  const trustGate = trust();
  const session = create({ trustGate });
  assert.throws(() => session.authenticate({ verified: true }), /verified router identity/);
  session.beginConnect();
  session.transportOpened();
  session.beginHandshake();
  session.authenticate(await evidence(trustGate));
  session.degrade('socket lost');
  assert.throws(() => session.assertAuthenticated(), /authentication/);
});

test('failure records cause and allows a new connection generation', () => {
  const session = create({ trustGate: trust() });
  const cause = new Error('handshake failed');
  session.beginConnect();
  assert.equal(session.fail(cause), true);
  assert.equal(session.failure, cause);
  session.beginConnect();
  assert.equal(session.generation, 2);
  assert.equal(session.failure, null);
});

test('closes in an explicit two-step lifecycle and requires trust gate configuration', () => {
  assert.throws(() => create(), /trust gate/);
  const session = create({ trustGate: trust() });
  session.beginConnect();
  assert.equal(session.beginClose(), true);
  assert.throws(() => session.assertAuthenticated(), /authentication/);
  assert.equal(session.finishClose(), true);
  assert.equal(session.state, 'closed');
  assert.equal(session.finishClose(), false);
});
