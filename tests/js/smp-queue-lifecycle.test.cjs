const test = require('node:test');
const assert = require('node:assert/strict');
const { QueueLifecycle } = require('../../assets/js/protocol/smp-queue-lifecycle.js');

test('enforces the ordered queue creation and subscription lifecycle', () => {
  const flow = new QueueLifecycle();
  assert.equal(flow.snapshot().state, 'idle');
  flow.startCreate();
  flow.awaitIds();
  const queueId = new Uint8Array([1, 2, 3]);
  const serverDhKey = new Uint8Array([4, 5, 6]);
  flow.acceptIds({ queueId, serverDhKey });
  flow.beginSubscribe();
  flow.markSubscribed();
  assert.equal(flow.snapshot().state, 'active');
  flow.end();
  assert.equal(flow.snapshot().state, 'ended');
});

test('rejects out-of-order protocol events and terminal-state reuse', () => {
  const flow = new QueueLifecycle();
  assert.throws(() => flow.awaitIds(), /Invalid SMP queue transition/);
  flow.startCreate();
  flow.awaitIds();
  flow.acceptIds({ queueId: new Uint8Array([1]), serverDhKey: new Uint8Array([2]) });
  assert.throws(() => flow.markSubscribed(), /Invalid SMP queue transition/);
  flow.beginSubscribe();
  flow.markSubscribed();
  flow.end();
  assert.throws(() => flow.startCreate(), /Invalid SMP queue transition/);
});

test('copies public queue metadata and returns defensive snapshots', () => {
  const flow = new QueueLifecycle();
  const queueId = new Uint8Array([1, 2]);
  const serverDhKey = new Uint8Array([3, 4]);
  flow.startCreate();
  flow.awaitIds();
  flow.acceptIds({ queueId, serverDhKey });
  queueId.fill(0);
  serverDhKey.fill(0);
  const first = flow.snapshot();
  assert.deepEqual(first.queueId, new Uint8Array([1, 2]));
  assert.deepEqual(first.serverDhKey, new Uint8Array([3, 4]));
  first.queueId.fill(0);
  assert.deepEqual(flow.snapshot().queueId, new Uint8Array([1, 2]));
});

test('requires non-empty binary IDS fields', () => {
  const flow = new QueueLifecycle();
  flow.startCreate();
  flow.awaitIds();
  assert.throws(() => flow.acceptIds({ queueId: new Uint8Array(0), serverDhKey: new Uint8Array([1]) }), /cannot be empty/);
  assert.throws(() => flow.acceptIds({ queueId: 'queue', serverDhKey: new Uint8Array([1]) }), /binary data/);
});

test('records a bounded failure code and isolates observer exceptions', () => {
  const events = [];
  const flow = new QueueLifecycle({ onChange: (s) => { events.push(s.state); if (s.state === 'failed') throw new Error('observer'); } });
  flow.startCreate();
  flow.awaitIds();
  flow.fail('AUTH');
  assert.equal(flow.snapshot().failureCode, 'AUTH');
  assert.deepEqual(events, ['creating', 'awaiting_ids', 'failed']);
  assert.throws(() => flow.fail('bad code'), /uppercase/);
});
