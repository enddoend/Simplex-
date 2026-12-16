const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../../assets/js/storage/smp-sqlcipher-sahpool-admission.js');

function setup(overrides = {}) {
  class FileHandle { createSyncAccessHandle() {} }
  const args = {
    scope: {},
    secureContext: true,
    crypto: { subtle: { digest() {} } },
    storage: { getDirectory() {} },
    FileSystemFileHandle: FileHandle,
    lockProvider: { acquire() {} },
    sqlite3: { installOpfsSAHPoolVfs() {} }
  };
  return { ...args, ...overrides };
}

test('admits a dedicated worker only when all required capabilities are present', () => {
  const result = api.inspect(setup());
  assert.equal(result.admitted, true);
  assert.deepEqual(result.failures, []);
  assert.equal(result.assurance, 'capability-presence-only-not-runtime-or-cryptographic-verification');
  assert.equal(result.productionReady, false);
});

test('reports all missing capabilities together without invoking them', () => {
  let invoked = false;
  const result = api.inspect(setup({
    secureContext: false,
    crypto: {},
    storage: {},
    FileSystemFileHandle: class {},
    lockProvider: {},
    sqlite3: {}
  }));
  assert.equal(result.admitted, false);
  assert.deepEqual(result.failures, [
    'secure-context-required',
    'web-crypto-unavailable',
    'opfs-unavailable',
    'opfs-sync-access-handle-unavailable',
    'web-locks-lifetime-lease-unavailable',
    'sqlcipher-sahpool-installer-unavailable'
  ]);
  assert.equal(invoked, false);
});

test('rejects a window context even when all injected APIs exist', () => {
  const args = setup({ scope: { document: {} } });
  const result = api.inspect(args);
  assert.equal(result.admitted, false);
  assert.deepEqual(result.failures, ['dedicated-worker-only']);
});

test('does not invoke getter-backed cryptographic or storage capabilities', () => {
  let cryptoGetterCalled = false;
  let storageGetterCalled = false;
  const cryptoProvider = {};
  Object.defineProperty(cryptoProvider, 'subtle', {
    get() { cryptoGetterCalled = true; return { digest() {} }; }
  });
  const storage = {};
  Object.defineProperty(storage, 'getDirectory', {
    get() { storageGetterCalled = true; return () => {}; }
  });
  const result = api.inspect(setup({ crypto: cryptoProvider, storage }));
  assert.equal(result.admitted, false);
  assert.equal(cryptoGetterCalled, false);
  assert.equal(storageGetterCalled, false);
  assert.ok(result.failures.includes('web-crypto-unavailable'));
  assert.ok(result.failures.includes('opfs-unavailable'));
});

test('rejects accessor-backed SQLCipher installer without invoking it', () => {
  let called = false;
  const sqlite3 = {};
  Object.defineProperty(sqlite3, 'installOpfsSAHPoolVfs', {
    get() { called = true; return () => {}; }
  });
  const result = api.inspect(setup({ sqlite3 }));
  assert.equal(result.admitted, false);
  assert.ok(result.failures.includes('sqlcipher-sahpool-installer-unavailable'));
  assert.equal(called, false);
});

test('returns immutable admission evidence', () => {
  const result = api.inspect(setup({ secureContext: false }));
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.failures), true);
  assert.equal(Object.isFrozen(result.requirements), true);
  assert.throws(() => result.failures.push('forged'), TypeError);
});

test('reports every omitted capability instead of aborting at the first missing input', () => {
  const result = api.inspect({ scope: {} });
  assert.equal(result.admitted, false);
  assert.deepEqual(result.failures, [
    'secure-context-required',
    'web-crypto-unavailable',
    'opfs-unavailable',
    'opfs-sync-access-handle-unavailable',
    'web-locks-lifetime-lease-unavailable',
    'sqlcipher-sahpool-installer-unavailable'
  ]);
});

test('treats omitted secure-context assertion as a failed requirement', () => {
  const args = setup();
  delete args.secureContext;
  const result = api.inspect(args);
  assert.equal(result.admitted, false);
  assert.ok(result.failures.includes('secure-context-required'));
});

test('supports the native prototype accessor shape used by browser Crypto.subtle', () => {
  const subtle = { digest() {} };
  const cryptoPrototype = Object.create(Object.prototype);
  Object.defineProperty(cryptoPrototype, 'subtle', {
    configurable: true,
    get() { return subtle; }
  });
  const cryptoProvider = Object.create(cryptoPrototype);
  const result = api.inspect(setup({ crypto: cryptoProvider }));
  assert.equal(result.admitted, true);
  assert.deepEqual(result.failures, []);
});
