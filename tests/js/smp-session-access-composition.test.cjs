'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Composition = require('../../assets/js/protocol/smp-session-access-composition.js');

function fixture() {
  const calls = [];
  const contactAccess = {
    async authorize(id) { calls.push(['authorize', id]); return { allowed: true, wordpressContactId: 31 }; },
    async bind(id, wpId) { calls.push(['contact-bind', id, wpId]); return true; },
    async revoke(id, wpId) { calls.push(['contact-revoke', id, wpId]); return true; }
  };
  const queueBindings = {
    async bind(queue, id) { calls.push(['queue-bind', queue, id]); return true; },
    async resolve(queue) { calls.push(['queue-resolve', queue]); return 'local-contact-1'; },
    async revoke(queue, id) { calls.push(['queue-revoke', queue, id]); return true; }
  };
  return { composition: Composition.create({ contactAccess, queueBindings }), calls };
}

test('injects one shared membership authorizer into queue and message processors', async () => {
  const { composition } = fixture();
  const base = { runtime: {}, repository: {} };
  const queue = composition.queueControllerOptions(base);
  const inbound = composition.inboundProcessorOptions(base);
  const outbound = composition.outboundProcessorOptions(base);
  assert.equal(queue.runtime, base.runtime);
  assert.equal(typeof queue.authorizeContact, 'function');
  assert.equal(typeof queue.bindQueueToContact, 'function');
  assert.equal(typeof inbound.authorizeContact, 'function');
  assert.equal(typeof outbound.authorizeContact, 'function');
  assert.equal(inbound.authorizeContact, outbound.authorizeContact);
});

test('injects queue-to-contact resolution and the same membership guard for inbound notifications', async () => {
  const { composition } = fixture();
  const configured = composition.inboundNotificationOptions({ parser: {} });
  assert.equal(configured.parser !== undefined, true);
  assert.equal(await configured.resolveContactForQueue(new Uint8Array([1])), 'local-contact-1');
  const decision = await configured.authorizeContact('local-contact-1');
  assert.equal(decision.allowed, true);
});

test('delegates queue binding and revocation without conflating ID namespaces', async () => {
  const { composition, calls } = fixture();
  await composition.bindQueueToContact(new Uint8Array([2]), 'local-contact-1');
  await composition.revokeContact('local-contact-1', 31);
  await composition.revokeQueue(new Uint8Array([2]), 'local-contact-1');
  assert.deepEqual(calls, [
    ['queue-bind', new Uint8Array([2]), 'local-contact-1'],
    ['contact-revoke', 'local-contact-1', 31],
    ['queue-revoke', new Uint8Array([2]), 'local-contact-1']
  ]);
});

test('requires encrypted contact and queue binding components', () => {
  assert.throws(() => Composition.create({}), /local-to-WordPress/);
  assert.throws(() => Composition.create({ contactAccess: { authorize() {}, bind() {}, revoke() {} } }), /queue-to-contact/);
});
