(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCProtocolRepository = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TYPES = new Set(['queue', 'contact', 'ratchet', 'pending', 'received', 'profile', 'session', 'thread']);
  const MAX_ID = 128;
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
        const hasReceiptIdentity = step.pending.agentMessageId !== undefined || step.pending.agentMessageHash !== undefined;
        if (hasReceiptIdentity && (typeof step.pending.agentMessageId !== 'bigint' ||
            step.pending.agentMessageId < 0n || step.pending.agentMessageId > 0xffffffffffffffffn ||
            !(step.pending.agentMessageHash instanceof Uint8Array) || step.pending.agentMessageHash.length !== 32)) {
          throw new TypeError('Outbox receipt identity must contain an unsigned 64-bit agent message ID and 32-byte SHA-256 hash.');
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
              contactId,
              ...(step.pending.agentMessageId !== undefined ? {
                agentMessageId: step.pending.agentMessageId,
                agentMessageHash: new Uint8Array(step.pending.agentMessageHash)
              } : {}),
              status: 'pending',
              createdAt: new Date().toISOString()
            }
          }
        ]);
        return { pendingId: step.pending.id };
      });
    }

    async beginAgentRatchetResync(contactId, lockManager, createSyncState) {
      this.assertAvailable();
      validateId(contactId);
      if (!lockManager || typeof lockManager.run !== 'function') {
        throw new TypeError('A cross-tab ratchet lock manager is required.');
      }
      if (typeof createSyncState !== 'function') {
        throw new TypeError('An authenticated ratchet synchronization state factory is required.');
      }
      return lockManager.run(contactId, async () => {
        this.assertAvailable();
        const syncId = 'ratchet-sync-' + contactId;
        const chainId = 'chain-' + contactId;
        const [currentRatchet, chainState, existingSync] = await Promise.all([
          this.get('ratchet', contactId),
          this.get('session', chainId),
          this.get('session', syncId)
        ]);
        if (!currentRatchet) {
          throw new Error('Existing authenticated Double Ratchet state is required before synchronization.');
        }
        if (!chainState || typeof chainState.nextMessageId !== 'bigint' ||
            chainState.nextMessageId < 0n || chainState.nextMessageId > 0xffffffffffffffffn ||
            !(chainState.previousHash instanceof Uint8Array) ||
            (chainState.previousHash.length !== 0 && chainState.previousHash.length !== 32) ||
            chainState.hashAlgorithm !== 'SHA-256') {
          throw new Error('The ordinary agent message chain is missing or invalid.');
        }
        if (existingSync && existingSync.ratchetSyncPending === true) {
          throw new Error('Ratchet synchronization is already pending; refusing to replace its expected state.');
        }
        // The factory must return state only after the reviewed Double Ratchet
        // implementation authenticates a real synchronization transition.
        // This repository cannot prove that an arbitrary injected factory did so.
        const result = await createSyncState(currentRatchet, chainState);
        if (!result || !Object.prototype.hasOwnProperty.call(result, 'nextState') ||
            !result.syncState || result.syncState.version !== 1 ||
            result.syncState.ratchetSyncPending !== true ||
            typeof result.syncState.lastDecryptedExternalMessageId !== 'bigint' ||
            result.syncState.lastDecryptedExternalMessageId < 0n ||
            result.syncState.lastDecryptedExternalMessageId > 0xffffffffffffffffn ||
            result.syncState.evidence !== 'authenticated-ratchet-engine') {
          throw new TypeError('Ratchet engine must provide nextState and an explicitly authenticated pending synchronization record.');
        }
        await this.putMany([
          { type: 'ratchet', id: contactId, value: result.nextState },
          { type: 'session', id: syncId, value: {
            version: 1,
            ratchetSyncPending: true,
            lastDecryptedExternalMessageId: result.syncState.lastDecryptedExternalMessageId,
            evidence: result.syncState.evidence,
            initiatedAt: new Date().toISOString()
          } }
        ]);
        return {
          status: 'pending',
          contactId,
          lastDecryptedExternalMessageId: result.syncState.lastDecryptedExternalMessageId
        };
      });
    }

    async completeAgentRatchetResync(contactId, lockManager, parsedMessage, validator) {
      this.assertAvailable();
      validateId(contactId);
      if (!lockManager || typeof lockManager.run !== 'function') {
        throw new TypeError('A cross-tab ratchet lock manager is required.');
      }
      if (!validator || typeof validator.validate !== 'function') {
        throw new TypeError('The SimpleX EREADY validator is required.');
      }

      return lockManager.run(contactId, async () => {
        this.assertAvailable();
        const syncId = 'ratchet-sync-' + contactId;
        const chainId = 'chain-' + contactId;
        const [syncState, chainState] = await Promise.all([
          this.get('session', syncId),
          this.get('session', chainId)
        ]);
        if (!syncState || syncState.version !== 1 || syncState.ratchetSyncPending !== true ||
            typeof syncState.lastDecryptedExternalMessageId !== 'bigint' ||
            syncState.lastDecryptedExternalMessageId < 0n ||
            syncState.lastDecryptedExternalMessageId > 0xffffffffffffffffn) {
          throw new Error('No valid authenticated pending ratchet synchronization state exists.');
        }
        if (!chainState || typeof chainState.nextMessageId !== 'bigint' ||
            !(chainState.previousHash instanceof Uint8Array) ||
            (chainState.previousHash.length !== 0 && chainState.previousHash.length !== 32) ||
            chainState.hashAlgorithm !== 'SHA-256') {
          throw new Error('The ordinary agent message chain is missing or invalid; refusing EREADY completion.');
        }

        // EREADY confirms the authenticated synchronization target only. It must
        // never initialize, reset, or advance the ordinary agent message chain.
        const result = validator.validate(parsedMessage, syncState);
        const completedAt = new Date().toISOString();
        await this.put('session', syncId, {
          ...syncState,
          ratchetSyncPending: false,
          completedAt,
          confirmedLastDecryptedExternalMessageId: result.lastDecryptedExternalMessageId
        });
        return {
          status: 'completed',
          contactId,
          lastDecryptedExternalMessageId: result.lastDecryptedExternalMessageId
        };
      });
    }

    async initializeAgentChain(contactId, nextMessageId, previousHash, lockManager) {
      this.assertAvailable();
      validateId(contactId);
      if (typeof nextMessageId !== 'bigint' || nextMessageId < 0n || nextMessageId > 0xffffffffffffffffn) {
        throw new TypeError('Initial SimpleX agent message ID must be an unsigned 64-bit integer.');
      }
      if (!(previousHash instanceof Uint8Array) ||
          (previousHash.length !== 0 && previousHash.length !== 32)) {
        throw new TypeError('Initial SimpleX agent previous hash must be empty or a 32-byte SHA-256 digest.');
      }
      if (!lockManager || typeof lockManager.run !== 'function') {
        throw new TypeError('A cross-tab ratchet lock manager is required.');
      }
      return lockManager.run(contactId, async () => {
        this.assertAvailable();
        const id = 'chain-' + contactId;
        if (await this.get('session', id) !== null) {
          throw new Error('SimpleX agent chain is already initialized; refusing to reset its integrity state.');
        }
        await this.put('session', id, {
          nextMessageId,
          previousHash: new Uint8Array(previousHash),
          hashAlgorithm: 'SHA-256',
          initializedAt: new Date().toISOString()
        });
        return { contactId, nextMessageId };
      });
    }

    async commitInboundRatchetStep(contactId, lockManager, delivery, createStep) {
      this.assertAvailable();
      validateId(contactId);
      if (!lockManager || typeof lockManager.run !== 'function') {
        throw new TypeError('A cross-tab ratchet lock manager is required.');
      }
      if (!delivery || typeof delivery !== 'object') {
        throw new TypeError('Inbound delivery record references are required.');
      }
      validateId(delivery.messageRecordId);
      validateId(delivery.ledgerRecordId);
      if (typeof createStep !== 'function') {
        throw new TypeError('An authenticated inbound ratchet step factory is required.');
      }

      return lockManager.run(contactId, async () => {
        this.assertAvailable();
        const [currentState, storedMessage, ledger, chainState, ratchetSyncState] = await Promise.all([
          this.get('ratchet', contactId),
          this.get('received', delivery.messageRecordId),
          this.get('session', delivery.ledgerRecordId),
          this.get('session', 'chain-' + contactId),
          this.get('session', 'ratchet-sync-' + contactId)
        ]);
        if (!storedMessage || !ledger || ledger.version !== 1) {
          throw new Error('Inbound ciphertext or delivery ledger is missing; refusing ratchet update.');
        }
        if (!(storedMessage.ciphertext instanceof Uint8Array) ||
            typeof storedMessage.queueId !== 'string' ||
            typeof storedMessage.messageId !== 'string') {
          throw new Error('Stored inbound router ciphertext metadata is invalid.');
        }
        if (!/^[a-f0-9]{48}$/.test(storedMessage.messageId) ||
            !/^[a-f0-9]{32,48}$/.test(storedMessage.queueId) ||
            ledger.messageId !== storedMessage.messageId ||
            ledger.queueId !== storedMessage.queueId ||
            delivery.messageRecordId !== 'msg-' + storedMessage.messageId ||
            delivery.ledgerRecordId !== 'ack-' + storedMessage.messageId) {
          throw new Error('Inbound ciphertext and ACK ledger do not identify the same queue delivery.');
        }
        if (ledger.status === 'processed') {
          return { status: 'duplicate', messageRecordId: delivery.messageRecordId };
        }
        if (ledger.status !== 'acknowledged') {
          throw new Error('Inbound delivery must be durably acknowledged before ratchet processing.');
        }
        if (!chainState || typeof chainState.nextMessageId !== 'bigint' ||
            chainState.nextMessageId < 0n || chainState.nextMessageId > 0xffffffffffffffffn ||
            !(chainState.previousHash instanceof Uint8Array) ||
            (chainState.previousHash.length !== 0 && chainState.previousHash.length !== 32) ||
            chainState.hashAlgorithm !== 'SHA-256') {
          throw new Error('Persisted SimpleX agent chain state is missing or invalid; refusing inbound processing.');
        }

        // The injected factory must perform router-layer decryption, authenticated
        // agent-envelope validation and E2EE/ratchet decryption using reviewed
        // protocol implementations. No state changes if any stage throws.
        const step = await createStep(currentState, storedMessage, chainState, ratchetSyncState);
        if (!step || !Object.prototype.hasOwnProperty.call(step, 'nextState') ||
            !step.message || typeof step.message !== 'object' ||
            Array.isArray(step.message)) {
          throw new TypeError('An inbound ratchet step must provide nextState and a decoded message record.');
        }
        const timestamp = new Date().toISOString();
        const nextReceived = {
          ...storedMessage,
          status: 'processed',
          message: step.message,
          processedAt: timestamp
        };
        const nextLedger = {
          ...ledger,
          status: 'processed',
          processedAt: timestamp
        };
        const records = [
          { type: 'ratchet', id: contactId, value: step.nextState },
          { type: 'received', id: delivery.messageRecordId, value: nextReceived },
          { type: 'session', id: delivery.ledgerRecordId, value: nextLedger }
        ];
        {
          if (!step.chainState || typeof step.chainState.nextMessageId !== 'bigint' ||
              step.chainState.nextMessageId < 0n || step.chainState.nextMessageId > 0xffffffffffffffffn ||
              !(step.chainState.previousHash instanceof Uint8Array) ||
              step.chainState.previousHash.length !== 32 ||
              step.chainState.hashAlgorithm !== 'SHA-256') {
            throw new TypeError('Next SimpleX agent chain state is invalid.');
          }
          // A successfully processed serialized agent message advances exactly one
          // sequence position and always produces a 32-byte SHA-256 chain digest.
          // Never allow an injected decryptor to skip, rewind, or reset the chain.
          if (chainState.nextMessageId === 0xffffffffffffffffn ||
              step.chainState.nextMessageId !== chainState.nextMessageId + 1n) {
            throw new Error('Next SimpleX agent message ID is not the exact successor; refusing to advance the chain.');
          }
          records.push({ type: 'session', id: 'chain-' + contactId, value: step.chainState });
        if (step.threadRecord !== undefined) {
          const thread = step.threadRecord;
          if (!thread || typeof thread !== 'object' || !Number.isSafeInteger(thread.contactId) ||
              thread.contactId < 1 || !(thread.ciphertext instanceof Uint8Array) ||
              thread.ciphertext.byteLength < 1 || thread.ciphertext.byteLength > 256 * 1024 ||
              !Number.isSafeInteger(thread.createdAt) || thread.createdAt < 0) {
            throw new TypeError('Authenticated thread ciphertext record is invalid.');
          }
          const threadMessageId = storedMessage.messageId;
          const threadId = thread.contactId + '/' + threadMessageId;
          const binary = Array.from(thread.ciphertext, (byte) => String.fromCharCode(byte)).join('');
          records.push({
            type: 'thread',
            id: threadId,
            value: {
              schema: 1,
              contactId: thread.contactId,
              messageId: threadMessageId,
              direction: 'inbound',
              ciphertext: btoa(binary),
              createdAt: thread.createdAt,
              deliveryState: 'received'
            }
          });
        }
        if (step.agentMessage && step.agentMessage.type === 'ratchet_ready') {
          const completion = step.ereadyCompletion;
          if (!ratchetSyncState || ratchetSyncState.version !== 1 ||
              ratchetSyncState.ratchetSyncPending !== true ||
              !completion || completion.accepted !== true ||
              completion.ratchetSyncPending !== false ||
              typeof completion.lastDecryptedExternalMessageId !== 'bigint' ||
              completion.lastDecryptedExternalMessageId !== ratchetSyncState.lastDecryptedExternalMessageId) {
            throw new Error('Inbound EREADY has no matching authenticated pending ratchet synchronization; refusing commit.');
          }
          records.push({ type: 'session', id: 'ratchet-sync-' + contactId, value: {
            ...ratchetSyncState,
            ratchetSyncPending: false,
            completedAt: timestamp,
            confirmedLastDecryptedExternalMessageId: completion.lastDecryptedExternalMessageId
          } });
        } else if (step.ereadyCompletion) {
          throw new Error('Unexpected EREADY completion on a non-EREADY agent message.');
        }
        }
        if (step.additionalRecords !== undefined) {
          if (!Array.isArray(step.additionalRecords) || step.additionalRecords.length > 255) {
            throw new TypeError('Additional authenticated inbound records must be a bounded array.');
          }
          for (const record of step.additionalRecords) {
            if (!record || record.type !== 'pending' || !record.value ||
                record.value.contactId !== contactId ||
                record.value.status !== 'acknowledged' || record.value.receiptVerified !== true ||
                typeof record.value.agentMessageId !== 'bigint' ||
                record.value.agentMessageId < 0n || record.value.agentMessageId > 0xffffffffffffffffn ||
                !(record.value.agentMessageHash instanceof Uint8Array) ||
                record.value.agentMessageHash.byteLength !== 32 ||
                !(record.value.receiptInfo instanceof Uint8Array)) {
              throw new TypeError('Only fully correlated, verified outbox receipt updates for this contact may join the inbound ratchet transaction.');
            }
            const previousOutbox = await this.get('pending', record.id);
            if (!previousOutbox || previousOutbox.contactId !== contactId ||
                !['sending', 'awaiting_ack', 'unknown'].includes(previousOutbox.status) ||
                previousOutbox.agentMessageId !== record.value.agentMessageId ||
                !(previousOutbox.agentMessageHash instanceof Uint8Array) ||
                previousOutbox.agentMessageHash.byteLength !== 32 ||
                previousOutbox.agentMessageHash.some((byte, index) => byte !== record.value.agentMessageHash[index])) {
              throw new Error('Verified receipt update does not match an existing eligible outbox record; refusing inbound commit.');
            }
          }
          records.push(...step.additionalRecords);
        }
        await this.putMany(records);
        return { status: 'processed', messageRecordId: delivery.messageRecordId };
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
