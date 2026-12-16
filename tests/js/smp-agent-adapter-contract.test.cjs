'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const contract = require('../../assets/js/protocol/smp-agent-adapter-contract.js');

function fixture(overrides = {}) {
  const calls = [];
  const adapter = {
    protocolFamily: 'simplex-agent',
    transport: 'wss',
    transportRole: 'agent-bridge',
    agentApiVersion: 7,
    smpAgentProtocolVersion: 8,
    sourceRevision: '0123456789abcdef0123456789abcdef01234567',
    buildId: 'reviewed-build-1',
    connect(endpoint) { calls.push(['connect', endpoint]); return 'connected'; },
    disconnect() { calls.push(['disconnect']); },
    createConnection(request) { calls.push(['createConnection', request]); },
    joinConnection(request) { calls.push(['joinConnection', request]); },
    allowConnection(request) { calls.push(['allowConnection', request]); },
    synchronizeRatchet(request) { calls.push(['synchronizeRatchet', request]); },
    suspendConnection(request) { calls.push(['suspendConnection', request]); },
    deleteConnection(request) { calls.push(['deleteConnection', request]); },
    sendMessage(request) { calls.push(['sendMessage', request]); return request; },
    subscribeConnection(request) { calls.push(['subscribeConnection', request]); return []; },
    ackMessage(receipt) { calls.push(['ackMessage', receipt]); }
  };
  Object.assign(adapter, overrides);
  return { adapter, calls };
}

test('accepts a pinned SimpleX Agent adapter and freezes its public facade', () => {
  const { adapter } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(wrapped.metadata.protocolFamily, 'simplex-agent');
  assert.equal(wrapped.metadata.transport, 'wss');
  assert.equal(wrapped.metadata.transportRole, 'agent-bridge');
  assert.equal(wrapped.metadata.agentApiVersion, 7);
  assert.equal(Object.isFrozen(wrapped), true);
  assert.equal(Object.isFrozen(wrapped.metadata), true);
});

test('requires exact adapter metadata and rejects unsupported transport', () => {
  for (const overrides of [
    { protocolFamily: 'other' },
    { transport: 'ws' },
    { transportRole: 'direct-smp-relay' },
    { agentApiVersion: 6 },
    { smpAgentProtocolVersion: 7 },
    { sourceRevision: '' },
    { buildId: '' }
  ]) {
    assert.throws(() => contract.createAgentAdapter(fixture(overrides).adapter), TypeError);
  }
});

test('rejects getter-backed metadata and methods without invoking getters', () => {
  let reads = 0;
  const { adapter } = fixture();
  Object.defineProperty(adapter, 'sourceRevision', {
    enumerable: true,
    get() { reads += 1; return 'untrusted'; }
  });
  assert.throws(() => contract.createAgentAdapter(adapter), /own data property/);
  assert.equal(reads, 0);

  const second = fixture().adapter;
  Object.defineProperty(second, 'sendMessage', {
    enumerable: true,
    get() { reads += 1; return function () {}; }
  });
  assert.throws(() => contract.createAgentAdapter(second), /own data property/);
  assert.equal(reads, 0);
});

test('rejects custom-prototype adapter objects', () => {
  const adapter = Object.assign(Object.create({ inherited: true }), fixture().adapter);
  assert.throws(() => contract.createAgentAdapter(adapter), /custom prototype/);
});

test('only permits credential-free WSS endpoints', async () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(await wrapped.connect('wss://relay.example:443/smp'), 'connected');
  assert.equal(calls[0][1], 'wss://relay.example/smp');
  for (const endpoint of [
    'ws://relay.example/smp',
    'https://relay.example/smp',
    'wss://user:pass@relay.example/smp',
    'wss://relay.example/smp#fragment',
    'not a url'
  ]) {
    assert.throws(() => wrapped.connect(endpoint), /WSS/);
  }
  assert.equal(calls.length, 1);
});

test('sendMessage forwards an opaque Agent v7 request without inventing packet encryption semantics', async () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  const request = Object.freeze({ connectionId: 'local-connection', payload: { kind: 'agent-request' } });
  assert.equal(await wrapped.sendMessage(request), request);
  assert.strictEqual(calls[1][1], request);
});

test('adapter methods execute with the original adapter as this', async () => {
  const { adapter } = fixture();
  adapter.connected = false;
  adapter.connect = function (endpoint) {
    this.connected = endpoint.startsWith('wss://');
    return this.connected;
  };
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(await wrapped.connect('wss://relay.example/smp'), true);
  assert.equal(adapter.connected, true);
});

