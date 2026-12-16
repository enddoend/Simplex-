const test = require('node:test');
const assert = require('node:assert/strict');
const inspectorApi = require('../../assets/js/storage/smp-agent-sqlite-connection-inspector.js');

function connection(overrides = {}) {
  const values = {
    'SELECT sqlite_version()': '3.46.1',
    'PRAGMA cipher_version': '4.7.0',
    'PRAGMA busy_timeout': 100,
    'PRAGMA foreign_keys': 1,
    'PRAGMA secure_delete': 1,
    'PRAGMA auto_vacuum': 1
  };
  const tables = {
    'PRAGMA compile_options': [
      { compile_options: 'SQLITE_HAS_CODEC' },
      { compile_options: 'THREADSAFE=1' }
    ],
    'PRAGMA function_list': [
      { name: 'simplex_xor_md5_combine', narg: 2 },
      { name: 'length', narg: 1 }
    ]
  };
  return {
    selectValue(sql) {
      return Object.prototype.hasOwnProperty.call(overrides.values || {}, sql)
        ? overrides.values[sql]
        : values[sql];
    },
    selectAll(sql) {
      return Object.prototype.hasOwnProperty.call(overrides.tables || {}, sql)
        ? overrides.tables[sql]
        : tables[sql];
    },
    getVfsName() {
      return Object.prototype.hasOwnProperty.call(overrides, 'vfsName')
        ? overrides.vfsName
        : 'pfcc-opfs-v1';
    }
  };
}

test('inspects live SQLite values using fixed PRAGMA and function-list queries', () => {
  const db = connection();
  const calls = [];
  const wrapped = {
    selectValue(sql) { calls.push(sql); return db.selectValue(sql); },
    selectAll(sql) { calls.push(sql); return db.selectAll(sql); },
    getVfsName() { calls.push('getVfsName'); return db.getVfsName(); }
  };
  const result = inspectorApi.create(wrapped).inspect();
  assert.equal(result.sqliteVersion, '3.46.1');
  assert.equal(result.cipherVersion, '4.7.0');
  assert.equal(result.vfsName, 'pfcc-opfs-v1');
  assert.deepEqual(result.pragmas, {
    busy_timeout: 100,
    foreign_keys: 1,
    secure_delete: 1,
    auto_vacuum: 1
  });
  assert.ok(result.compileOptions.includes('SQLITE_HAS_CODEC'));
  assert.ok(result.customFunctions.some((item) => item.name === 'simplex_xor_md5_combine' && item.arity === 2));
  assert.deepEqual(calls, [
    'SELECT sqlite_version()',
    'PRAGMA cipher_version',
    'getVfsName',
    'PRAGMA busy_timeout',
    'PRAGMA foreign_keys',
    'PRAGMA secure_delete',
    'PRAGMA auto_vacuum',
    'PRAGMA compile_options',
    'PRAGMA function_list'
  ]);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.pragmas), true);
  assert.equal(Object.isFrozen(result.customFunctions[0]), true);
});

test('requires own data methods on the SQLite connection adapter', () => {
  const db = connection();
  const adapter = { selectValue: db.selectValue, selectAll: db.selectAll };
  Object.defineProperty(adapter, 'getVfsName', { get() { throw new Error('getter invoked'); } });
  assert.throws(() => inspectorApi.create(adapter), /own data method/);
});

test('rejects asynchronous SQLite query adapters without reading then getters', () => {
  let invoked = false;
  const db = connection();
  const adapter = {
    selectValue: db.selectValue,
    selectAll: () => {
      const value = [];
      Object.defineProperty(value, 'then', { get() { invoked = true; throw new Error('getter'); } });
      return value;
    },
    getVfsName: db.getVfsName
  };
  assert.throws(() => inspectorApi.create(adapter).inspect(), /must be synchronous/);
  assert.equal(invoked, false);
});

test('rejects non-integer or malformed pragma values', () => {
  const db = connection({ values: { 'PRAGMA foreign_keys': 'enabled' } });
  assert.throws(() => inspectorApi.create(db).inspect(), /invalid scalar for foreign_keys/);
});

test('rejects compile option rows with accessor-backed values', () => {
  const row = {};
  Object.defineProperty(row, 'compile_options', { get() { throw new Error('getter invoked'); } });
  const db = connection({ tables: { 'PRAGMA compile_options': [row] } });
  assert.throws(() => inspectorApi.create(db).inspect(), /missing compile_options/);
});

test('rejects function rows without an own arity field', () => {
  const db = connection({ tables: { 'PRAGMA function_list': [{ name: 'simplex_xor_md5_combine' }] } });
  assert.throws(() => inspectorApi.create(db).inspect(), /missing an own data field: narg/);
});

test('rejects malformed SQLite row arrays', () => {
  const rows = [];
  rows[1] = { compile_options: 'SQLITE_HAS_CODEC' };
  const db = connection({ tables: { 'PRAGMA compile_options': rows } });
  assert.throws(() => inspectorApi.create(db).inspect(), /sparse or extended row array/);
});

test('rejects object-returning query adapters without touching then properties', () => {
  let invoked = false;
  const db = connection();
  const adapter = {
    selectValue(sql) {
      if (sql === 'PRAGMA cipher_version') {
        const result = {};
        Object.defineProperty(result, 'then', { get() { invoked = true; throw new Error('getter invoked'); } });
        return result;
      }
      return db.selectValue(sql);
    },
    selectAll: db.selectAll,
    getVfsName: db.getVfsName
  };
  assert.throws(() => inspectorApi.create(adapter).inspect(), /must be synchronous: cipher_version/);
  assert.equal(invoked, false);
});


test('feeds actual connection observations into the pinned SimpleX runtime profile verifier', async () => {
  const profileApi = require('../../assets/js/storage/smp-agent-sqlite-profile.js');
  const revision = '30d3edf0e272c2da0af64f83dce9b7d53a5f1eb2';
  const profile = profileApi.create({
    contract: profileApi.contract,
    upstreamRevision: revision,
    sourceModule: 'Simplex.Messaging.Agent.Store.SQLite',
    sqliteVersion: '3.46.1',
    cipherVersion: '4.7.0',
    vfsName: 'pfcc-opfs-v1',
    pragmas: { ...profileApi.requiredPragmas },
    compileOptions: ['SQLITE_HAS_CODEC', 'THREADSAFE=1'],
    customFunctions: [{ name: 'simplex_xor_md5_combine', arity: 2 }],
    capabilities: Object.fromEntries(profileApi.requiredCapabilities.map((name) => [name, true]))
  }, revision);
  const connectionInspector = inspectorApi.create(connection());
  const verified = await profileApi.verifyRuntime(profile, {
    inspect: async () => connectionInspector.inspect()
  });
  assert.equal(verified.verified, true);
  assert.equal(verified.sqliteVersion, '3.46.1');
  assert.equal(verified.vfsName, 'pfcc-opfs-v1');
});
