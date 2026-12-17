'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Factory = require('../../assets/js/storage/smp-simplex-worker-client-factory.js');

function dependencies(overrides) {
  const calls = { worker: [], client: [] };
  class FakeWorker {
    constructor(url, options) { calls.worker.push({ url, options }); }
  }
  class FakeMessageChannel {}
  const clientModule = {
    create(options) {
      calls.client.push(options);
      return Object.freeze({ contract: 'test-client' });
    }
  };
  const messagePortModule = { createClient() {} };
  const crypto = { randomUUID() { return 'request-id-12345678'; } };
  return {
    calls,
    options: Object.assign({
      Worker: FakeWorker,
      MessageChannel: FakeMessageChannel,
      clientModule,
      messagePortModule,
      crypto,
      workerUrl: '/wp-content/plugins/pfcc/assets/js/storage/smp-simplex-worker-entry.js',
      baseUrl: 'https://creator.example/chat/',
      secureContext: true
    }, overrides || {})
  };
}

test('creates a lazy same-origin dedicated worker client', () => {
  const fixture = dependencies();
  const createClient = Factory.create(fixture.options);
  assert.equal(fixture.calls.worker.length, 0);
  const client = createClient();
  assert.equal(client.contract, 'test-client');
  assert.equal(fixture.calls.client.length, 1);
  assert.equal(fixture.calls.worker.length, 0);

  const worker = fixture.calls.client[0].createWorker();
  assert.equal(worker instanceof Object, true);
  assert.deepEqual(fixture.calls.worker[0], {
    url: 'https://creator.example/wp-content/plugins/pfcc/assets/js/storage/smp-simplex-worker-entry.js',
    options: { type: 'classic', name: 'pfcc-simplex-vault' }
  });
  assert.equal(fixture.calls.client[0].MessageChannel, fixture.options.MessageChannel);
  assert.equal(fixture.calls.client[0].messagePortModule, fixture.options.messagePortModule);
});

test('rejects cross-origin worker URLs', () => {
  const fixture = dependencies({ workerUrl: 'https://evil.example/worker.js' });
  assert.throws(() => Factory.create(fixture.options), /same origin/);
});

test('rejects insecure non-loopback pages', () => {
  const fixture = dependencies({ baseUrl: 'http://creator.example/chat/' });
  assert.throws(() => Factory.create(fixture.options), /HTTPS or loopback/);
});

test('allows loopback HTTP for local development', () => {
  const fixture = dependencies({
    workerUrl: '/worker.js',
    baseUrl: 'http://localhost:8080/chat/'
  });
  assert.doesNotThrow(() => Factory.create(fixture.options));
});

test('rejects URL credentials, query strings and fragments', () => {
  for (const workerUrl of [
    'https://user:pass@creator.example/worker.js',
    'https://creator.example/worker.js?token=secret',
    'https://creator.example/worker.js#fragment'
  ]) {
    const fixture = dependencies({ workerUrl });
    assert.throws(() => Factory.create(fixture.options), /credentials, query parameters, or a fragment/);
  }
});

test('fails closed when secure context or native worker primitives are missing', () => {
  const insecure = dependencies({ secureContext: false });
  assert.throws(() => Factory.create(insecure.options), /secure browser context/);
  const noWorker = dependencies({ Worker: null });
  assert.throws(() => Factory.create(noWorker.options), /Native Worker and MessageChannel/);
  const noRpc = dependencies({ messagePortModule: null });
  assert.throws(() => Factory.create(noRpc.options), /MessagePort RPC module/);
});
