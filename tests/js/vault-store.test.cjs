const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const vaultCrypto = require('../../assets/js/storage/vault-crypto.js');
const { VaultStore } = require('../../assets/js/storage/vault-store.js');

function createFakeIndexedDB(options) {
  const hooks = options || {};
  const databases = new Map();

  function request(executor) {
    const result = {};
    queueMicrotask(() => {
      try {
        result.result = executor();
        if (result.onsuccess) result.onsuccess();
      } catch (error) {
        result.error = error;
        if (result.onerror) result.onerror();
      }
    });
    return result;
  }

  return {
    open(name) {
      const result = {};
      queueMicrotask(() => {
        let database = databases.get(name);
        const isNew = !database;
        if (!database) {
          database = { stores: new Map(), closed: false };
          databases.set(name, database);
        }
        result.result = {
          objectStoreNames: {
            contains: (storeName) => database.stores.has(storeName)
          },
          createObjectStore(storeName, options) {
            database.stores.set(storeName, { keyPath: options.keyPath, records: new Map() });
          },
          transaction(storeName, mode) {
            const store = database.stores.get(storeName);
            const tx = { aborted: false, abort() {
              if (this.aborted) return;
              this.aborted = true;
              queueMicrotask(() => tx.onabort && tx.onabort());
            } };
            const finish = () => queueMicrotask(() => tx.oncomplete && tx.oncomplete());
            tx.objectStore = () => ({
              put(record) {
                if (typeof hooks.onPut === 'function') hooks.onPut(tx);
                return request(() => {
                  if (tx.aborted) throw new Error('Transaction aborted.');
                  store.records.set(record.id, structuredClone(record));
                  finish();
                  return record.id;
                });
              },
              get(id) {
                return request(() => {
                  const value = store.records.get(id);
                  finish();
                  return value ? structuredClone(value) : undefined;
                });
              },
              getAll() {
                return request(() => {
                  const values = Array.from(store.records.values()).map((value) => structuredClone(value));
                  finish();
                  return values;
                });
              },
              delete(id) {
                return request(() => {
                  if (tx.aborted) throw new Error('Transaction aborted.');
                  store.records.delete(id);
                  finish();
                  return undefined;
                });
              }
            });
            return tx;
          },
          close() { database.closed = true; }
        };
        if (isNew && result.onupgradeneeded) result.onupgradeneeded();
        if (result.onsuccess) result.onsuccess();
      });
      return result;
    }
  };
}

const passphrase = 'correct horse battery staple';


test('closes a late IndexedDB connection after a blocked open has already rejected', async () => {
  let closed = false;
  const database = {
    objectStoreNames: { contains: () => true },
    close() { closed = true; }
  };
  const indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.error = null;
        request.onblocked();
        queueMicrotask(() => {
          request.result = database;
          request.onsuccess();
        });
      });
      return request;
    }
  };
  const store = new VaultStore({
    indexedDB,
    crypto: webcrypto,
    vaultCrypto
  });
  await assert.rejects(store.open(), /blocked by another browser tab/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, true);
  assert.equal(store.database, null);
  assert.equal(store.opening, null);
});


test('snapshots legacy passphrase writes before asynchronous encryption', async () => {
  let releaseSeal;
  let notifySealStarted;
  const sealStarted = new Promise((resolve) => { notifySealStarted = resolve; });
  const sealGate = new Promise((resolve) => { releaseSeal = resolve; });
  const sealed = [];
  const testVaultCrypto = {
    async sealRecord(id, value) {
      notifySealStarted();
      await sealGate;
      sealed.push({ id, value });
      return { testEnvelope: true };
    },
    async openRecord() { return null; }
  };
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto: testVaultCrypto
  });
  const original = { label: 'original', nested: { counter: 1 } };
  const pendingWrite = store.putMany([{ id: 'legacy/snapshot', value: original }], passphrase);
  await sealStarted;
  original.label = 'mutated';
  original.nested.counter = 99;
  releaseSeal();
  await pendingWrite;
  assert.equal(sealed.length, 1);
  assert.equal(sealed[0].id, 'legacy/snapshot');
  assert.equal(sealed[0].value.label, 'original');
  assert.equal(sealed[0].value.nested.counter, 1);
});

test('persists only encrypted envelopes and restores values after reopening', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('identity/main', { privateLabel: 'local secret' }, passphrase);
  const rows = await store.list();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'identity/main');
  assert.equal('privateLabel' in rows[0], false);
  assert.deepEqual(await store.get('identity/main', passphrase), { privateLabel: 'local secret' });
});