test('does not claim that adapter metadata proves cryptographic authenticity', () => {
  const { adapter } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal('authenticated' in wrapped.metadata, false);
  assert.equal('verified' in wrapped.metadata, false);
});


test('rejects all data-plane operations until WSS connection succeeds', async () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  await assert.rejects(wrapped.createConnection({}), /not connected/);
  await assert.rejects(wrapped.sendMessage({}), /not connected/);
  await assert.rejects(wrapped.subscribeConnection({}), /not connected/);
  await assert.rejects(wrapped.ackMessage({}), /not connected/);
  await assert.rejects(wrapped.joinConnection({}), /not connected/);
  await assert.rejects(wrapped.allowConnection({}), /not connected/);
  await assert.rejects(wrapped.synchronizeRatchet({}), /not connected/);
  await assert.rejects(wrapped.suspendConnection({}), /not connected/);
  await assert.rejects(wrapped.deleteConnection({}), /not connected/);
  assert.equal(calls.length, 0);
});

test('coalesces concurrent connects to the same relay and rejects a competing endpoint', async () => {
  let resolveConnect;
  let connectCount = 0;
  const { adapter, calls } = fixture();
  adapter.connect = function (endpoint) {
    connectCount += 1;
    calls.push(['connect', endpoint]);
    return new Promise(resolve => { resolveConnect = resolve; });
  };
  const wrapped = contract.createAgentAdapter(adapter);
  const first = wrapped.connect('wss://relay.example/smp');
  const second = wrapped.connect('wss://relay.example/smp');
  await assert.rejects(wrapped.connect('wss://other.example/smp'), /different relay/);
  await Promise.resolve();
  assert.equal(connectCount, 1);
  resolveConnect('ready');
  assert.equal(await first, 'ready');
  assert.equal(await second, 'ready');
});

test('requires a successful connection before operations and disables calls immediately on disconnect', async () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  await wrapped.createConnection({ id: 'contact-1' });
  await wrapped.joinConnection({ invitation: 'opaque' });
  await wrapped.allowConnection({ requestId: 'request-1' });
  const messageRequest = { connectionId: 'connection-1', body: 'opaque-agent-message' };
  await wrapped.sendMessage(messageRequest);
  await wrapped.subscribeConnection({ connectionId: 'connection-1' });
  await wrapped.ackMessage({ messageId: 'message-1' });
  await wrapped.synchronizeRatchet({ connectionId: 'connection-1' });
  await wrapped.suspendConnection({ connectionId: 'connection-1' });
  await wrapped.deleteConnection({ connectionId: 'connection-1' });
  assert.deepEqual(calls.map(call => call[0]), [
    'connect', 'createConnection', 'joinConnection', 'allowConnection', 'sendMessage',
    'subscribeConnection', 'ackMessage', 'synchronizeRatchet', 'suspendConnection', 'deleteConnection'
  ]);

  await wrapped.disconnect();
  await assert.rejects(wrapped.subscribeConnection(), /not connected/);
  assert.deepEqual(calls.map(call => call[0]), [
    'connect', 'createConnection', 'joinConnection', 'allowConnection', 'sendMessage',
    'subscribeConnection', 'ackMessage', 'synchronizeRatchet', 'suspendConnection', 'deleteConnection',
    'disconnect'
  ]);
});


test('disconnect drains admitted Agent operations before closing the transport', async () => {
  let finishOperation;
  const { adapter, calls } = fixture();
  adapter.subscribeConnection = function () {
    calls.push(['subscribeConnection']);
    return new Promise(resolve => { finishOperation = resolve; });
  };
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  const receiving = wrapped.subscribeConnection();
  await Promise.resolve();
  const disconnecting = wrapped.disconnect();
  await assert.rejects(wrapped.subscribeConnection(), /not connected/);
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'subscribeConnection']);
  finishOperation([]);
  await receiving;
  await disconnecting;
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'subscribeConnection', 'disconnect']);
});

test('disconnect still closes transport after an admitted Agent operation rejects', async () => {
  let rejectOperation;
  const { adapter, calls } = fixture();
  adapter.subscribeConnection = function () {
    calls.push(['subscribeConnection']);
    return new Promise((resolve, reject) => { rejectOperation = reject; });
  };
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  const receiving = wrapped.subscribeConnection();
  await Promise.resolve();
  const disconnecting = wrapped.disconnect();
  rejectOperation(new Error('subscribeConnection failed'));
  await assert.rejects(receiving, /subscribeConnection failed/);
  await disconnecting;
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'subscribeConnection', 'disconnect']);
});

