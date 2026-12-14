(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCVaultStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DATABASE = 'pfcc-private-vault';
  const DATABASE_VERSION = 1;
  const STORE = 'encrypted-records';

  function validateId(id) {
    if (typeof id !== 'string' || id.length < 1 || id.length > 128 || /[\u0000-\u001F\u007F]/.test(id) || id.split('/').includes('..')) {
      throw new TypeError('Record ID must contain between 1 and 128 characters.');
    }
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
    });
  }

  function transactionDone(transaction) {
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    });
  }

  class VaultStore {
    constructor(options) {
      const settings = options || {};
      this.indexedDB = settings.indexedDB || (typeof indexedDB !== 'undefined' ? indexedDB : null);
      this.crypto = settings.crypto || (typeof crypto !== 'undefined' ? crypto : null);
      this.vaultCrypto = settings.vaultCrypto || (typeof PFCCVaultCrypto !== 'undefined' ? PFCCVaultCrypto : null);
      this.databaseName = settings.databaseName || DATABASE;
      this.databaseVersion = DATABASE_VERSION;
      this.database = null;
      this.opening = null;
      if (!this.indexedDB || !this.crypto || !this.vaultCrypto) {
        throw new Error('IndexedDB, Web Crypto and PFCCVaultCrypto are required.');
      }
    }

    async open() {
      if (this.database) return this.database;
      if (this.opening) return this.opening;

      this.opening = new Promise((resolve, reject) => {
        const request = this.indexedDB.open(this.databaseName, this.databaseVersion);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains(STORE)) {
            database.createObjectStore(STORE, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => {
          this.database = request.result;
          this.database.onversionchange = () => {
            this.database.close();
            this.database = null;
          };
          resolve(this.database);
        };
        request.onerror = () => reject(request.error || new Error('Unable to open the local vault.'));
        request.onblocked = () => reject(new Error('The local vault is blocked by another browser tab.'));
      }).finally(() => {
        this.opening = null;
      });

      return this.opening;
    }

    async put(id, value, passphrase) {
      await this.putMany([{ id, value }], passphrase);
      return { id };
    }

    // Encrypt every value before opening the IndexedDB transaction, then commit
    // all envelopes in one read-write transaction. This is required when a
    // protocol operation advances ratchet state and persists its retry packet.
    async putMany(records, passphrase) {
      if (!Array.isArray(records) || records.length < 1 || records.length > 1000) {
        throw new TypeError('Vault batch must contain between 1 and 1000 records.');
      }
      const seen = new Set();
      const timestamp = new Date().toISOString();
      const prepared = await Promise.all(records.map(async (record) => {
        if (!record || typeof record !== 'object') throw new TypeError('Vault batch record is invalid.');
        validateId(record.id);
        if (seen.has(record.id)) throw new TypeError('Vault batch contains duplicate record IDs.');
        seen.add(record.id);
        return {
          id: record.id,
          envelope: await this.vaultCrypto.sealRecord(record.id, record.value, passphrase, this.crypto),
          updatedAt: timestamp
        };
      }));
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readwrite');
      const done = transactionDone(transaction);
      const objectStore = transaction.objectStore(STORE);
      prepared.forEach((record) => objectStore.put(record));
      await done;
      return prepared.map((record) => ({ id: record.id }));
    }

    async get(id, passphrase) {
      const values = await this.getMany([id], passphrase);
      return values[0].value;
    }

    async getMany(ids, passphrase) {
      if (!Array.isArray(ids) || ids.length > 1000) {
        throw new TypeError('Vault read batch must contain no more than 1000 record IDs.');
      }
      const seen = new Set();
      ids.forEach((id) => {
        validateId(id);
        if (seen.has(id)) throw new TypeError('Vault read batch contains duplicate record IDs.');
        seen.add(id);
      });
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readonly');
      const done = transactionDone(transaction);
      const objectStore = transaction.objectStore(STORE);
      const records = await Promise.all(ids.map((id) => requestResult(objectStore.get(id))));
      await done;
      return Promise.all(ids.map(async (id, index) => ({
        id,
        value: records[index]
          ? await this.vaultCrypto.openRecord(id, records[index].envelope, passphrase, this.crypto)
          : null
      })));
    }

    async list() {
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readonly');
      const done = transactionDone(transaction);
      const records = await requestResult(transaction.objectStore(STORE).getAll());
      await done;
      return records.map((record) => ({
        id: record.id,
        updatedAt: record.updatedAt
      }));
    }

    async delete(id) {
      await this.deleteMany([id]);
    }

    async deleteMany(ids) {
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000) {
        throw new TypeError('Vault delete batch must contain between 1 and 1000 record IDs.');
      }
      const seen = new Set();
      ids.forEach((id) => {
        validateId(id);
        if (seen.has(id)) throw new TypeError('Vault delete batch contains duplicate record IDs.');
        seen.add(id);
      });
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readwrite');
      const done = transactionDone(transaction);
      const objectStore = transaction.objectStore(STORE);
      ids.forEach((id) => objectStore.delete(id));
      await done;
    }

    async close() {
      if (this.database) {
        this.database.close();
        this.database = null;
      }
    }
  }

  return Object.freeze({ VaultStore, databaseName: DATABASE });
});
