const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { inspect, requireVaultSupport } = require('../../assets/js/security/browser-capabilities.js');

function environment(overrides) {
  return {
    isSecureContext: true,
    crypto: webcrypto,
    indexedDB: { open() {} },
    navigator: { locks: { request() {} } },
    ...overrides
  };
}

test('reports full secure browser support', () => {
  const result = inspect(environment());
  assert.equal(result.vaultReady, true);
  assert.equal(result.ratchetCoordinationReady, true);
});

test('does not treat HTTP as a secure browser context', () => {
  const result = inspect(environment({ isSecureContext: false }));
  assert.equal(result.vaultReady, false);
  assert.throws(() => requireVaultSupport(environment({ isSecureContext: false })), /HTTPS/);
});

test('requires Web Crypto with digest, encrypt and secure random APIs', () => {
  const result = inspect(environment({ crypto: { subtle: { digest() {}, encrypt() {} }, getRandomValues() {} } }));
  assert.equal(result.webCrypto, false);
  assert.equal(result.vaultReady, false);
  assert.throws(() => requireVaultSupport(environment({ crypto: { subtle: { digest() {}, encrypt() {} }, getRandomValues() {} } })), /Web Crypto/);
  assert.throws(() => requireVaultSupport(environment({ crypto: null })), /Web Crypto/);
  assert.throws(() => requireVaultSupport(environment({ crypto: { subtle: { digest() {} }, getRandomValues() {} } })), /Web Crypto/);
});

test('requires IndexedDB for local vault persistence', () => {
  assert.equal(inspect(environment({ indexedDB: null })).vaultReady, false);
  assert.throws(() => requireVaultSupport(environment({ indexedDB: null })), /IndexedDB/);
});

test('marks missing Web Locks as unsafe for ratchet coordination without blocking vault use', () => {
  const result = inspect(environment({ navigator: {} }));
  assert.equal(result.vaultReady, true);
  assert.equal(result.ratchetCoordinationReady, false);
});

test('does not mutate the environment or capability result', () => {
  const env = environment();
  const result = inspect(env);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(typeof env.indexedDB.open, 'function');
});
