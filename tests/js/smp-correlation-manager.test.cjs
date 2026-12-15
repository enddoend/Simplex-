const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const managerFactory = require('../../assets/js/protocol/smp-correlation-manager.js');

function make(options) {
  return managerFactory.create({ crypto: webcrypto, ...options });
}

test('allocates unique cryptographically random 24-byte correlation IDs', () => {
  const manager = make();
  const first = manager.request();
  const second = manager.request();
  assert.equal(first.correlationId.byteLength, 24);
  assert.equal(second.correlationId.byteLength, 24);
  assert.notDeepEqual(first.correlationId, second.correlationId);
  first.cancel();
  second.cancel();
  return Promise.all([
    assert.rejects(first.promise, /cancelled/),
    assert.rejects(second.promise, /cancelled/)
  ]);
});

test('resolves only the matching outstanding request', async () => {
  const manager = make();
  const request = manager.request();
  assert.equal(manager.pendingCount, 1);
  assert.equal(manager.resolve(request.correlationId, { type: 'PONG' }), true);
  assert.deepEqual(await request.promise, { type: 'PONG' });
  assert.equal(manager.pendingCount, 0);
  assert.equal(manager.resolve(request.correlationId, {}), false);
});

test('rejects a matching request and leaves other requests pending', async () => {
  const manager = make();
  const one = manager.request();
  const two = manager.request();
  assert.equal(manager.reject(one.correlationId, new Error('router rejected')), true);
  await assert.rejects(one.promise, /router rejected/);
  assert.equal(manager.pendingCount, 1);
  assert.equal(manager.resolve(two.correlationId, 'ok'), true);
  assert.equal(await two.promise, 'ok');
});

test('enforces a bounded number of outstanding requests', async () => {
  const manager = make({ maxPending: 1 });
  const first = manager.request();
  assert.throws(() => manager.request(), /Too many outstanding/);
  first.cancel();
  await assert.rejects(first.promise, /cancelled/);
});

test('times out and removes an unanswered request', async () => {
  let timeoutObserved = false;
  const manager = make({ timeoutMs: 10, onTimeout: () => { timeoutObserved = true; } });
  const request = manager.request();
  await assert.rejects(request.promise, /timed out/);
  assert.equal(timeoutObserved, true);
  assert.equal(manager.pendingCount, 0);
  assert.equal(manager.resolve(request.correlationId, 'late'), false);
});

test('cancels an individual request and makes later responses harmless', async () => {
  const manager = make();
  const request = manager.request();
  assert.equal(request.cancel('caller stopped waiting'), true);
  await assert.rejects(request.promise, /caller stopped waiting/);
  assert.equal(manager.resolve(request.correlationId, 'late'), false);
  assert.equal(manager.pendingCount, 0);
});

test('closing rejects every outstanding request and prevents new ones', async () => {
  const manager = make();
  const one = manager.request();
  const two = manager.request();
  manager.close('socket closed');
  await Promise.all([
    assert.rejects(one.promise, /socket closed/),
    assert.rejects(two.promise, /socket closed/)
  ]);
  assert.equal(manager.pendingCount, 0);
  assert.equal(manager.isClosed, true);
  assert.throws(() => manager.request(), /closed/);
  manager.close();
});

test('validates supplied correlation IDs strictly', () => {
  const manager = make();
  assert.throws(() => manager.resolve(new Uint8Array(23), null), /exactly 24/);
  assert.throws(() => manager.reject('id', new Error('bad')), /binary data/);
  manager.close();
});

test('copies the exposed correlation ID so callers cannot mutate the pending key', async () => {
  const manager = make();
  const request = manager.request();
  const original = request.correlationId.slice();
  request.correlationId.fill(0);
  assert.equal(manager.resolve(original, 'done'), true);
  assert.equal(await request.promise, 'done');
});

test('requires secure randomness and validates configuration bounds', () => {
  assert.throws(() => managerFactory.create({ crypto: {} }), /secure random/);
  assert.throws(() => make({ timeoutMs: 0 }), /between 1 and 120000/);
  assert.throws(() => make({ timeoutMs: 120001 }), /between 1 and 120000/);
  assert.throws(() => make({ maxPending: 0 }), /between 1 and 4096/);
});


test('exposes live pending state and clears it after settlement', async () => {
  const manager = make();
  const request = manager.request();
  assert.equal(request.isPending, true);
  assert.equal(manager.resolve(request.correlationId, 'response'), true);
  assert.equal(request.isPending, false);
  assert.equal(await request.promise, 'response');
});


test('does not resolve a correlated response bound to a different entity ID', async () => {
  const manager = make();
  const expectedEntityId = new Uint8Array(16).fill(0x11);
  const wrongEntityId = new Uint8Array(16).fill(0x22);
  const request = manager.request({ entityId: expectedEntityId });
  expectedEntityId.fill(0);
  assert.equal(manager.resolve(request.correlationId, {
    entityId: wrongEntityId,
    command: new TextEncoder().encode('OK')
  }), false);
  assert.equal(request.isPending, true);
  assert.equal(manager.pendingCount, 1);
  assert.equal(manager.resolve(request.correlationId, {
    entityId: new Uint8Array(16).fill(0x11),
    command: new TextEncoder().encode('OK')
  }), true);
  assert.equal((await request.promise).entityId[0], 0x11);
});

test('keeps an entity-bound request pending when a response omits its entity ID', async () => {
  const manager = make();
  const request = manager.request({ entityId: new Uint8Array(16).fill(0x33) });
  assert.equal(manager.resolve(request.correlationId, { command: new TextEncoder().encode('OK') }), false);
  assert.equal(request.isPending, true);
  request.cancel('test cleanup');
  await assert.rejects(request.promise, /test cleanup/);
});


test('does not invoke an accessor when checking a response entity binding', async () => {
  const manager = make();
  const request = manager.request({ entityId: new Uint8Array(16).fill(0x44) });
  let invoked = false;
  const response = {};
  Object.defineProperty(response, 'entityId', {
    enumerable: true,
    get() { invoked = true; throw new Error('untrusted getter'); }
  });
  assert.equal(manager.resolve(request.correlationId, response), false);
  assert.equal(invoked, false);
  assert.equal(request.isPending, true);
  request.cancel('test cleanup');
  await assert.rejects(request.promise, /test cleanup/);
});

test('does not accept inherited entity IDs for an entity-bound response', async () => {
  const manager = make();
  const request = manager.request({ entityId: new Uint8Array(16).fill(0x55) });
  const response = Object.create({ entityId: new Uint8Array(16).fill(0x55) });
  assert.equal(manager.resolve(request.correlationId, response), false);
  assert.equal(request.isPending, true);
  request.cancel('test cleanup');
  await assert.rejects(request.promise, /test cleanup/);
});