test('unlocks an in-memory protocol store without retaining the passphrase', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  await session.putMany([
    { id: 'simplex/ratchet/alice', value: { sendCounter: 3, chainKey: 'private' } },
    { id: 'simplex/pending/msg-1', value: { packet: 'ciphertext' } }
  ]);
  assert.deepEqual(await session.get('simplex/ratchet/alice'), { sendCounter: 3, chainKey: 'private' });
  assert.deepEqual((await session.getMany(['simplex/ratchet/alice', 'simplex/pending/msg-1'])).map((row) => row.value), [
    { sendCounter: 3, chainKey: 'private' },
    { packet: 'ciphertext' }
  ]);
  assert.equal((await session.list()).some((row) => row.id === 'simplex/ratchet/alice'), true);
  await assert.rejects(session.get('simplex/ratchet/alice/../vault/check'), /Record ID/);
  await session.close();
  await assert.rejects(session.get('simplex/ratchet/alice'), /locked/);
});



test('snapshots caller-owned vault records before asynchronous encryption', async () => {
  let releaseSeal;
  let notifySealStarted;
  const sealStarted = new Promise((resolve) => { notifySealStarted = resolve; });
  const sealGate = new Promise((resolve) => { releaseSeal = resolve; });
  const sealed = [];
  const testVaultCrypto = {
    async sealRecord() { return { testEnvelope: true }; },
    async createSession() {
      return {
        checkRecord: { purpose: 'pfcc-vault-check', version: 1 },
        async seal(id, value) {
          notifySealStarted();
          await sealGate;
          sealed.push({ id, value });
          return { testEnvelope: true };
        },
        async open() { return null; },
        close() {}
      };
    }
  };
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto: testVaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  const original = {
    identity: { label: 'before' },
    bytes: new Uint8Array([1, 2, 3]),
    list: ['first']
  };
  const pendingWrite = session.putMany([{ id: 'identity/snapshot', value: original }]);
  await sealStarted;
  original.identity.label = 'after';
  original.bytes[0] = 99;
  original.list.push('second');
  releaseSeal();
  await pendingWrite;
  assert.equal(sealed[0].id, 'identity/snapshot');
  assert.equal(sealed[0].value.identity.label, 'before');
  assert.deepEqual(Array.from(sealed[0].value.bytes), [1, 2, 3]);
  assert.deepEqual(sealed[0].value.list, ['first']);
  await session.close();
});

test('rejects accessor, cyclic and unsupported vault values before encryption', async () => {
  let sealCalls = 0;
  const testVaultCrypto = {
    async sealRecord() { return { testEnvelope: true }; },
    async createSession() {
      return {
        checkRecord: { purpose: 'pfcc-vault-check', version: 1 },
        async seal() { sealCalls += 1; return { testEnvelope: true }; },
        async open() { return null; },
        close() {}
      };
    }
  };
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto: testVaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  let getterCalls = 0;
  const accessorValue = {};
  Object.defineProperty(accessorValue, 'secret', {
    enumerable: true,
    get() { getterCalls += 1; return 'must not run'; }
  });
  await assert.rejects(session.put('record/accessor', accessorValue), /accessors/);
  const cyclic = {};
  cyclic.self = cyclic;
  await assert.rejects(session.put('record/cyclic', cyclic), /cyclic/);
  await assert.rejects(session.put('record/date', { created: new Date() }), /plain objects/);
  await assert.rejects(session.put('record/reserved', {
    __pfccVaultSerializedType: 'BigInt',
    value: '123'
  }), /reserved serialization key/);
  assert.equal(getterCalls, 0);
  assert.equal(sealCalls, 0);
  await session.close();
});

test('does not return plaintext when the vault is locked during asynchronous decryption', async () => {
  let releaseDecrypt;
  let notifyDecryptStarted;
  const decryptStarted = new Promise((resolve) => { notifyDecryptStarted = resolve; });
  const decryptGate = new Promise((resolve) => { releaseDecrypt = resolve; });
  const testVaultCrypto = {
    async sealRecord() { return { testEnvelope: true }; },
    async createSession() {
      return {
        checkRecord: { purpose: 'pfcc-vault-check', version: 1 },
        async seal() { return { testEnvelope: true }; },
        async open() {
          notifyDecryptStarted();
          await decryptGate;
          return { privateText: 'must not escape after lock' };
        },
        close() {}
      };
    }
  };
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto: testVaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  await store.put('private/record', { placeholder: true }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  const pendingRead = session.get('private/record');
  await decryptStarted;
  await session.close();
  releaseDecrypt();
  await assert.rejects(pendingRead, /locked/);
});

test('protocol session cannot overwrite or delete the vault check record', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  await assert.rejects(session.put('vault/check', { purpose: 'tampered' }), /immutable/);
  await assert.rejects(session.delete('vault/check'), /immutable/);
  await session.close();
});
 

