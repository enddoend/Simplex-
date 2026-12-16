'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Session = require('../../assets/js/protocol/smp-agent-session.js');

function fixture(options = {}) {
  const calls = [];
  let active = true;
  let registryState = 'empty';
  let agent = null;
  const registry = {
    async register(adapter, evidence) {
      calls.push(['register', adapter, evidence]);
      registryState = 'registered';
      agent = {
        metadata: { protocolFamily: 'simplex-agent', transport: 'wss', transportRole: 'agent-bridge', agentApiVersion: 7, smpAgentProtocolVersion: 8, sourceRevision: 'a'.repeat(40), buildId: 'reviewed-build-1' },
        async connect(endpoint) { calls.push(['connect', endpoint]); if (options.connectError) throw options.connectError; },
        async createConnection(...args) { calls.push(['createConnection', ...args]); return { accepted: true }; },
        async joinConnection(...args) { calls.push(['joinConnection', ...args]); return { accepted: true }; },
        async allowConnection(...args) { calls.push(['allowConnection', ...args]); return { accepted: true }; },
        async sendMessage(...args) { calls.push(['sendMessage', ...args]); return { accepted: true }; },
        async ackMessage(...args) { calls.push(['ackMessage', ...args]); return { accepted: true }; },
        async subscribeConnection(...args) { calls.push(['subscribeConnection', ...args]); return { accepted: true }; },
        async synchronizeRatchet(...args) { calls.push(['synchronizeRatchet', ...args]); return { accepted: true }; },
        async suspendConnection(...args) { calls.push(['suspendConnection', ...args]); return { accepted: true }; },
        async deleteConnection(...args) { calls.push(['deleteConnection', ...args]); return { accepted: true }; }
      };
      return agent;
    },
    async disconnect() { calls.push(['disconnect']); registryState = 'empty'; agent = null; },
    getState() { return registryState; },
    getAgent() { return registryState === 'registered' ? agent : null; }
  };
  const vaultBridge = {
    async put(namespace, key, value) { calls.push(['put', namespace, key, value]); },
    async get() { return null; },
    isActive() { return active; },
    lock() { active = false; }
  };
  const contactAccess = {
    async authorize(localId) {
      calls.push(['authorize', localId]);
      if (options.authorizeWait) await options.authorizeWait();
      if (options.denyMembership) return { allowed: false };
      return { allowed: true, localContactId: localId, wordpressContactId: 71 };
    }
  };
  const contract = { assertSecureEndpoint(value) {
    if (typeof value !== 'string' || !value.startsWith('wss://')) throw new TypeError('Only WSS endpoints are allowed.');
    return value;
  } };
  const session = Session.create({ registry, vaultBridge, contactAccess, contract });
  return { session, calls, registry, vaultBridge };
}

test('starts a provenance-registered agent over WSS and persists non-secret session metadata', async () => {
  const { session, calls } = fixture();
  const result = await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: { reviewed: true } });
  assert.equal(result.state, 'connected');
  assert.equal(result.agent.agentApiVersion, 7);
  assert.equal(result.agent.smpAgentProtocolVersion, 8);
  assert.equal(result.agent.transportRole, 'agent-bridge');
  assert.equal(calls.some(call => call[0] === 'register'), true);
  assert.equal(calls.some(call => call[0] === 'connect' && call[1] === 'wss://relay.example/simplex'), true);
  const persisted = calls.find(call => call[0] === 'put');
  assert.equal(persisted[1], 'agent');
  assert.equal(persisted[3].state, 'connected');
  assert.equal(persisted[3].transportRole, 'agent-bridge');
  assert.equal(persisted[3].agentApiVersion, 7);
  assert.equal(persisted[3].smpAgentProtocolVersion, 8);
  assert.equal(Object.hasOwn(persisted[3], 'passphrase'), false);
  assert.equal(Object.hasOwn(persisted[3], 'privateKey'), false);
});

test('requires a fresh contact membership decision before creating an Agent connection', async () => {
  const { session, calls } = fixture();
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  const result = await session.createConnection({
    localContactId: 'simplex-local-abc',
    agentArguments: Array.from({ length: 10 }, (_, index) => 'arg-' + index)
  });
  assert.equal(result.accepted, true);
  assert.deepEqual(calls.filter(call => ['authorize', 'createConnection'].includes(call[0])).map(call => call[0]), ['authorize', 'createConnection']);
  assert.deepEqual(calls.find(call => call[0] === 'createConnection').slice(1), Array.from({ length: 10 }, (_, index) => 'arg-' + index));
});

test('membership denial prevents the trusted Agent from creating a connection', async () => {
  const { session, calls } = fixture({ denyMembership: true });
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  await assert.rejects(session.createConnection({
    localContactId: 'local-1',
    agentArguments: Array.from({ length: 10 }, () => 'opaque')
  }), /denied/);
  assert.equal(calls.some(call => call[0] === 'createConnection'), false);
});

test('does not equate WordPress IDs with local SimpleX contact IDs', async () => {
  const { session, calls } = fixture();
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  await session.createConnection({ localContactId: 'simplex-local-abc', agentArguments: Array.from({ length: 10 }, () => 'opaque') });
  assert.deepEqual(calls.find(call => call[0] === 'authorize'), ['authorize', 'simplex-local-abc']);
});

