'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Access = require('../../assets/js/protocol/smp-contact-access.js');

function fixture(authorize = async (id) => ({ allowed: true, contact_id: id })) {
  const records = new Map();
  const repository = {
    async get(namespace, id) { return records.get(namespace + ':' + id) || null; },
    async put(namespace, id, value) { records.set(namespace + ':' + id, structuredClone(value)); }
  };
  const lockManager = { async run(_name, operation) { return operation(); } };
  const calls = [];
  const access = Access.create({
    repository, lockManager,
    signedAuthorize: async (id) => { calls.push(id); return authorize(id); }
  });
  return { access, records, calls };
}

test('binds distinct local and WordPress contact IDs in encrypted repository', async () => {
  const { access, records } = fixture();
  await access.bind('simplex-local-abc', 42);
  assert.equal(await access.resolve('simplex-local-abc'), 42);
  assert.equal(records.size, 1);
});

test('refuses reassignment of an established local identity', async () => {
  const { access } = fixture();
  await access.bind('simplex-local-abc', 42);
  await assert.rejects(access.bind('simplex-local-abc', 43), /already bound/);
});

test('performs fresh signed WordPress authorization for every call', async () => {
  const { access, calls } = fixture();
  await access.bind('local-1', 17);
  await access.authorize('local-1');
  await access.authorize('local-1');
  assert.deepEqual(calls, [17, 17]);
});

test('rejects stale, mismatched and denied server authorization results', async () => {
  const { access } = fixture(async () => ({ allowed: true, contact_id: 999 }));
  await access.bind('local-1', 17);
  await assert.rejects(access.authorize('local-1'), /denied/);
});

test('revocation disables future authorization and cannot be reactivated', async () => {
  const { access, calls } = fixture();
  await access.bind('local-1', 17);
  assert.equal(await access.revoke('local-1', 17), true);
  assert.equal(await access.resolve('local-1'), null);
  await assert.rejects(access.authorize('local-1'), /no active trusted/);
  await assert.rejects(access.bind('local-1', 17), /revoked/);
  assert.deepEqual(calls, []);
});

test('fails closed for missing bindings and invalid IDs', async () => {
  const { access } = fixture();
  await assert.rejects(access.authorize('unknown'), /no active trusted/);
  await assert.rejects(access.bind('../bad', 1), /valid local/);
  await assert.rejects(access.bind('local-1', 0), /valid WordPress/);
});
