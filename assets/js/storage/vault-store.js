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
    if (typeof id !== 'string' || id.length < 1 || id.length > 128 || /[\\u0000-\\u001F\\u007F]/.test(id) || id.split('/').includes('..')) {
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
      validateId(id);
      const envelope = await this.vaultCrypto.sealRecord(id, value, passphrase, this.crypto);
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readwrite');
      const done = transactionDone(transaction);
      transaction.objectStore(STORE).put({
        id,
        envelope,
        updatedAt: new Date().toISOString()
      });
      await done;
      return { id };
    }

    async get(id, passphrase) {
      validateId(id);
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readonly');
      const done = transactionDone(transaction);
      const record = await requestResult(transaction.objectStore(STORE).get(id));
      await done;
      if (!record) return null;
      return this.vaultCrypto.openRecord(id, record.envelope, passphrase, this.crypto);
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
      validateId(id);
      const database = await this.open();
      const transaction = database.transaction(STORE, 'readwrite');
      const done = transactionDone(transaction);
      transaction.objectStore(STORE).delete(id);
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
