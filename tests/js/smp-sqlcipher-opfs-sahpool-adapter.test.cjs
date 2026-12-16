const test = require('node:test');
const assert = require('node:assert/strict');
const api = require('../../assets/js/storage/smp-sqlcipher-opfs-sahpool-adapter.js');
const admissionApi = require('../../assets/js/storage/smp-sqlcipher-sahpool-admission.js');

const ID = '0123456789abcdef0123456789abcdef';
const FILENAME = '/pfcc-simplex-fixtures/fixture-' + ID + '.db';

function makeEnvironment(options = {}) {
  const events = [];
  const files = new Map();
  const active = new Set();
  let released = false;
  let shutdown = false;
  let firstSql = [];
  class FileHandle {
    createSyncAccessHandle() {}
  }
  const scope = {
    navigator: {
      storage: {
        getDirectory: async () => ({})
      }
    },
    FileSystemFileHandle: FileHandle,
    crypto: { subtle: { digest() {} } }
  };
  const lease = Object.freeze({
    release() {
      events.push('lease-release');
      released = true;
      return Promise.resolve();
    }
  });
  const lockProvider = {
    async acquire(resource) {
      events.push('lease-acquire:' + resource);
      return lease;
    }
  };
  const pool = {
    OpfsSAHPoolDb: function Db(config) {
      events.push('db-open:' + config.filename + ':' + config.flags);
      this.filename = config.filename;
      this.exec = (sql) => {
        firstSql.push(sql);
        if (sql.startsWith('PRAGMA key =')) {
          this.keyApplied = true;
          return;
        }
        if (!this.keyApplied) throw new Error('key must be first SQL statement');
        if (sql.startsWith('INSERT') || sql.startsWith('CREATE')) {
          files.set(this.filename, new Uint8Array(8192).fill(0x5a));
        }
      };
      this.selectValue = (sql) => {
        if (!this.keyApplied) throw new Error('key not applied');
        if (sql === 'PRAGMA cipher_version') return options.cipherVersion === undefined ? '4.22.0' : options.cipherVersion;
        if (sql.includes('sqlite_master')) {
          if (options.wrongKeyRead) throw new Error('not a database');
          return 1;
        }
        return 'fixture-payload';
      };
      this.close = () => {
        events.push('db-close:' + this.filename);
        active.delete(this);
        if (!files.has(this.filename)) files.set(this.filename, new Uint8Array(8192).fill(0x5a));
      };
      active.add(this);
    },
    getFileNames() { return Array.from(files.keys()); },
    exportFile(name) {
      if (!files.has(name)) throw new Error('missing file');
      return new Uint8Array(files.get(name));
    },
    unlink(name) {
      if (!files.has(name)) return false;
      files.delete(name);
      events.push('unlink:' + name);
      return true;
    },
    shutdown() {
      if (active.size) throw new Error('database still open');
      events.push('pool-shutdown');
      shutdown = true;
      return true;
    }
  };
  const sqlite3 = {
    async installOpfsSAHPoolVfs(config) {
      events.push('pool-install');
      assert.equal(config.name, 'pfcc-sqlcipher-v1');
      assert.equal(config.directory, '.pfcc-sqlcipher-v1');
      return options.omitShutdown ? {
        OpfsSAHPoolDb: pool.OpfsSAHPoolDb,
        getFileNames: pool.getFileNames,
        exportFile: pool.exportFile,
        unlink: pool.unlink
      } : pool;
    }
  };
  const adapter = api.create({ scope, sqlite3, lockProvider, admissionApi, secureContext: options.secureContext === false ? false : true });
  return {
    adapter, events, files, active, firstSql, scope, sqlite3, lockProvider,
    get released() { return released; },
    get shutdown() { return shutdown; }
  };
}

test('uses a lifetime Web Lock before installing the SAH Pool VFS', async () => {
  const env = makeEnvironment();
  await env.adapter.initialize();
  assert.equal(env.events[0].startsWith('lease-acquire:'), true);
  assert.equal(env.events[1], 'pool-install');
  assert.equal(env.released, false);
  await env.adapter.close();
  assert.equal(env.shutdown, true);
  assert.equal(env.released, true);
  assert.equal(env.events.indexOf('pool-shutdown') < env.events.indexOf('lease-release'), true);
});

test('applies the raw 32-byte key as the first SQL statement', async () => {
  const env = makeEnvironment();
  const key = new Uint8Array(32).fill(0x3c);
  const db = await env.adapter.createDatabase({
    filename: FILENAME, keyBytes: key, keyMustBeAppliedBeforeSql: true
  });
  assert.match(env.firstSql[0], /^PRAGMA key = "x'[0-9a-f]{64}'"$/);
  assert.equal(env.firstSql.length, 1);
  assert.equal(db.selectValue('SELECT payload FROM fixture'), 'fixture-payload');
  db.close();
  await env.adapter.close();
});

test('exports only the allowlisted main database and unlinks fixture files', async () => {
  const env = makeEnvironment();
  const key = new Uint8Array(32).fill(0x11);
  const db = await env.adapter.createDatabase({
    filename: FILENAME, keyBytes: key, keyMustBeAppliedBeforeSql: true
  });
  db.exec('CREATE TABLE fixture (payload TEXT)');
  db.close();
  const persisted = await env.adapter.readPersistedFiles(FILENAME);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].byteLength, 8192);
  const cleaned = await env.adapter.cleanup(FILENAME);
  assert.deepEqual(cleaned.removed, [FILENAME]);
  assert.equal(env.files.has(FILENAME), false);
  await env.adapter.close();
});

