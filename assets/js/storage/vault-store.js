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
        let settled = false;
        request.onupgradeneeded = () => {
          if (settled) return;
          const database = request.result;
          if (!database.objectStoreNames.contains(STORE)) {
            database.createObjectStore(STORE, { keyPath: 'id' });
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          // A blocked open may still later succeed after another tab closes.
          // Do not resurrect a rejected open or leak an unowned connection.
          if (settled) {
            database.close();
            return;
          }
          settled = true;
          this.database = database;
          database.onversionchange = () => {
            database.close();
            if (this.database === database) this.database = null;
          };
          resolve(database);
        };
        request.onerror = () => {
          if (settled) return;
          settled = true;
          reject(request.error || new Error('Unable to open the local vault.'));
        };
        request.onblocked = () => {
          if (settled) return;
          settled = true;
          reject(new Error('The local vault is blocked by another browser tab.'));
        };
      }).finally(() => {
        this.opening = null;
      });

      return this.opening;
    }

    // Unlock a dedicated non-extractable in-memory key session for new protocol records.
    // Existing legacy records remain readable through the passphrase-based API.
    async unlockProtocolStore(passphrase) {
      const database = await this.open();
      const readTx = database.transaction(STORE, 'readonly');
      const readDone = transactionDone(readTx);
      const checkRecord = await requestResult(readTx.objectStore(STORE).get('vault/check'));
      await readDone;
      if (!checkRecord || !checkRecord.envelope) {
        throw new Error('The local vault check record is missing.');
      }
      const keySession = await this.vaultCrypto.createSession(
        'vault/check',
        checkRecord.envelope,
        passphrase,
        this.crypto
      );
      if (!keySession.checkRecord || keySession.checkRecord.purpose !== 'pfcc-vault-check' ||
          keySession.checkRecord.version !== 1) {
        keySession.close();
        throw new Error('The local vault check record is invalid.');
      }

      const owner = this;
      let active = true;
      const assertActive = () => {
        if (!active) throw new Error('Vault key session is locked.');
      };
      const sessionStore = {
        async put(id, value) {
          await this.putMany([{ id, value }]);
          return { id };
        },
        async putMany(records) {
          assertActive();
          if (!Array.isArray(records) || records.length < 1 || records.length > 1000) {
            throw new TypeError('Vault batch must contain between 1 and 1000 records.');
          }
          const seen = new Set();
          const timestamp = new Date().toISOString();
          const prepared = await Promise.all(records.map(async (record) => {
            if (!record || typeof record !== 'object') throw new TypeError('Vault batch record is invalid.');
            validateId(record.id);
            if (record.id === 'vault/check') throw new TypeError('The vault check record is immutable in a protocol session.');
            if (seen.has(record.id)) throw new TypeError('Vault batch contains duplicate record IDs.');
            seen.add(record.id);
            return {
              id: record.id,
              envelope: await keySession.seal(record.id, record.value),
              updatedAt: timestamp
            };
          }));
          assertActive();
          const tx = database.transaction(STORE, 'readwrite');
          const done = transactionDone(tx);
          const objectStore = tx.objectStore(STORE);
          prepared.forEach((record) => objectStore.put(record));
          await done;
          return prepared.map((record) => ({ id: record.id }));
        },
        async get(id) {
          const rows = await this.getMany([id]);
          return rows[0].value;
        },
        async getMany(ids) {
          assertActive();
          if (!Array.isArray(ids) || ids.length > 1000) throw new TypeError('Vault read batch is invalid.');
          const seen = new Set();
          ids.forEach((id) => {
            validateId(id);
            if (seen.has(id)) throw new TypeError('Vault read batch contains duplicate IDs.');
            seen.add(id);
          });
          const tx = database.transaction(STORE, 'readonly');
          const done = transactionDone(tx);
          const objectStore = tx.objectStore(STORE);
          const rows = await Promise.all(ids.map((id) => requestResult(objectStore.get(id))));
          await done;
          assertActive();
          const values = await Promise.all(ids.map(async (id, index) => ({
            id,
            value: rows[index] ? await keySession.open(id, rows[index].envelope) : null
          })));
          // Locking while Web Crypto is decrypting must prevent plaintext from
          // being returned to a caller after the vault has been closed.
          assertActive();
          return values;
        },
        async list() {
          assertActive();
          const tx = database.transaction(STORE, 'readonly');
          const done = transactionDone(tx);
          const rows = await requestResult(tx.objectStore(STORE).getAll());
          await done;
          assertActive();
          return rows.map((row) => ({ id: row.id, updatedAt: row.updatedAt }));
        },
        async delete(id) { await this.deleteMany([id]); },
        async deleteMany(ids) {
          assertActive();
          if (!Array.isArray(ids) || ids.length < 1 || ids.length > 1000) throw new TypeError('Vault delete batch is invalid.');
          const seen = new Set();
          ids.forEach((id) => {
            validateId(id);
            if (id === 'vault/check') throw new TypeError('The vault check record is immutable in a protocol session.');
            if (seen.has(id)) throw new TypeError('Vault delete batch contains duplicate IDs.');
            seen.add(id);
          });
          const tx = database.transaction(STORE, 'readwrite');
          const done = transactionDone(tx);
          const objectStore = tx.objectStore(STORE);
          ids.forEach((id) => objectStore.delete(id));
          await done;
        },
        async close() {
          if (!active) return;
          active = false;
          keySession.close();
          await owner.close();
        }
      };
      return sessionStore;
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
