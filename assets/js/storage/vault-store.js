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

  const SERIAL_TYPE = '__pfccVaultSerializedType';
  const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

  // Detach caller-owned values before asynchronous encryption. This prevents
  // mutation races between validation, AES-GCM sealing and IndexedDB commit.
  function snapshotVaultValue(value) {
    const seen = new WeakSet();
    const budget = { nodes: 0, bytes: 0 };
    function reserve(bytes) {
      budget.bytes += bytes;
      if (budget.bytes > MAX_SNAPSHOT_BYTES) throw new RangeError('Vault record is too large.');
    }
    function clone(input, depth) {
      if (input === null || typeof input === 'boolean' || typeof input === 'bigint') return input;
      if (typeof input === 'number') {
        if (!Number.isFinite(input)) throw new TypeError('Vault values must contain finite numbers.');
        return input;
      }
      if (typeof input === 'string') {
        reserve(input.length * 2);
        return input;
      }
      if (typeof input !== 'object' || depth > 32) {
        throw new TypeError('Vault values must contain supported structured data.');
      }
      budget.nodes += 1;
      if (budget.nodes > 20000 || seen.has(input)) {
        throw new TypeError('Vault values are cyclic or exceed the safety limit.');
      }
      if (input instanceof Uint8Array) {
        reserve(input.byteLength);
        return new Uint8Array(input);
      }
      if (input instanceof ArrayBuffer) {
        reserve(input.byteLength);
        return input.slice(0);
      }
      if (ArrayBuffer.isView(input)) {
        throw new TypeError('Vault values support only Uint8Array binary data.');
      }
      const isArray = Array.isArray(input);
      if (!isArray) {
        const prototype = Object.getPrototypeOf(input);
        if (prototype !== Object.prototype && prototype !== null) {
          throw new TypeError('Vault values must use plain objects.');
        }
      }
      seen.add(input);
      const descriptors = Object.getOwnPropertyDescriptors(input);
      let copy;
      if (isArray) {
        if (input.length > 10000) throw new RangeError('Vault array exceeds the safety limit.');
        copy = [];
        for (let index = 0; index < input.length; index += 1) {
          const descriptor = descriptors[String(index)];
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Vault arrays cannot contain holes or accessors.');
          }
          copy.push(clone(descriptor.value, depth + 1));
        }
        if (Reflect.ownKeys(input).some((key) => key !== 'length' &&
            !(typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < input.length))) {
          throw new TypeError('Vault arrays cannot contain extra properties.');
        }
      } else {
        const keys = Reflect.ownKeys(descriptors);
        if (keys.length > 10000 || keys.some((key) => typeof key !== 'string')) {
          throw new TypeError('Vault object exceeds the safety limit.');
        }
        copy = Object.create(null);
        keys.forEach((key) => {
          const descriptor = descriptors[key];
          if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Vault accessors are not supported.');
          }
          if (key === SERIAL_TYPE) {
            throw new TypeError('Vault values cannot use the reserved serialization key.');
          }
          reserve(key.length * 2);
          copy[key] = clone(descriptor.value, depth + 1);
        });
      }
      seen.delete(input);
      return copy;
    }
    return clone(value, 0);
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
      this.sessions = new Set();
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
      const activeTransactions = new Set();
      const trackTransaction = (transaction) => {
        activeTransactions.add(transaction);
        const done = transactionDone(transaction);
        return done.finally(() => activeTransactions.delete(transaction));
      };
      const closeSession = async () => {
        if (!active) return;
        active = false;
        activeTransactions.forEach((transaction) => {
          try { transaction.abort(); } catch (error) { /* transaction already completed */ }
        });
        activeTransactions.clear();
        keySession.close();
        owner.sessions.delete(closeSession);
        if (owner.sessions.size === 0) await owner.closeDatabase();
      };
      owner.sessions.add(closeSession);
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
          const snapshots = records.map((record) => {
            if (!record || typeof record !== 'object') throw new TypeError('Vault batch record is invalid.');
            validateId(record.id);
            if (record.id === 'vault/check') throw new TypeError('The vault check record is immutable in a protocol session.');
            return Object.freeze({ id: record.id, value: snapshotVaultValue(record.value) });
          });
          const seen = new Set();
          snapshots.forEach((record) => {
            if (seen.has(record.id)) throw new TypeError('Vault batch contains duplicate record IDs.');
            seen.add(record.id);
          });
          const timestamp = new Date().toISOString();
          const prepared = await Promise.all(snapshots.map(async (record) => ({
            id: record.id,
            envelope: await keySession.seal(record.id, record.value),
            updatedAt: timestamp
          })));
          assertActive();
          const tx = database.transaction(STORE, 'readwrite');
          const done = trackTransaction(tx);
          const objectStore = tx.objectStore(STORE);
          prepared.forEach((record) => objectStore.put(record));
          await done;
          assertActive();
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
          const done = trackTransaction(tx);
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
          const done = trackTransaction(tx);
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
          const done = trackTransaction(tx);
          const objectStore = tx.objectStore(STORE);
          ids.forEach((id) => objectStore.delete(id));
          await done;
          assertActive();
        },
        async withDerivedKey(derivationSalt, info, operation) {
          assertActive();
          const result = await keySession.withDerivedKey(derivationSalt, info, operation);
          assertActive();
          return result;
        },
        async close() {
          await closeSession();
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
      const snapshots = records.map((record) => {
        if (!record || typeof record !== 'object') throw new TypeError('Vault batch record is invalid.');
        validateId(record.id);
        return Object.freeze({ id: record.id, value: snapshotVaultValue(record.value) });
      });
      const seen = new Set();
      snapshots.forEach((record) => {
        if (seen.has(record.id)) throw new TypeError('Vault batch contains duplicate record IDs.');
        seen.add(record.id);
      });
      const timestamp = new Date().toISOString();
      const prepared = await Promise.all(snapshots.map(async (record) => ({
        id: record.id,
        envelope: await this.vaultCrypto.sealRecord(record.id, record.value, passphrase, this.crypto),
        updatedAt: timestamp
      })));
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

    async closeDatabase() {
      if (this.database) {
        this.database.close();
        this.database = null;
      }
    }

    async close() {
      // A store-level shutdown invalidates every outstanding protocol key
      // session before closing their shared IndexedDB connection.
      const sessions = Array.from(this.sessions);
      await Promise.all(sessions.map((closeSession) => closeSession()));
      await this.closeDatabase();
    }
  }

  return Object.freeze({ VaultStore, databaseName: DATABASE });
});