test('refuses fixture cleanup while the database is still open', async () => {
  const env = makeEnvironment();
  const db = await env.adapter.createDatabase({
    filename: FILENAME, keyBytes: new Uint8Array(32), keyMustBeAppliedBeforeSql: true
  });
  await assert.rejects(env.adapter.cleanup(FILENAME), /while its database handle is open/);
  db.close();
  await env.adapter.close();
});

test('fails closed when the SQLCipher cipher_version pragma is absent', async () => {
  const env = makeEnvironment({ cipherVersion: null });
  await assert.rejects(env.adapter.createDatabase({
    filename: FILENAME, keyBytes: new Uint8Array(32), keyMustBeAppliedBeforeSql: true
  }), /cipher_version is unavailable/);
  assert.equal(env.active.size, 0);
  await env.adapter.close();
});

test('rejects malformed filenames and keys before database creation', async () => {
  const env = makeEnvironment();
  await assert.rejects(env.adapter.createDatabase({
    filename: '../fixture.db', keyBytes: new Uint8Array(32), keyMustBeAppliedBeforeSql: true
  }), /outside the OPFS allowlist/);
  await assert.rejects(env.adapter.createDatabase({
    filename: FILENAME, keyBytes: new Uint8Array(31), keyMustBeAppliedBeforeSql: true
  }), /exactly 32 raw bytes/);
  await assert.rejects(env.adapter.createDatabase({
    filename: FILENAME, keyBytes: new Uint8Array(32), keyMustBeAppliedBeforeSql: false
  }), /key-first contract/);
  assert.equal(env.events.some((event) => event === 'pool-install'), false);
});

test('rejects a window context before touching storage', () => {
  const env = makeEnvironment();
  const windowScope = {
    document: {},
    navigator: env.adapter,
    FileSystemFileHandle: class { createSyncAccessHandle() {} }
  };
  assert.throws(() => api.create({
    scope: windowScope,
    sqlite3: { installOpfsSAHPoolVfs() {} },
    lockProvider: { acquire() {} },
    admissionApi,
    secureContext: true
  }), /dedicated worker/);
});

test('does not release the lifetime lock if the pool has no safe shutdown method', async () => {
  const env = makeEnvironment({ omitShutdown: true });
  await assert.rejects(env.adapter.initialize(), /Non-destructive SQLCipher SAH Pool shutdown is required/);
  assert.equal(env.released, false);
  await assert.rejects(env.adapter.close(), /Non-destructive SQLCipher SAH Pool shutdown is required/);
  assert.equal(env.released, false);
});

test('rejects accessor-backed SQLCipher installer methods without invoking them', () => {
  const env = makeEnvironment();
  let invoked = false;
  const sqlite3 = {};
  Object.defineProperty(sqlite3, 'installOpfsSAHPoolVfs', {
    get() { invoked = true; return () => Promise.resolve({}); }
  });
  assert.throws(() => api.create({
    scope: {
      navigator: { storage: { getDirectory() {} } },
      FileSystemFileHandle: class { createSyncAccessHandle() {} },
      crypto: { subtle: { digest() {} } }
    },
    sqlite3,
    lockProvider: { acquire() {} },
    admissionApi,
    secureContext: true
  }), /sqlcipher-sahpool-installer-unavailable/);
  assert.equal(invoked, false);
});

test('rejects a failed admission before acquiring a lock or installing the VFS', () => {
  const env = makeEnvironment();
  assert.throws(() => api.create({
    scope: env.scope || {
      navigator: { storage: { getDirectory() {} } },
      FileSystemFileHandle: class { createSyncAccessHandle() {} },
      crypto: { subtle: { digest() {} } }
    },
    sqlite3: { installOpfsSAHPoolVfs() {} },
    lockProvider: { acquire() {} },
    admissionApi,
    secureContext: false
  }), /secure-context-required/);
  assert.equal(env.events.some((event) => event.startsWith('lease-acquire:')), false);
  assert.equal(env.events.includes('pool-install'), false);
});

test('exposes immutable admission evidence on the adapter', () => {
  const env = makeEnvironment();
  assert.equal(env.adapter.admission.admitted, true);
  assert.equal(env.adapter.admission.productionReady, false);
  assert.equal(Object.isFrozen(env.adapter.admission), true);
});


test('resolves native-style inherited WorkerGlobalScope and Navigator capability getters', async () => {
  const env = makeEnvironment();
  const navigatorPrototype = Object.create(Object.prototype, {
    storage: { get() { return env.scope.navigator.storage; }, configurable: true }
  });
  const workerPrototype = Object.create(Object.prototype, {
    crypto: { get() { return env.scope.crypto; }, configurable: true },
    navigator: { get() { return Object.create(navigatorPrototype); }, configurable: true },
    FileSystemFileHandle: { get() { return env.scope.FileSystemFileHandle; }, configurable: true }
  });
  const workerScope = Object.create(workerPrototype);
  const adapter = api.create({
    scope: workerScope, sqlite3: env.sqlite3, lockProvider: env.lockProvider,
    admissionApi, secureContext: true
  });
  await adapter.initialize();
  assert.equal(adapter.state, 'ready');
  await adapter.close();
});