test('does not expose decrypted records in the metadata listing', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('profile/creator', { displayName: 'Private Creator Name' }, passphrase);
  const metadata = await store.list();
  assert.deepEqual(Object.keys(metadata[0]).sort(), ['id', 'updatedAt']);
  assert.equal(JSON.stringify(metadata).includes('Private Creator Name'), false);
});

test('supports deletion and returns null for missing records', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('message/local-1', { text: 'not on WordPress' }, passphrase);
  await store.delete('message/local-1');
  assert.equal(await store.get('message/local-1', passphrase), null);
  assert.deepEqual(await store.list(), []);
});

test('commits multiple encrypted protocol records in one vault transaction', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.putMany([
    { id: 'contact/alice', value: { state: 'active' } },
    { id: 'ratchet/alice', value: { sendCounter: 7, chainKey: 'secret' } },
    { id: 'queue/alice/out', value: { queueId: 'opaque-id' } }
  ], passphrase);

  const values = await store.getMany([
    'contact/alice',
    'ratchet/alice',
    'queue/alice/out'
  ], passphrase);
  assert.deepEqual(values.map((row) => row.value), [
    { state: 'active' },
    { sendCounter: 7, chainKey: 'secret' },
    { queueId: 'opaque-id' }
  ]);
  assert.equal((await store.list()).length, 3);
});

test('rejects duplicate IDs in a batch before writing anything', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await assert.rejects(store.putMany([
    { id: 'ratchet/alice', value: { counter: 1 } },
    { id: 'ratchet/alice', value: { counter: 2 } }
  ], passphrase), /duplicate record IDs/);
  assert.deepEqual(await store.list(), []);
});

test('deletes multiple records in one vault transaction', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.putMany([
    { id: 'contact/alice', value: { state: 'active' } },
    { id: 'ratchet/alice', value: { counter: 1 } }
  ], passphrase);
  await store.deleteMany(['contact/alice', 'ratchet/alice']);
  assert.deepEqual(await store.list(), []);
});

test('rejects invalid identifiers and missing browser primitives', async () => {
  assert.throws(() => new VaultStore({}), /IndexedDB, Web Crypto/);
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await assert.rejects(store.put('../bad', {}, passphrase), /Record ID/);
  await assert.rejects(store.delete(''), /Record ID/);
});


test('store-level close invalidates every active protocol key session', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  await session.put('private/session-record', { secret: 'local-only' });
  await store.close();
  await assert.rejects(session.get('private/session-record'), /locked/);
  assert.equal(store.sessions.size, 0);
});


test('closing one protocol session does not invalidate a sibling session', async () => {
  const store = new VaultStore({
    indexedDB: createFakeIndexedDB(),
    crypto: webcrypto,
    vaultCrypto
  });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const first = await store.unlockProtocolStore(passphrase);
  const second = await store.unlockProtocolStore(passphrase);
  await second.put('private/shared-db-record', { value: 'still available' });
  await first.close();
  assert.equal(store.sessions.size, 1);
  assert.deepEqual(await second.get('private/shared-db-record'), { value: 'still available' });
  await store.close();
  assert.equal(store.sessions.size, 0);
  await assert.rejects(second.get('private/shared-db-record'), /locked/);
});


test('locking a protocol session aborts an in-flight IndexedDB write transaction', async () => {
  let notifyPut;
  const putStarted = new Promise((resolve) => { notifyPut = resolve; });
  const indexedDB = createFakeIndexedDB({ onPut: () => notifyPut() });
  const store = new VaultStore({ indexedDB, crypto: webcrypto, vaultCrypto });
  await store.put('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase);
  const session = await store.unlockProtocolStore(passphrase);
  const pendingWrite = session.put('private/abort-me', { secret: 'must not commit after lock' });
  await putStarted;
  await session.close();
  await assert.rejects(pendingWrite);
  assert.equal((await store.list()).some((row) => row.id === 'private/abort-me'), false);
});
