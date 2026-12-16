'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const verifier = require('../../assets/js/storage/smp-sqlcipher-fixture-verifier.js');

function fixtureHarness(options = {}) {
  const expectedKey = new Uint8Array(32).fill(0x31);
  const state = { sql: [], cleanupCalls: 0, closed: 0, filename: null };
  return {
    state,
    api: {
      scope: {},
      crypto: webcrypto,
      async createDatabase(input) {
        state.filename = input.filename;
        state.sql = [];
        const key = new Uint8Array(input.keyBytes);
        return {
          exec(sql) { state.sql.push(sql); },
          close() { state.closed++; }
        };
      },
      async openDatabase(input) {
        const supplied = new Uint8Array(input.keyBytes);
        const matches = supplied.every((value, index) => value === expectedKey[index]);
        return {
          selectValue() {
            if (!matches) throw new Error('SQLITE_NOTADB');
            return 'pfcc-sqlcipher-fixture-secret-7d9a1f3c';
          },
          close() { state.closed++; }
        };
      },
      async readPersistedFiles() {
        return [options.plaintext
          ? new TextEncoder().encode('SQLite format 3 plaintext fixture')
          : new Uint8Array([0x91, 0x02, 0x7f, 0x44, 0xa0, 0x11])];
      },
      async cleanup() {
        state.cleanupCalls++;
        return { removed: ['fixture.db'] };
      }
    },
    expectedKey
  };
}

test('SQLCipher fixture verifier exercises create, ciphertext, wrong key, reopen and cleanup', async () => {
  const harness = fixtureHarness();
  // Make the fixture's correct key match the deterministic test key by intercepting random generation.
  const deterministicCrypto = {
    getRandomValues(target) {
      target.fill(target.byteLength === 16 ? 0x42 : 0x31);
      return target;
    }
  };
  const result = await verifier.run({
    ...harness.api,
    crypto: deterministicCrypto
  });
  assert.equal(result.passed, true);
  assert.deepEqual(result.checks, {
    databaseCreatedAndClosed: true,
    ciphertextHasNoPlaintextMarker: true,
    wrongKeyRejected: true,
    correctKeyReopened: true,
    persistedFixtureCleaned: true
  });
  assert.equal(harness.state.closed, 3);
  assert.ok(harness.state.cleanupCalls >= 2);
  assert.match(harness.state.filename, /^\/pfcc-simplex-fixtures\/fixture-[a-f0-9]{32}\.db$/);
});

test('SQLCipher fixture verifier fails if persisted bytes expose SQLite or fixture plaintext', async () => {
  const harness = fixtureHarness({ plaintext: true });
  const deterministicCrypto = {
    getRandomValues(target) {
      target.fill(target.byteLength === 16 ? 0x42 : 0x31);
      return target;
    }
  };
  await assert.rejects(
    verifier.run({ ...harness.api, crypto: deterministicCrypto }),
    /plaintext SQLite file header/
  );
  assert.ok(harness.state.cleanupCalls >= 1);
});

test('SQLCipher fixture verifier rejects missing worker Web Crypto', async () => {
  const harness = fixtureHarness();
  await assert.rejects(
    verifier.run({ ...harness.api, crypto: {} }),
    /Web Crypto random generator/
  );
});
