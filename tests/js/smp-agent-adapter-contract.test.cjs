'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const contract = require('../../assets/js/protocol/smp-agent-adapter-contract.js');

function fixture(overrides = {}) {
  const calls = [];
  const adapter = {
    protocolFamily: 'simplex-agent',
    transport: 'wss',
    sourceRevision: 'upstream-commit-0123456789abcdef',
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

test('only permits credential-free WSS endpoints', () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(wrapped.connect('wss://relay.example:443/smp'), 'connected');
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

test('sendEncrypted accepts bounded byte packets and passes an isolated copy', () => {
  const { adapter, calls } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  const packet = new Uint8Array([1, 2, 3]);
  assert.equal(wrapped.sendEncrypted(packet), 3);
  assert.notEqual(calls[0][1], packet);
  packet[0] = 9;
  assert.deepEqual(Array.from(calls[0][1]), [1, 2, 3]);
  for (const invalid of [new Uint8Array(0), new Uint8Array(1024 * 1024 + 1), [1, 2, 3], new ArrayBuffer(3)]) {
    assert.throws(() => wrapped.sendEncrypted(invalid), /Uint8Array/);
  }
});

test('adapter methods execute with the original adapter as this', () => {
  const { adapter } = fixture();
  adapter.connected = false;
  adapter.connect = function (endpoint) {
    this.connected = endpoint.startsWith('wss://');
    return this.connected;
  };
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal(wrapped.connect('wss://relay.example/smp'), true);
  assert.equal(adapter.connected, true);
});

test('does not claim that adapter metadata proves cryptographic authenticity', () => {
  const { adapter } = fixture();
  const wrapped = contract.createAgentAdapter(adapter);
  assert.equal('authenticated' in wrapped.metadata, false);
  assert.equal('verified' in wrapped.metadata, false);
});