test('failed connection returns the adapter to disconnected state and permits retry', async () => {
  const { adapter, calls } = fixture();
  let attempts = 0;
  adapter.connect = function (endpoint) {
    calls.push(['connect', endpoint]);
    attempts += 1;
    if (attempts === 1) throw new Error('temporary failure');
    return 'connected';
  };
  const wrapped = contract.createAgentAdapter(adapter);
  await assert.rejects(wrapped.connect('wss://relay.example/smp'), /temporary failure/);
  await assert.rejects(wrapped.sendMessage({ messageId: 'message-1' }), /not connected/);
  assert.equal(await wrapped.connect('wss://relay.example/smp'), 'connected');
  const request = { messageId: 'message-1' };
  assert.equal(await wrapped.sendMessage(request), request);
});

test('disconnect waits for an in-progress connect and remains idempotent', async () => {
  let resolveConnect;
  const { adapter, calls } = fixture();
  adapter.connect = function (endpoint) {
    calls.push(['connect', endpoint]);
    return new Promise(resolve => { resolveConnect = resolve; });
  };
  const wrapped = contract.createAgentAdapter(adapter);
  const connecting = wrapped.connect('wss://relay.example/smp');
  const disconnecting = wrapped.disconnect();
  await assert.rejects(wrapped.subscribeConnection(), /not connected/);
  await Promise.resolve();
  resolveConnect('connected');
  await connecting;
  await disconnecting;
  await wrapped.disconnect();
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'disconnect']);
});


test('disconnect during a failed connect keeps the adapter unavailable until cleanup settles', async () => {
  let rejectConnect;
  let resolveDisconnect;
  const { adapter, calls } = fixture();
  let connectAttempts = 0;
  adapter.connect = function (endpoint) {
    calls.push(['connect', endpoint]);
    connectAttempts += 1;
    if (connectAttempts > 1) return 'connected';
    return new Promise((resolve, reject) => { rejectConnect = reject; });
  };
  adapter.disconnect = function () {
    calls.push(['disconnect']);
    return new Promise(resolve => { resolveDisconnect = resolve; });
  };
  const wrapped = contract.createAgentAdapter(adapter);
  const connecting = wrapped.connect('wss://relay.example/smp');
  const disconnecting = wrapped.disconnect();
  await Promise.resolve();
  rejectConnect(new Error('connect failed'));
  await assert.rejects(connecting, /connect failed/);
  await assert.rejects(wrapped.connect('wss://relay.example/smp'), /disconnecting/);
  await Promise.resolve();
  resolveDisconnect();
  await assert.rejects(disconnecting, /connect failed/);
  assert.equal(await wrapped.connect('wss://relay.example/smp'), 'connected');
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'disconnect', 'connect']);
});

test('failed disconnect enters a faulted state and requires cleanup retry before reconnect', async () => {
  const { adapter, calls } = fixture();
  let disconnectAttempts = 0;
  adapter.disconnect = function () {
    calls.push(['disconnect']);
    disconnectAttempts += 1;
    if (disconnectAttempts === 1) throw new Error('close failed');
    return undefined;
  };
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  await assert.rejects(wrapped.disconnect(), /close failed/);
  await assert.rejects(wrapped.connect('wss://relay.example/smp'), /cleanup is required/);
  await wrapped.disconnect();
  await wrapped.connect('wss://relay.example/smp');
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'disconnect', 'disconnect', 'connect']);
});


test('requires an immutable hexadecimal upstream commit rather than a branch or label', () => {
  for (const sourceRevision of ['main', 'stable', 'v1.0.0', '0123456789abcdef0123456789abcdef0123456']) {
    assert.throws(
      () => contract.createAgentAdapter(fixture({ sourceRevision }).adapter),
      /immutable 40–64 character hexadecimal upstream commit ID/
    );
  }
  const wrapped = contract.createAgentAdapter(fixture({
    sourceRevision: 'abcdef0123456789abcdef0123456789abcdef01'
  }).adapter);
  assert.equal(wrapped.metadata.sourceRevision, 'abcdef0123456789abcdef0123456789abcdef01');
});
