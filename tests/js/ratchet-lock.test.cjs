const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { RatchetLock } = require('../../assets/js/protocol/ratchet-lock.js');

function makeLocks() {
  const held = new Set();
  return {
    held,
    async request(name, options, callback) {
      assert.equal(options.mode, 'exclusive');
      assert.equal(options.ifAvailable, true);
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({ name }); }
      finally { held.delete(name); }
    }
  };
}

test('holds an exclusive contact lock for the full async operation', async () => {
  const locks = makeLocks();
  const manager = new RatchetLock({ locks, crypto: webcrypto });
  let release;
  let signalStarted;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { signalStarted = resolve; });
  const first = manager.run('contact-private-id', async () => {
    signalStarted();
    await gate;
    return 'committed';
  });
  // Wait until the first callback has definitely acquired the browser lock.
  await started;
  await assert.rejects(manager.run('contact-private-id', async () => 'should-not-run'), /active in another tab/);
  release();
  assert.equal(await first, 'committed');
  assert.equal(locks.held.size, 0);
});

test('uses a hashed lock name rather than the contact identifier', async () => {
  const manager = new RatchetLock({ locks: makeLocks(), crypto: webcrypto });
  const name = await manager.lockName('private-contact-123');
  assert.match(name, /^pfcc-ratchet-[a-f0-9]{64}$/);
  assert.equal(name.includes('private-contact-123'), false);
});

test('fails closed when Web Locks are unavailable', async () => {
  const manager = new RatchetLock({ locks: null, crypto: webcrypto });
  await assert.rejects(manager.run('contact-a', async () => true), /Web Locks/);
});

test('rejects invalid identifiers and callbacks', async () => {
  const manager = new RatchetLock({ locks: makeLocks(), crypto: webcrypto });
  await assert.rejects(manager.run('../contact', async () => true), /Invalid contact identifier/);
  await assert.rejects(manager.run('contact-a', null), /callback/);
});
