const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../../assets/js/storage/smp-agent-sqlite-profile.js');

const REVISION = '30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2';

function fixture(overrides = {}) {
  return {
    contract: api.contract,
    upstreamRevision: REVISION,
    sourceModule: 'Simplex.Messaging.Agent.Store.SQLite',
    sqliteVersion: '3.46.1',
    cipherVersion: '4.7.0',
    vfsName: 'pfcc-opfs-v1',
    pragmas: { ...api.requiredPragmas },
    compileOptions: ['SQLITE_HAS_CODEC', 'THREADSAFE=1'],
    customFunctions: [{ name: 'simplex_xor_md5_combine', arity: 2 }],
    capabilities: Object.fromEntries(api.requiredCapabilities.map((name) => [name, true])),
    ...overrides
  };
}

test('admits a complete profile matching the pinned SimpleX storage revision', () => {
  const result = api.create(fixture(), REVISION);
  assert.equal(result.vfsName, 'pfcc-opfs-v1');
  assert.equal(result.pragmas.foreign_keys, 1);
  assert.equal(result.assurance, 'runtime-profile-claims-not-independently-verified');
});

test('rejects an upstream revision mismatch', () => {
  assert.throws(() => api.create(fixture(), '40d3edf0e272c2da0af64f83dce9b7d53a5f1eb2'), /pinned SimpleX upstream revision/);
});

test('rejects a different Agent storage module', () => {
  assert.throws(() => api.create(fixture({ sourceModule: 'Other.Store' }), REVISION), /expected SimpleX Agent store module/);
});

test('rejects plain SQLite without SQLCipher codec support', () => {
  assert.throws(() => api.create(fixture({ compileOptions: ['THREADSAFE=1'] }), REVISION), /SQLITE_HAS_CODEC/);
});

test('rejects a missing SimpleX custom SQL function', () => {
  assert.throws(() => api.create(fixture({ customFunctions: [] }), REVISION), /simplex_xor_md5_combine/);
});

test('rejects a wrong custom SQL function arity', () => {
  assert.throws(() => api.create(fixture({ customFunctions: [{ name: 'simplex_xor_md5_combine', arity: 1 }] }), REVISION), /simplex_xor_md5_combine/);
});

test('rejects mismatched upstream SQLite pragmas', () => {
  assert.throws(() => api.create(fixture({ pragmas: { ...api.requiredPragmas, secure_delete: 0 } }), REVISION), /secure_delete/);
});

test('rejects missing and extra pragma keys', () => {
  const missing = { ...api.requiredPragmas };
  delete missing.busy_timeout;
  assert.throws(() => api.create(fixture({ pragmas: missing }), REVISION), /exactly the required fields/);
  assert.throws(() => api.create(fixture({ pragmas: { ...api.requiredPragmas, journal_mode: 'wal' } }), REVISION), /exactly the required fields/);
});

test('rejects a capability that is not explicitly asserted true', () => {
  const capabilities = Object.fromEntries(api.requiredCapabilities.map((name) => [name, true]));
  capabilities.crashRecovery = false;
  assert.throws(() => api.create(fixture({ capabilities }), REVISION), /crashRecovery/);
});

test('rejects accessor-backed metadata without invoking getters', () => {
  const profile = fixture();
  let invoked = false;
  Object.defineProperty(profile, 'cipherVersion', { get() { invoked = true; return '4.7.0'; } });
  assert.throws(() => api.create(profile, REVISION), /own data property/);
  assert.equal(invoked, false);
});

test('rejects sparse compile option arrays', () => {
  const options = [];
  options[1] = 'SQLITE_HAS_CODEC';
  assert.throws(() => api.create(fixture({ compileOptions: options }), REVISION), /dense array/);
});

test('returns defensive immutable snapshots', () => {
  const profile = fixture();
  const result = api.create(profile, REVISION);
  profile.pragmas.foreign_keys = 0;
  profile.capabilities.encryptedAtRest = false;
  assert.equal(result.pragmas.foreign_keys, 1);
  assert.equal(result.declaredCapabilities.encryptedAtRest, true);
  assert.equal(Object.isFrozen(result.pragmas), true);
});

test('rejects duplicate compile options', () => {
  assert.throws(() => api.create(fixture({ compileOptions: ['SQLITE_HAS_CODEC', 'SQLITE_HAS_CODEC'] }), REVISION), /Duplicate SQLite compile option/);
});

