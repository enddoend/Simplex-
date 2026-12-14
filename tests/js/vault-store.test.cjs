const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const vaultCrypto = require('../../assets/js/storage/vault-crypto.js');
const { VaultStore } = require('../../assets/js/storage/vault-store.js');

function createFakeIndexedDB() {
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
            const tx = {};
            const finish = () => queueMicrotask(() => tx.oncomplete && tx.oncomplete());
            tx.objectStore = () => ({
              put(record) {
                return request(() => {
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
