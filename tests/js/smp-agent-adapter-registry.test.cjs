const test = require('node:test');
const assert = require('node:assert/strict');
const registryApi = require('../../assets/js/protocol/smp-agent-adapter-registry.js');
const contract = require('../../assets/js/protocol/smp-agent-adapter-contract.js');

const revision = 'a'.repeat(40);

function adapter(overrides = {}) {
  const calls = [];
  return {
    protocolFamily: 'simplex-agent',
    transport: 'wss',
    transportRole: 'agent-bridge',
    agentApiVersion: 7,
    smpAgentProtocolVersion: 8,
    sourceRevision: revision,
    buildId: 'reviewed-agent-build-1',
    async connect() { calls.push('connect'); },
    async disconnect() { calls.push('disconnect'); },
    async createConnection() { return {}; },
    async joinConnection() { return {}; },
    async allowConnection() { return {}; },
    async sendMessage() { return {}; },
    async ackMessage() { return {}; },
    async subscribeConnection() { return {}; },
    async synchronizeRatchet() { return {}; },
    async suspendConnection() { return {}; },
    async deleteConnection() { return {}; },
    calls,
    ...overrides
  };
}

function registry(verifyProvenance = async () => true) {
  return registryApi.create({ contract, verifyProvenance });
}

test('does not expose an Agent until provenance verification and contract validation both pass', async () => {
  let release;
  const verification = new Promise(resolve => { release = resolve; });
  const value = registry(() => verification);
  const implementation = adapter();
  const pending = value.register(implementation, { artifactDigest: 'sha256:reviewed' });
  assert.equal(value.getState(), 'verifying');
  assert.equal(value.getAgent(), null);
  release(true);
  const wrapped = await pending;
  assert.equal(value.getState(), 'registered');
  assert.equal(value.getAgent(), wrapped);
  assert.equal(value.getMetadata().sourceRevision, revision);
});

test('rejects adapter identity changes while asynchronous provenance verification is pending', async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const implementation = adapter();
  const value = registry(() => wait);
  const pending = value.register(implementation, {});
  implementation.sourceRevision = 'b'.repeat(40);
  release(true);
  await assert.rejects(pending, /identity changed during provenance verification/);
  assert.equal(value.getState(), 'empty');
  assert.equal(value.getAgent(), null);
});

test('rejects adapter method substitution while asynchronous provenance verification is pending', async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const implementation = adapter();
  const originalSend = implementation.sendMessage;
  const value = registry(() => wait);
  const pending = value.register(implementation, {});
  implementation.sendMessage = function () { throw new Error('substituted implementation'); };
  release(true);
  await assert.rejects(pending, /method set changed during provenance verification/);
  assert.equal(value.getState(), 'empty');
  assert.equal(value.getAgent(), null);
  implementation.sendMessage = originalSend;
});

test('fails closed when provenance verification rejects or returns a non-true value', async () => {
  const denied = registry(async () => false);
  await assert.rejects(denied.register(adapter(), {}), /provenance verification failed/);
  assert.equal(denied.getState(), 'empty');
  assert.equal(denied.getAgent(), null);
  const broken = registry(async () => { throw new Error('verifier unavailable'); });
  await assert.rejects(broken.register(adapter(), {}), /verifier unavailable/);
  assert.equal(broken.getState(), 'empty');
});

test('rejects incomplete metadata before calling the provenance verifier', async () => {
  let called = false;
  const value = registry(async () => { called = true; return true; });
  await assert.rejects(value.register(adapter({ sourceRevision: 'stable' }), {}), /metadata is incomplete/);
  assert.equal(called, false);
  assert.equal(value.getState(), 'empty');
});

test('rejects accessor-backed metadata without invoking the getter', async () => {
  let invoked = false;
  const implementation = adapter();
  Object.defineProperty(implementation, 'sourceRevision', {
    enumerable: true,
    get() { invoked = true; throw new Error('getter invoked'); }
  });
  const value = registry();
  await assert.rejects(value.register(implementation, {}), /own data properties/);
  assert.equal(invoked, false);
});