test('rejects duplicate custom function names', () => {
  assert.throws(() => api.create(fixture({
    customFunctions: [
      { name: 'simplex_xor_md5_combine', arity: 2 },
      { name: 'simplex_xor_md5_combine', arity: 2 }
    ]
  }), REVISION), /Duplicate SQLite custom function/);
});

test('rejects extra custom function descriptor fields', () => {
  assert.throws(() => api.create(fixture({
    customFunctions: [{ name: 'simplex_xor_md5_combine', arity: 2, trusted: true }]
  }), REVISION), /exactly the required fields/);
});


function liveObservations(overrides = {}) {
  return {
    sqliteVersion: '3.46.1',
    cipherVersion: '4.7.0',
    vfsName: 'pfcc-opfs-v1',
    pragmas: { ...api.requiredPragmas },
    compileOptions: ['SQLITE_HAS_CODEC', 'THREADSAFE=1'],
    customFunctions: [{ name: 'simplex_xor_md5_combine', arity: 2 }],
    ...overrides
  };
}

function admittedProfile() {
  return api.create(fixture(), REVISION);
}

test('verifies live SQLite runtime observations against the admitted profile', async () => {
  const profile = admittedProfile();
  const result = await api.verifyRuntime(profile, { inspect: async () => liveObservations() });
  assert.equal(result.verified, true);
  assert.equal(result.vfsName, 'pfcc-opfs-v1');
  assert.equal(result.assurance, 'adapter-reported-runtime-observations-not-independent-cryptographic-proof');
});

test('rejects a runtime inspector without an own data method', async () => {
  const adapter = {};
  Object.defineProperty(adapter, 'inspect', { get() { throw new Error('getter executed'); } });
  await assert.rejects(api.verifyRuntime(admittedProfile(), adapter), /own inspect data method/);
});

test('rejects thenable objects rather than invoking foreign thenables', async () => {
  let invoked = false;
  const adapter = { inspect: () => ({ then() { invoked = true; } }) };
  await assert.rejects(api.verifyRuntime(admittedProfile(), adapter), /native Promise/);
  assert.equal(invoked, false);
});

test('rejects live SQLite version mismatch', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ sqliteVersion: '3.45.0' }) }),
    /Live SQLite version does not match/
  );
});

test('rejects live SQLCipher mismatch', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ cipherVersion: '4.6.0' }) }),
    /Live SQLCipher version does not match/
  );
});

test('rejects live VFS mismatch', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ vfsName: 'unix' }) }),
    /Live SQLite VFS does not match/
  );
});

test('rejects live PRAGMA values that differ from the SimpleX Agent requirements', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ pragmas: { ...api.requiredPragmas, foreign_keys: 0 } }) }),
    /Live SQLite pragma does not match.*foreign_keys/
  );
});

test('rejects live SQLite without codec support', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ compileOptions: ['THREADSAFE=1'] }) }),
    /does not report SQLCipher codec support/
  );
});

test('rejects missing live SimpleX custom SQL function', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => liveObservations({ customFunctions: [] }) }),
    /missing simplex_xor_md5_combine\/2/
  );
});

test('rejects accessor-backed live observations without invoking getters', async () => {
  const observations = liveObservations();
  let invoked = false;
  Object.defineProperty(observations, 'cipherVersion', { get() { invoked = true; return '4.7.0'; } });
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => observations }),
    /own data property/
  );
  assert.equal(invoked, false);
});

test('rejects extra live observation fields', async () => {
  await assert.rejects(
    api.verifyRuntime(admittedProfile(), { inspect: async () => ({ ...liveObservations(), buildClaim: true }) }),
    /exactly the required fields/
  );
});


test('rejects a forged profile object that bypasses this module instance admission', async () => {
  const forged = {
    ...admittedProfile(),
    assurance: 'runtime-profile-claims-not-independently-verified'
  };
  await assert.rejects(
    api.verifyRuntime(forged, { inspect: async () => liveObservations() }),
    /was not admitted by this module instance/
  );
});

test('rejects a profile admitted by a different module instance', async () => {
  const otherApi = require('../../assets/js/storage/smp-agent-sqlite-profile.js');
  const foreignProfile = otherApi.create(fixture(), REVISION);
  await assert.rejects(
    api.verifyRuntime(foreignProfile, { inspect: async () => liveObservations() }),
    /was not admitted by this module instance/
  );
});
