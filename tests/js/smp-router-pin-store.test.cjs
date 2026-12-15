const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-router-pin-store.js');

function repo() {
  const rows = new Map();
  return {
    rows,
    async get(type, id) { return rows.has(type + '/' + id) ? rows.get(type + '/' + id) : null; },
    async put(type, id, value) { rows.set(type + '/' + id, structuredClone(value)); }
  };
}
const fp = 'ab'.repeat(32);

test('requires explicit out-of-band confirmation before first pin', async () => {
  const store = create({ repository: repo() });
  await assert.rejects(store.pin(fp, {}), /out-of-band/);
  const pin = await store.pin(fp, { outOfBandConfirmed: true });
  assert.equal(pin.fingerprint, fp);
  assert.equal(await store.assertMatches(fp), true);
});

test('does not silently replace an existing router fingerprint', async () => {
  const store = create({ repository: repo() });
  await store.pin(fp, { outOfBandConfirmed: true });
  await assert.rejects(store.pin('cd'.repeat(32), { outOfBandConfirmed: true }), /cannot be silently replaced/);
  assert.equal((await store.get()).fingerprint, fp);
});

test('fails closed when no pin exists or fingerprint changes', async () => {
  const store = create({ repository: repo() });
  await assert.rejects(store.assertMatches(fp), /No router fingerprint is pinned/);
  await store.pin(fp, { outOfBandConfirmed: true });
  await assert.rejects(store.assertMatches('cd'.repeat(32)), /does not match/);
});

test('validates fingerprint format and namespaces pins', async () => {
  const storage = repo();
  const one = create({ repository: storage, namespace: 'relay_a' });
  const two = create({ repository: storage, namespace: 'relay_b' });
  await assert.rejects(one.pin('invalid', { outOfBandConfirmed: true }), /64 hexadecimal/);
  await one.pin(fp, { outOfBandConfirmed: true });
  assert.equal(await two.get(), null);
});
