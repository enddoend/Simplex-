'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const contract = require('../../assets/js/protocol/smp-agent-adapter-contract.js');

function fixture(overrides = {}) {
  const calls = [];
  const adapter = {
    protocolFamily: 'simplex-agent',
    transport: 'wss',
    sourceRevision: '0123456789abcdef0123456789abcdef01234567',
    buildId: 'reviewed-build-1',
    connect(endpoint) { calls.push(['connect', endpoint]); return 'connected'; },
    disconnect() { calls.push(['disconnect']); },
    createConnection(request) { calls.push(['createConnection', request]); },
    sendEncrypted(packet) { calls.push(['sendEncrypted', packet]); return packet.byteLength; },
    receive() { calls.push(['receive']); return []; },
    acknowledge(receipt) { calls.push(['acknowledge', receipt]); }
  };
  Object.assign(adapter, overrides);
  return { adapter, calls };
}

test('accepts a pinned SimpleX Agent adapter and freezes its public facade', () => {
  const { adapter } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(wrapped.metadata.protocolFamily, 'simplex-agent');
  assert.equal(wrapped.metadata.transport, 'wss');
  assert.equal(Object.isFrozen(wrapped), true);
  assert.equal(Object.isFrozen(wrapped.metadata), true);
});

test('requires exact adapter metadata and rejects unsupported transport', () => {
  for (const overrides of [
    { protocolFamily: 'other' },
    { transport: 'ws' },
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
  Object.defineProperty(second, 'sendEncrypted', {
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

test('sendEncrypted accepts bounded byte packets and passes an isolated copy', async () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');
  const packet = new Uint8Array([1, 2, 3]);
  assert.equal(await wrapped.sendEncrypted(packet), 3);
  assert.notEqual(calls[1][1], packet);
  packet[0] = 9;
  assert.deepEqual(Array.from(calls[1][1]), [1, 2, 3]);
  for (const invalid of [new Uint8Array(0), new Uint8Array(1024 * 1024 + 1), [1, 2, 3], new ArrayBuffer(3)]) {
    assert.throws(() => wrapped.sendEncrypted(invalid), /Uint8Array/);
  }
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
  await assert.rejects(wrapped.sendEncrypted(new Uint8Array([1])), /not connected/);
  await assert.rejects(wrapped.receive(), /not connected/);
  await assert.rejects(wrapped.acknowledge({}), /not connected/);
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
  assert.equal(await wrapped.sendEncrypted(new Uint8Array([4, 5])), 2);
  await wrapped.receive();
  await wrapped.acknowledge({ id: 'receipt-1' });
  assert.deepEqual(calls.map(call => call[0]), [
    'connect', 'createConnection', 'sendEncrypted', 'receive', 'acknowledge'
  ]);

  await wrapped.disconnect();
  await assert.rejects(wrapped.receive(), /not connected/);
  assert.deepEqual(calls.map(call => call[0]), [
    'connect', 'createConnection', 'sendEncrypted', 'receive', 'acknowledge', 'disconnect'
  ]);
});

test('disconnect drains admitted data-plane operations before closing the adapter', async () => {
  let resolveSend;
  const { adapter, calls } = fixture();
  adapter.sendEncrypted = function (packet) {
    calls.push(['sendEncrypted:start']);
    return new Promise(resolve => { resolveSend = () => { calls.push(['sendEncrypted:end']); resolve(packet.byteLength); }; });
  };
  adapter.disconnect = function () { calls.push(['disconnect']); };
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');

  const sending = wrapped.sendEncrypted(new Uint8Array([1, 2, 3]));
  const disconnecting = wrapped.disconnect();
  await assert.rejects(wrapped.receive(), /not connected/);
  await Promise.resolve();
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'sendEncrypted:start']);

  resolveSend();
  assert.equal(await sending, 3);
  await disconnecting;
  assert.deepEqual(calls.map(call => call[0]), [
    'connect', 'sendEncrypted:start', 'sendEncrypted:end', 'disconnect'
  ]);
});

test('disconnect still closes the adapter after an in-flight operation rejects', async () => {
  const { adapter, calls } = fixture();
  let rejectSend;
  adapter.sendEncrypted = function () {
    calls.push(['sendEncrypted']);
    return new Promise((resolve, reject) => { rejectSend = reject; });
  };
  adapter.disconnect = function () { calls.push(['disconnect']); };
  const wrapped = contract.createAgentAdapter(adapter);
  await wrapped.connect('wss://relay.example/smp');

  const sending = wrapped.sendEncrypted(new Uint8Array([9]));
  const disconnecting = wrapped.disconnect();
  await Promise.resolve();
  rejectSend(new Error('send failed'));
  await assert.rejects(sending, /send failed/);
  await disconnecting;
  assert.deepEqual(calls.map(call => call[0]), ['connect', 'sendEncrypted', 'disconnect']);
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
  await assert.rejects(wrapped.sendEncrypted(new Uint8Array([1])), /not connected/);
  assert.equal(await wrapped.connect('wss://relay.example/smp'), 'connected');
  assert.equal(await wrapped.sendEncrypted(new Uint8Array([1])), 1);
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
  await assert.rejects(wrapped.receive(), /not connected/);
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