test('rejects insecure endpoints and operations while the vault is locked', async () => {
  const { session, vaultBridge } = fixture();
  await assert.rejects(session.start({ endpoint: 'ws://relay.example', adapter: {}, evidence: {} }), /WSS/);
  vaultBridge.lock();
  await assert.rejects(session.start({ endpoint: 'wss://relay.example', adapter: {}, evidence: {} }), /vault is locked/);
});

test('disconnects and persists stopped state on shutdown', async () => {
  const { session, calls } = fixture();
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  assert.equal(await session.stop('manual'), true);
  assert.equal(session.getSnapshot().state, 'stopped');
  assert.equal(calls.some(call => call[0] === 'disconnect'), true);
  assert.equal(calls.at(-1)[3].state, 'stopped');
});

test('cleans up the registered adapter if connection startup fails', async () => {
  const { session, calls } = fixture({ connectError: new Error('connect failed') });
  await assert.rejects(session.start({ endpoint: 'wss://relay.example', adapter: {}, evidence: {} }), /connect failed/);
  assert.equal(calls.some(call => call[0] === 'disconnect'), true);
  assert.equal(session.getSnapshot().state, 'failed');
});

test('serializes shutdown that races provenance registration', async () => {
  let releaseRegistration;
  let disconnected = 0;
  let registered = false;
  const registry = {
    register() {
      return new Promise(resolve => {
        releaseRegistration = () => {
          registered = true;
          resolve({
            metadata: { protocolFamily: 'simplex-agent', transport: 'wss', sourceRevision: 'b'.repeat(40), buildId: 'race-test' },
            async connect() {}
          });
        };
      });
    },
    async disconnect() { disconnected += 1; registered = false; },
    getState() { return registered ? 'registered' : 'verifying'; },
    getAgent() { return null; }
  };
  const writes = [];
  const vaultBridge = {
    async put(_ns, _key, value) { writes.push(value.state); },
    async get() { return null; },
    isActive() { return true; }
  };
  const session = Session.create({
    registry,
    vaultBridge,
    contactAccess: { async authorize() { return { allowed: true }; } },
    contract: { assertSecureEndpoint(value) { return value; } }
  });
  const starting = session.start({ endpoint: 'wss://relay.example', adapter: {}, evidence: {} });
  await Promise.resolve();
  const stopping = session.stop('race');
  releaseRegistration();
  await assert.rejects(starting, /superseded/);
  assert.equal(await stopping, true);
  assert.equal(disconnected, 1);
  assert.equal(session.getSnapshot().state, 'stopped');
  assert.equal(writes.at(-1), 'stopped');
});

test('routes all nine Agent v7 operations through a fresh contact authorization and exact upstream arity', async () => {
  const { session, calls } = fixture();
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  const arities = Session.AGENT_OPERATION_ARITY;
  for (const [operation, arity] of Object.entries(arities)) {
    const args = Array.from({ length: arity }, (_, index) => operation + '-arg-' + index);
    const result = await session.invokeAgentOperation(operation, {
      localContactId: 'local-contact-1',
      agentArguments: args
    });
    assert.equal(result.accepted, true);
    assert.deepEqual(calls.findLast(call => call[0] === operation).slice(1), args);
  }
  assert.equal(calls.filter(call => call[0] === 'authorize').length, 9);
});

test('rejects wrong AgentClient arity, sparse argument arrays, accessors and unknown operations before authorization', async () => {
  const { session, calls } = fixture();
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  await assert.rejects(session.invokeAgentOperation('sendMessage', {
    localContactId: 'local-1', agentArguments: [1, 2, 3]
  }), /exactly 4/);
  const sparse = new Array(4);
  await assert.rejects(session.invokeAgentOperation('sendMessage', {
    localContactId: 'local-1', agentArguments: sparse
  }), /dense data-only/);
  const accessor = [1, 2, 3, 4];
  Object.defineProperty(accessor, '0', { enumerable: true, get() { throw new Error('must not run'); } });
  await assert.rejects(session.invokeAgentOperation('sendMessage', {
    localContactId: 'local-1', agentArguments: accessor
  }), /dense data-only/);
  await assert.rejects(session.invokeAgentOperation('inventOperation', {
    localContactId: 'local-1', agentArguments: []
  }), /Unsupported/);
  assert.equal(calls.some(call => call[0] === 'authorize'), false);
});

test('blocks an Agent operation if the session stops while membership authorization is pending', async () => {
  let releaseAuthorization;
  const authorizationWait = () => new Promise(resolve => { releaseAuthorization = resolve; });
  const { session, calls } = fixture({ authorizeWait: authorizationWait });
  await session.start({ endpoint: 'wss://relay.example/simplex', adapter: {}, evidence: {} });
  const operation = session.invokeAgentOperation('sendMessage', {
    localContactId: 'local-1',
    agentArguments: [1, 2, 3, 4]
  });
  await Promise.resolve();
  const stopping = session.stop('authorization-race');
  releaseAuthorization();
  await assert.rejects(operation, /not connected/);
  assert.equal(await stopping, true);
  assert.equal(calls.some(call => call[0] === 'sendMessage'), false);
});
