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
