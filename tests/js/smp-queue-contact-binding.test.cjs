'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Binding = require('../../assets/js/protocol/smp-queue-contact-binding.js');

function fixture() {
  const records = new Map();
  const repository = {
    async get(type, id) { return records.get(type + '/' + id) || null; },
    async put(type, id, value) { records.set(type + '/' + id, structuredClone(value)); }
  };
  const lockManager = { run: async (_key, fn) => fn() };
  return { store: Binding.create({ repository, lockManager }), records };
}
const qid = () => new Uint8Array(16).fill(7);

test('persists and resolves queue ownership in the encrypted repository', async () => {
  const f = fixture();
  const result = await f.store.bind(qid(), 'contact_42');
  assert.equal(result.contactId, 'contact_42');
  assert.equal(await f.store.resolve(qid()), 'contact_42');
  const record = Array.from(f.records.values())[0];
  assert.equal(record.state, 'active');
  assert.equal(record.queueId, '07'.repeat(16));
});

test('refuses to rebind an SMP queue to another contact', async () => {
  const f = fixture();
  await f.store.bind(qid(), 'contact_42');
  await assert.rejects(f.store.bind(qid(), 'contact_99'), /different contact/);
});

test('revoked queue binding cannot be resolved or reactivated', async () => {
  const f = fixture();
  await f.store.bind(qid(), 'contact_42');
  assert.equal(await f.store.revoke(qid(), 'contact_42'), true);
  assert.equal(await f.store.resolve(qid()), null);
  await assert.rejects(f.store.bind(qid(), 'contact_42'), /revoked/);
});

test('unknown queue bindings resolve to null and malformed IDs are rejected', async () => {
  const f = fixture();
  assert.equal(await f.store.resolve(qid()), null);
  await assert.rejects(f.store.bind(new Uint8Array(8), 'contact_42'), /16–24 byte/);
  await assert.rejects(f.store.bind(qid(), '../invalid'), /local contact ID/);
});

test('refuses malformed persisted binding records', async () => {
  const f = fixture();
  f.records.set('queue/smp-queue-contact-binding-' + '07'.repeat(16), {
    version: 2, queueId: '07'.repeat(16), contactId: 'contact_42', state: 'active'
  });
  assert.equal(await f.store.resolve(qid()), null);
  await assert.rejects(f.store.bind(qid(), 'contact_42'), /invalid/);
});
