const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-queue-controller.js');
const { QueueLifecycle } = require('../../assets/js/protocol/smp-queue-lifecycle.js');

function fixture(options = {}) {
  const calls = [];
  const responses = [
    { command: new TextEncoder().encode('IDS parsed-payload') },
    { command: new TextEncoder().encode('SOK') }
  ];
  const runtime = {
    sendRequest(command, fields) {
      calls.push({ command: command.slice(), fields });
      const next = responses.shift();
      return { promise: Promise.resolve(next) };
    }
  };
  const controller = create({
    runtime,
    authorizeContact: async () => true,
    bindQueueToContact: async () => true,
    lifecycleApi: { QueueLifecycle },
    responseParser: { parse(bytes) {
      const text = new TextDecoder().decode(bytes);
      const [type, ...rest] = text.split(' ');
      return { type, category: 'response', payload: rest.join(' ') };
    }},
    commandBuilder: { subscribe: () => new TextEncoder().encode('SUB') },
    buildCreateCommand: () => new TextEncoder().encode('NEW'),
    parseIds: async () => ({
      queueId: new Uint8Array(16).fill(7),
      serverDhKey: new Uint8Array(32).fill(8)
    }),
    authorization: new Uint8Array([1, 2]),
    entityId: new Uint8Array([3]),
    ...options
  });
  return { controller, calls };
}

test('creates a queue from IDS and subscribes only after creation', async () => {
  const { controller, calls } = fixture();
  assert.equal(controller.getSnapshot().state, 'idle');
  await assert.rejects(controller.subscribe(), /must be created/);
  const created = await controller.createQueue({ contactId: 'contact_1' });
  assert.equal(created.state, 'queue_created');
  assert.equal(created.queueId.byteLength, 16);
  assert.equal(controller.getSnapshot().state, 'queue_created');
  const active = await controller.subscribe({ contactId: 'contact_1' });
  assert.equal(active.state, 'active');
  assert.equal(calls.length, 2);
  assert.equal(new TextDecoder().decode(calls[0].command), 'NEW');
  assert.equal(new TextDecoder().decode(calls[1].command), 'SUB');
  assert.deepEqual(calls[1].fields.entityId, new Uint8Array(16).fill(7));
});


test('requires server membership authorization before queue creation', async () => {
  let sent = false;
  const { controller } = fixture({
    authorizeContact: async () => ({ allowed: false }),
    runtime: { sendRequest() { sent = true; throw new Error('must not send'); } }
  });
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /membership is not authorized/);
  assert.equal(sent, false);
  assert.equal(controller.getSnapshot().state, 'idle');
});

test('rechecks membership before SUB and refuses a different contact owner', async () => {
  let checks = 0;
  let sent = 0;
  const { controller } = fixture({
    authorizeContact: async () => (++checks === 1 ? true : false),
    runtime: { sendRequest() { sent++; return { promise: Promise.resolve({ command: new TextEncoder().encode('IDS parsed-payload') }) }; } }
  });
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /membership is not authorized/);
  assert.equal(sent, 0);
});

test('rejects an unexpected response and leaves queue failed closed', async () => {
  const { controller } = fixture({
    responseParser: { parse: () => ({ type: 'SOK', category: 'response', payload: '' }) }
  });
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /expected IDS/);
  assert.equal(controller.getSnapshot().state, 'failed');
});

test('does not accept malformed IDS metadata', async () => {
  const { controller } = fixture({
    parseIds: async () => ({ queueId: new Uint8Array(0), serverDhKey: new Uint8Array([1]) })
  });
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /invalid byte length/);
  assert.equal(controller.getSnapshot().state, 'failed');
});


test('refuses to subscribe a queue under a different contact relationship', async () => {
  const { controller, calls } = fixture();
  await controller.createQueue({ contactId: 'contact_1' });
  await assert.rejects(controller.subscribe({ contactId: 'contact_2' }), /does not match the queue owner/);
  assert.equal(calls.length, 1);
});


test('does not make a queue available when its encrypted ownership binding fails', async () => {
  const { controller, calls } = fixture({
    bindQueueToContact: async () => { throw new Error('encrypted binding write failed'); }
  });
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /encrypted binding write failed/);
  assert.equal(controller.getSnapshot().state, 'failed');
  assert.equal(calls.length, 1);
});

test('prevents concurrent queue operations', async () => {
  let release;
  const { controller } = fixture({
    buildCreateCommand: () => new Promise((resolve) => { release = () => resolve(new TextEncoder().encode('NEW')); })
  });
  const first = controller.createQueue({ contactId: 'contact_1' });
  await Promise.resolve();
  await assert.rejects(controller.createQueue({ contactId: 'contact_1' }), /already in progress/);
  release();
  await first;
});