test('serializes registration attempts and prevents replacement of a registered Agent', async () => {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  const value = registry(() => wait);
  const first = value.register(adapter(), {});
  await assert.rejects(value.register(adapter(), {}), /not empty/);
  release(true);
  await first;
  await assert.rejects(value.register(adapter(), {}), /not empty/);
});

test('disconnect clears a verified Agent only after adapter cleanup succeeds', async () => {
  const value = registry();
  const implementation = adapter();
  const wrapped = await value.register(implementation, {});
  await wrapped.connect('wss://relay.example');
  assert.equal(await value.disconnect(), true);
  assert.deepEqual(implementation.calls, ['connect', 'disconnect']);
  assert.equal(value.getState(), 'empty');
  assert.equal(value.getAgent(), null);
});

test('retains a faulted registration when Agent cleanup fails', async () => {
  const value = registry();
  const implementation = adapter({ async disconnect() { throw new Error('transport cleanup failed'); } });
  const wrapped = await value.register(implementation, {});
  await wrapped.connect('wss://relay.example');
  await assert.rejects(value.disconnect(), /transport cleanup failed/);
  assert.equal(value.getState(), 'faulted');
  assert.equal(value.getAgent(), null);
  await assert.rejects(value.register(adapter(), {}), /not empty/);
});

test('snapshots provenance evidence before asynchronous verification can observe it', async () => {
  let release;
  let subscribeConnectiond;
  const wait = new Promise(resolve => { release = resolve; });
  const evidence = { manifest: { digest: 'sha256:original' }, signatures: ['sig-original'] };
  const value = registry(async request => {
    subscribeConnectiond = request.evidence;
    await wait;
    return subscribeConnectiond.manifest.digest === 'sha256:original' &&
      subscribeConnectiond.signatures[0] === 'sig-original' &&
      Object.isFrozen(subscribeConnectiond) && Object.isFrozen(subscribeConnectiond.manifest) &&
      Object.isFrozen(subscribeConnectiond.signatures);
  });
  const pending = value.register(adapter(), evidence);
  evidence.manifest.digest = 'sha256:tampered';
  evidence.signatures[0] = 'sig-tampered';
  evidence.extra = 'late mutation';
  release();
  await pending;
  assert.equal(subscribeConnectiond.manifest.digest, 'sha256:original');
  assert.equal(subscribeConnectiond.signatures[0], 'sig-original');
  assert.equal(Object.hasOwn(subscribeConnectiond, 'extra'), false);
});

test('rejects accessor-backed provenance evidence without invoking getters', async () => {
  let invoked = false;
  const evidence = {};
  Object.defineProperty(evidence, 'signature', {
    enumerable: true,
    get() { invoked = true; throw new Error('evidence getter invoked'); }
  });
  const value = registry();
  await assert.rejects(value.register(adapter(), evidence), /cannot contain accessors/);
  assert.equal(invoked, false);
  assert.equal(value.getState(), 'empty');
});

test('rejects cyclic and oversized provenance evidence before verification', async () => {
  let called = false;
  const value = registry(async () => { called = true; return true; });
  const cyclic = {};
  cyclic.self = cyclic;
  await assert.rejects(value.register(adapter(), cyclic), /cyclic/);
  await assert.rejects(value.register(adapter(), { blob: 'x'.repeat(40000) }), /64 KiB/);
  assert.equal(called, false);
  assert.equal(value.getState(), 'empty');
});

test('rejects protocol version or bridge-role substitution during provenance verification', async () => {
  for (const [field, replacement] of [['agentApiVersion', 6], ['smpAgentProtocolVersion', 7], ['transportRole', 'direct-smp-relay']]) {
    let release;
    const wait = new Promise(resolve => { release = resolve; });
    const implementation = adapter();
    const value = registry(() => wait);
    const pending = value.register(implementation, {});
    implementation[field] = replacement;
    release(true);
    await assert.rejects(pending, /identity changed during provenance verification/);
    assert.equal(value.getState(), 'empty');
    assert.equal(value.getAgent(), null);
  }
});
