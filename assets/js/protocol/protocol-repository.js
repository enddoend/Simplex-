(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCProtocolRepository = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TYPES = new Set(['queue', 'contact', 'ratchet', 'pending', 'received', 'profile', 'session']);
  const MAX_ID = 96;
  const MAX_SCAN = 1000;

  function validateType(type) {
    if (typeof type !== 'string' || !TYPES.has(type)) {
      throw new TypeError('Unsupported protocol record type.');
    }
  }

  function validateId(id) {
    if (typeof id !== 'string' || id.length < 1 || id.length > MAX_ID ||
        /[\u0000-\u001F\u007F]/.test(id) || id.split('/').includes('..')) {
      throw new TypeError('Invalid protocol record ID.');
    }
  }

  function storageId(type, id) {
    validateType(type);
    validateId(id);
    return 'simplex/' + type + '/' + id;
  }

  class ProtocolRepository {
    static async unlock(vaultStore, passphrase) {
      if (!vaultStore || typeof vaultStore.unlockProtocolStore !== 'function') {
        throw new TypeError('A PFCCVaultStore with protocol session support is required.');
      }
      const sessionStore = await vaultStore.unlockProtocolStore(passphrase);
      return new ProtocolRepository({ store: sessionStore });
    }

    constructor(options) {
      const settings = options || {};
      if (!settings.store || typeof settings.store.get !== 'function' ||
          typeof settings.store.put !== 'function' || typeof settings.store.list !== 'function' ||
          typeof settings.store.delete !== 'function' || typeof settings.store.putMany !== 'function' || typeof settings.store.deleteMany !== 'function') {
        throw new TypeError('An encrypted PFCCVaultStore-compatible repository is required.');
      }
      this.store = settings.store;
      this.locked = false;
    }

    assertAvailable() {
      if (this.locked) throw new Error('Protocol repository is locked.');
    }

    async get(type, id, passphrase) {
      this.assertAvailable();
      return this.store.get(storageId(type, id), passphrase);
    }

    async put(type, id, value, passphrase) {
      this.assertAvailable();
      await this.store.put(storageId(type, id), value, passphrase);
      return { type, id };
    }

    async putMany(records, passphrase) {
      this.assertAvailable();
      if (!Array.isArray(records) || records.length < 1 || records.length > MAX_SCAN) {
        throw new TypeError('Protocol batch must contain between 1 and 1000 records.');
      }
      const seen = new Set();
      const mapped = records.map((record) => {
        if (!record || typeof record !== 'object') throw new TypeError('Invalid protocol batch record.');
        const key = storageId(record.type, record.id);
        if (seen.has(key)) throw new TypeError('Protocol batch contains duplicate records.');
        seen.add(key);
        return { id: key, value: record.value };
      });
      await this.store.putMany(mapped, passphrase);
      return records.map(({ type, id }) => ({ type, id }));
    }

    async list(type) {
      this.assertAvailable();
      validateType(type);
      const prefix = 'simplex/' + type + '/';
      const entries = await this.store.list();
      return entries.filter((entry) => entry.id.startsWith(prefix)).map((entry) => ({
        id: entry.id.slice(prefix.length),
        updatedAt: entry.updatedAt
      }));
    }

    async scan(type, passphrase) {
      this.assertAvailable();
      const entries = await this.list(type);
      if (entries.length > MAX_SCAN) throw new RangeError('Protocol record scan exceeds the safety limit.');
      const ids = entries.map((entry) => storageId(type, entry.id));
      if (typeof this.store.getMany === 'function') {
        const values = await this.store.getMany(ids, passphrase);
        return values.map((entry, index) => ({ id: entries[index].id, value: entry.value }));
      }
      const values = await Promise.all(entries.map(async (entry) => ({
        id: entry.id,
        value: await this.store.get(storageId(type, entry.id), passphrase)
      })));
      return values;
    }

    async commitRatchetStep(contactId, lockManager, createStep) {
      this.assertAvailable();
      validateId(contactId);
      if (!lockManager || typeof lockManager.run !== 'function') {
        throw new TypeError('A cross-tab ratchet lock manager is required.');
      }
      if (typeof createStep !== 'function') throw new TypeError('A ratchet step factory is required.');

      return lockManager.run(contactId, async () => {
        this.assertAvailable();
        const currentState = await this.get('ratchet', contactId);
        const step = await createStep(currentState);
        if (!step || !Object.prototype.hasOwnProperty.call(step, 'nextState') ||
            !step.pending || typeof step.pending !== 'object') {
          throw new TypeError('A ratchet step must provide nextState and a durable pending packet.');
        }
        validateId(step.pending.id);
        if (!Object.prototype.hasOwnProperty.call(step.pending, 'packet') || step.pending.packet === undefined) {
          throw new TypeError('The pending outbox packet is required.');
        }
        if (await this.get('pending', step.pending.id) !== null) {
          throw new Error('Pending packet ID already exists; refusing to overwrite the outbox.');
        }
        await this.putMany([
          { type: 'ratchet', id: contactId, value: step.nextState },
          {
            type: 'pending',
            id: step.pending.id,
            value: {
              packet: step.pending.packet,
              status: 'pending',
              createdAt: new Date().toISOString()
            }
          }
        ]);
        return { pendingId: step.pending.id };
      });
    }

    async delete(type, id) {
      this.assertAvailable();
      await this.store.delete(storageId(type, id));
    }

    async deleteMany(records) {
      this.assertAvailable();
      if (!Array.isArray(records) || records.length < 1 || records.length > MAX_SCAN) {
        throw new TypeError('Protocol delete batch must contain between 1 and 1000 records.');
      }
      const ids = records.map((record) => storageId(record.type, record.id));
      if (new Set(ids).size !== ids.length) throw new TypeError('Protocol delete batch contains duplicates.');
      await this.store.deleteMany(ids);
    }

    async deleteWhere(type, predicate, passphrase, options) {
      this.assertAvailable();
      validateType(type);
      if (typeof predicate !== 'function') throw new TypeError('A record predicate is required.');
      const settings = options || {};
      const limit = Number.isInteger(settings.limit) ? Math.min(Math.max(settings.limit, 1), MAX_SCAN) : MAX_SCAN;
      const entries = (await this.list(type)).slice(0, limit);
      const records = await Promise.all(entries.map(async (entry) => ({
        id: entry.id,
        value: await this.get(type, entry.id, passphrase)
      })));
      const matches = [];
      for (const record of records) {
        if (await predicate(record.value, record.id)) matches.push({ type, id: record.id });
      }
      if (matches.length) await this.deleteMany(matches);
      return matches.length;
    }

    async lock() {
      this.locked = true;
      if (this.store && typeof this.store.close === 'function') await this.store.close();
    }
  }

  return Object.freeze({ ProtocolRepository, recordTypes: Object.freeze(Array.from(TYPES)) });
});
