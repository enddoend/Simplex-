const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../../assets/js/protocol/smp-browser-security-context.js');

function fixture(overrides = {}) {
  const calls = [];
  const repository = {
    async lock() { calls.push('repository.lock'); },
    get() {}, put() {}, list() {}, delete() {}, putMany() {}, deleteMany() {}
  };
  class Repository {
    constructor(options) {
      calls.push('repository.create');
      assert.equal(options.store, sessionStore);
      return repository;
    }
  }
  class RatchetLock {
    constructor(options) {
      calls.push('lock.create');
      assert.equal(options.locks, locks);
      assert.equal(options.crypto, cryptoApi);
      this.options = options;
    }
  }
  const queueState = { ready: Promise.resolve(), marker: 'queue-state' };
  const gate = { marker: 'send-gate' };
  const channel = {
    addEventListener() {},
    removeEventListener() {},
    postMessage() {},
    close() { calls.push('channel.close'); }
  };
  class BroadcastChannel {
    constructor(name) {
      calls.push('channel.create:' + name);
      return channel;
    }
  }
  const sessionStore = {
    get() {}, put() {}, list() {}, delete() {}, putMany() {}, deleteMany() {}
  };
  const locks = { request() {} };
  const cryptoApi = { subtle: { digest() {} } };
  const verifyQueueEvent = async () => true;
  const options = {
    sessionStore,
    verifyQueueEvent,
    repositoryApi: { ProtocolRepository: Repository },
    lockApi: { RatchetLock },
    queueStateApi: {
      create(value) {
        calls.push('queue-state.create');
        assert.equal(value.repository, repository);
        assert.ok(value.lockManager instanceof RatchetLock);
        assert.equal(value.channel, channel);
        assert.equal(value.verifyEvent, verifyQueueEvent);
        return queueState;
      }
    },
    sendGateApi: {
      create(value) {
        calls.push('send-gate.create');
        assert.equal(value.repository, repository);
        assert.ok(value.lockManager instanceof RatchetLock);
        return gate;
      }
    },
    BroadcastChannel,
    locks,
    crypto: cryptoApi,
    ...overrides
  };
  return { options, calls, repository, queueState, gate, channel, sessionStore };
}

test('requires a trusted queue-event verifier before creating security state', () => {
  const f = fixture({ verifyQueueEvent: undefined });
  assert.throws(() => api.create(f.options), /reviewed SimpleX Agent queue-event verifier/);
  assert.deepEqual(f.calls, []);
});

test('builds queue state and SEND gate over the same encrypted repository and cross-tab lock', async () => {
  const f = fixture();
  const context = api.create(f.options);
  assert.equal(context.repository, f.repository);
  assert.equal(context.queueState, f.queueState);
  assert.equal(context.queueSendGate, f.gate);
  assert.equal(context.isClosed, false);
  await context.ready;
  await context.close();
  assert.equal(context.isClosed, true);
  assert.deepEqual(f.calls, [
    'repository.create',
    'lock.create',
    'channel.create:pfcc-smp-queue-state-v1',
    'queue-state.create',
    'send-gate.create',
    'channel.close',
    'repository.lock'
  ]);
  await context.close();
  assert.equal(f.calls.filter((call) => call === 'repository.lock').length, 1);
});

test('fails closed when Web Locks are unavailable', () => {
  const f = fixture({ locks: null });
  assert.throws(() => api.create(f.options), /Web Locks are required/);
  assert.deepEqual(f.calls, []);
});

test('fails closed when cross-tab invalidation is unavailable', () => {
  const f = fixture({ BroadcastChannel: null });
  assert.throws(() => api.create(f.options), /BroadcastChannel is required/);
  assert.deepEqual(f.calls, []);
});

test('fails closed when Web Crypto is unavailable', () => {
  const f = fixture({ crypto: null });
  assert.throws(() => api.create(f.options), /Web Crypto is required/);
  assert.deepEqual(f.calls, []);
});


test('close waits for queue-state initialization before locking the encrypted vault', async () => {
  let finishInitialization;
  const f = fixture();
  f.options.queueStateApi.create = () => ({
    ready: new Promise((resolve) => { finishInitialization = resolve; })
  });
  const context = api.create(f.options);
  let closed = false;
  const closing = context.close().then(() => { closed = true; });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(closed, false);
  assert.equal(f.calls.includes('repository.lock'), false);
  finishInitialization();
  await closing;
  assert.equal(closed, true);
  assert.equal(f.calls.filter((call) => call === 'repository.lock').length, 1);
});

test('close waits for a rejected queue-state initializer before locking the encrypted vault', async () => {
  let rejectInitialization;
  const f = fixture();
  f.options.queueStateApi.create = () => ({
    ready: new Promise((resolve, reject) => { rejectInitialization = reject; })
  });
  const context = api.create(f.options);
  const closing = context.close();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(f.calls.includes('repository.lock'), false);
  rejectInitialization(new Error('recovery failed'));
  await closing;
  assert.equal(f.calls.filter((call) => call === 'repository.lock').length, 1);
  await assert.rejects(context.ready, /recovery failed/);
});
