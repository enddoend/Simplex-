'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Coordinator = require('../../assets/js/security/smp-session-coordinator.js');

function harness(options) {
  const calls = [];
  const clients = [];
  const guards = [];
  const lifecycles = [];
  const settings = options || {};
  const coordinator = Coordinator.create({
    accountId: 73,
    idleMs: 5000,
    authorize: async (contactId) => {
      calls.push(['authorize', contactId]);
      return { allowed: true, contact_id: contactId };
    },
    createWorkerClient() {
      const client = {
        async unlock(passphrase) {
          calls.push(['worker-unlock', passphrase]);
          if (settings.failUnlock) throw new Error('fixture unlock failure');
        },
        async append(value) { calls.push(['append', value]); return 'appended'; },
        async appendMany(values) { calls.push(['appendMany', values]); return values.length; },
        async get(conversation, message) { calls.push(['get', conversation, message]); return { conversation, message }; },
        async listConversation(conversation, query) { calls.push(['list', conversation, query]); return []; },
        async remove(conversation, message) { calls.push(['remove', conversation, message]); return true; },
        async close() { calls.push(['worker-close']); }
      };
      clients.push(client);
      return client;
    },
    createAccessGuard({ authorize }) {
      let closed = false;
      const guard = {
        async run(contactId, operation) {
          if (closed) throw new Error('guard closed');
          const decision = await authorize(contactId);
          if (closed) throw new Error('guard closed');
          if (!decision || decision.allowed !== true || Number(decision.contact_id) !== Number(contactId)) {
            throw new Error('server denied contact');
          }
          return operation({ contactId, signal: new AbortController().signal });
        },
        close() { closed = true; calls.push(['guard-close']); }
      };
      guards.push(guard);
      return guard;
    },
    createVaultLifecycle(config) {
      let locked = true;
      const lifecycle = {
        start() {
          calls.push(['lifecycle-start']);
          if (settings.failLifecycleStart) throw new Error('fixture lifecycle startup failure');
          return lifecycle;
        },
        unlock() { locked = false; calls.push(['lifecycle-unlock']); return lifecycle; },
        lock(reason) {
          if (!locked) {
            locked = true;
            calls.push(['lifecycle-lock', reason]);
            config.onLock(reason);
          }
          return !locked;
        },
        destroy() {
          if (!locked) {
            locked = true;
            config.onLock('destroyed');
          }
          calls.push(['lifecycle-destroy']);
        },
        isLocked() { return locked; },
        triggerLock(reason) {
          if (!locked) {
            locked = true;
            config.onLock(reason);
          }
        }
      };
      lifecycles.push(lifecycle);
      return lifecycle;
    }
  });
  return { coordinator, calls, clients, guards, lifecycles };
}

test('requires vault unlock before any contact operation', async () => {
  const h = harness();
  await assert.rejects(h.coordinator.run(12, 'get', 'c', 'm'), /Unlock/);
  assert.equal(h.calls.length, 0);
});

test('unlocks worker and lifecycle, then authorizes each contact operation server-side', async () => {
  const h = harness();
  await h.coordinator.unlock('correct horse battery staple');
  assert.equal(h.coordinator.state, 'unlocked');
  assert.deepEqual(await h.coordinator.run(12, 'get', 'conversation-a', 'message-b'), {
    conversation: 'conversation-a', message: 'message-b'
  });
  assert.deepEqual(await h.coordinator.run(19, 'append', { body: 'ciphertext' }), 'appended');
  assert.deepEqual(h.calls.filter((call) => call[0] === 'authorize'), [
    ['authorize', 12], ['authorize', 19]
  ]);
  await assert.rejects(h.coordinator.run(12, 'connect', {}), /Unsupported/);
  await h.coordinator.close();
  assert.equal(h.coordinator.state, 'closed');
  assert.equal(h.calls.filter((call) => call[0] === 'worker-close').length, 1);
});

test('idle or cross-tab vault lock closes the worker and invalidates the access guard', async () => {
  const h = harness();
  await h.coordinator.unlock('correct horse battery staple');
  h.lifecycles[0].triggerLock('idle-timeout');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.coordinator.state, 'locked');
  assert.equal(h.calls.filter((call) => call[0] === 'worker-close').length, 1);
  assert.equal(h.calls.filter((call) => call[0] === 'lifecycle-destroy').length, 1);
  await assert.rejects(h.coordinator.run(12, 'get', 'c', 'm'), /Unlock/);
});

test('manual lock permits a fresh worker session without reusing prior worker state', async () => {
  const h = harness();
  await h.coordinator.unlock('correct horse battery staple');
  assert.equal(await h.coordinator.lock('manual'), true);
  assert.equal(h.coordinator.state, 'locked');
  assert.equal(h.calls.filter((call) => call[0] === 'lifecycle-destroy').length, 1);
  await h.coordinator.unlock('correct horse battery staple');
  assert.equal(h.clients.length, 2);
  assert.equal(h.coordinator.state, 'unlocked');
  await h.coordinator.close();
});

test('failed worker unlock tears down the worker and leaves the coordinator locked', async () => {
  const h = harness({ failUnlock: true });
  await assert.rejects(h.coordinator.unlock('correct horse battery staple'), /fixture unlock failure/);
  assert.equal(h.coordinator.state, 'locked');
  assert.equal(h.calls.filter((call) => call[0] === 'worker-close').length, 1);
});

test('validates account scope and passphrase before constructing runtime modules', async () => {
  assert.throws(() => Coordinator.create({
    accountId: 'all',
    createWorkerClient() {}, createAccessGuard() {}, createVaultLifecycle() {}, authorize() {}
  }), /account ID/);
  const h = harness();
  await assert.rejects(h.coordinator.unlock('short'), /12 to 4096/);
  assert.equal(h.clients.length, 0);
});

test('failed lifecycle startup closes the newly created worker client', async () => {
  const h = harness({ failLifecycleStart: true });
  await assert.rejects(h.coordinator.unlock('correct horse battery staple'), /fixture lifecycle startup failure/);
  assert.equal(h.coordinator.state, 'locked');
  assert.equal(h.calls.filter((call) => call[0] === 'worker-close').length, 1);
});
