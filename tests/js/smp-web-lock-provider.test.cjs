const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { TextEncoder } = require('node:util');
const api = require('../../assets/js/storage/smp-web-lock-provider.js');

function makeLocks() {
  const held = new Set();
  const names = [];
  return {
    held,
    names,
    async request(name, options, callback) {
      names.push(name);
      assert.equal(options.mode, 'exclusive');
      assert.equal(options.ifAvailable, true);
      if (held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({ name }); }
      finally { held.delete(name); }
    }
  };
}

test('runs an async operation under an exclusive cross-tab lock', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  let release;
  let startedResolve;
  const gate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { startedResolve = resolve; });
  const first = provider.withLock('simplex-agent-vault-ratchet', async () => {
    startedResolve();
    await gate;
    return 'committed';
  });
  await started;
  await assert.rejects(
    provider.withLock('simplex-agent-vault-ratchet', async () => 'must-not-run'),
    /busy in another tab/
  );
  release();
  assert.equal(await first, 'committed');
  assert.equal(locks.held.size, 0);
});

test('hashes resource names so raw namespace identifiers are not exposed to Web Locks', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  const name = await provider.lockName('simplex-agent-vault-private-namespace');
  assert.match(name, /^pfcc-simplex-vault-v1-[a-f0-9]{64}$/);
  assert.equal(name.includes('private-namespace'), false);
});

test('fails closed if Web Locks are unavailable', () => {
  assert.throws(() => api.create({ locks: null, crypto: webcrypto, TextEncoder }), /Web Locks are required/);
});

test('rejects invalid resource names and callbacks before requesting a lock', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  await assert.rejects(provider.withLock('../private', async () => true), /Invalid resource identifier/);
  await assert.rejects(provider.withLock('valid-resource', null), /callback/);
  assert.equal(locks.names.length, 0);
});

test('does not invoke the operation when the lock is unavailable', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  const name = await provider.lockName('resource');
  locks.held.add(name);
  let invoked = false;
  await assert.rejects(provider.withLock('resource', async () => { invoked = true; }), /busy in another tab/);
  assert.equal(invoked, false);
});

test('captures the Web Locks request capability at construction', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  locks.request = async () => { throw new Error('replacement request must not run'); };
  assert.equal(await provider.withLock('captured', async () => 42), 42);
});


test('acquires a lifetime lease and keeps the resource locked until release', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  const lease = await provider.acquire('simplex-sqlcipher-opfs-sahpool-v1');
  assert.equal(typeof lease.release, 'function');
  assert.equal(locks.held.size, 1);
  await assert.rejects(
    provider.withLock('simplex-sqlcipher-opfs-sahpool-v1', async () => true),
    /busy in another tab/
  );
  await lease.release();
  assert.equal(locks.held.size, 0);
});

test('rejects a lifetime lease when another tab owns the resource', async () => {
  const locks = makeLocks();
  const provider = api.create({ locks, crypto: webcrypto, TextEncoder });
  const name = await provider.lockName('simplex-sqlcipher-opfs-sahpool-v1');
  locks.held.add(name);
  await assert.rejects(provider.acquire('simplex-sqlcipher-opfs-sahpool-v1'), /busy in another tab/);
  assert.equal(locks.held.has(name), true);
});
