(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCEncryptedThreadStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_MESSAGES = 500;
  const MAX_CIPHERTEXT_BYTES = 256 * 1024;
  const ID_RE = /^[A-Za-z0-9_-]{16,96}$/;

  function validateContactId(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('A valid contact ID is required.');
  }
  function validateMessage(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) throw new TypeError('Encrypted message must be an object.');
    if (typeof message.messageId !== 'string' || !ID_RE.test(message.messageId)) throw new TypeError('Message ID is invalid.');
    if (message.direction !== 'inbound' && message.direction !== 'outbound') throw new TypeError('Message direction is invalid.');
    if (!(message.ciphertext instanceof Uint8Array) || message.ciphertext.length < 1 || message.ciphertext.length > MAX_CIPHERTEXT_BYTES) {
      throw new TypeError('Ciphertext must be a bounded non-empty Uint8Array.');
    }
    if (!Number.isSafeInteger(message.createdAt) || message.createdAt < 0) throw new TypeError('Message timestamp is invalid.');
    if (!['queued', 'sent', 'received', 'acknowledged', 'failed'].includes(message.deliveryState)) throw new TypeError('Delivery state is invalid.');
  }
  function snapshotMessage(message) {
    validateMessage(message);
    return Object.freeze({
      messageId: message.messageId,
      direction: message.direction,
      ciphertext: new Uint8Array(message.ciphertext),
      createdAt: message.createdAt,
      deliveryState: message.deliveryState
    });
  }

  function snapshotReceipt(value) {
    const seen = new WeakSet();
    const budget = { nodes: 0, bytes: 0 };
    function reserve(bytes) {
      budget.bytes += bytes;
      if (budget.bytes > 65536) throw new TypeError('Receipt metadata exceeds the 64 KiB safety limit.');
    }
    function clone(input, depth) {
      if (input === null || typeof input === 'boolean' || typeof input === 'bigint') return input;
      if (typeof input === 'number') {
        if (!Number.isFinite(input)) throw new TypeError('Receipt metadata numbers must be finite.');
        return input;
      }
      if (typeof input === 'string') {
        if (input.length > 16384) throw new TypeError('Receipt metadata exceeds the safety limit.');
        reserve(input.length * 2);
        return input;
      }
      if (typeof input !== 'object' || depth > 12) {
        throw new TypeError('Receipt metadata contains an unsupported value.');
      }
      budget.nodes += 1;
      if (budget.nodes > 512 || seen.has(input)) {
        throw new TypeError('Receipt metadata is cyclic or exceeds the safety limit.');
      }
      if (input instanceof Uint8Array) {
        reserve(input.byteLength);
        return new Uint8Array(input);
      }
      if (input instanceof ArrayBuffer) {
        reserve(input.byteLength);
        return input.slice(0);
      }
      if (input instanceof DataView) {
        reserve(input.byteLength);
        const buffer = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
        return new DataView(buffer);
      }
      if (ArrayBuffer.isView(input)) {
        throw new TypeError('Receipt metadata supports only Uint8Array and DataView binary values.');
      }
      const isArray = Array.isArray(input);
      if (!isArray) {
        const prototype = Object.getPrototypeOf(input);
        if (prototype !== Object.prototype && prototype !== null) {
          throw new TypeError('Receipt metadata must contain only plain objects.');
        }
      }
      seen.add(input);
      let copy;
      if (isArray) {
        if (input.length > 128) throw new TypeError('Receipt metadata array exceeds the safety limit.');
        const descriptors = Object.getOwnPropertyDescriptors(input);
        copy = [];
        for (let index = 0; index < input.length; index += 1) {
          const descriptor = descriptors[String(index)];
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Receipt metadata arrays cannot contain holes or accessors.');
          }
          copy.push(clone(descriptor.value, depth + 1));
        }
        if (Reflect.ownKeys(input).some((key) => key !== 'length' &&
            !(typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < input.length))) {
          throw new TypeError('Receipt metadata arrays cannot contain extra properties.');
        }
      } else {
        const descriptors = Object.getOwnPropertyDescriptors(input);
        const keys = Reflect.ownKeys(descriptors);
        if (keys.length > 128 || keys.some((key) => typeof key !== 'string')) {
          throw new TypeError('Receipt metadata object exceeds the safety limit.');
        }
        copy = Object.create(null);
        keys.forEach((key) => {
          const descriptor = descriptors[key];
          if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Receipt metadata accessors are not supported.');
          }
          reserve(key.length * 2);
          copy[key] = clone(descriptor.value, depth + 1);
        });
      }
      seen.delete(input);
      return Object.freeze(copy);
    }
    if (!value || typeof value !== 'object') throw new TypeError('An authenticated receipt object is required.');
    return clone(value, 0);
  }

  function recordId(contactId, messageId) {
    return 'simplex/thread/' + contactId + '/' + messageId;
  }
  function toBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  function fromBase64(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_CIPHERTEXT_BYTES * 4 / 3) + 4) throw new TypeError('Stored ciphertext encoding is invalid.');
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    if (!bytes.length || bytes.length > MAX_CIPHERTEXT_BYTES) throw new TypeError('Stored ciphertext size is invalid.');
    return bytes;
  }

  class EncryptedThreadStore {
    constructor(options) {
      const settings = options || {};
      if (!settings.sessionStore || typeof settings.sessionStore.get !== 'function' ||
          typeof settings.sessionStore.put !== 'function' || typeof settings.sessionStore.list !== 'function') {
        throw new TypeError('An unlocked encrypted vault session is required.');
      }
      if (typeof settings.withLock !== 'function') throw new TypeError('A per-contact exclusive lock is required.');
      this.store = settings.sessionStore;
      this.withLock = settings.withLock;
      this.verifyReceipt = typeof settings.verifyReceipt === 'function' ? settings.verifyReceipt : null;
    }

    async append(contactId, message) {
      validateContactId(contactId);
      const snapshot = snapshotMessage(message);
      const id = recordId(contactId, snapshot.messageId);
      return this.withLock('chat-contact-' + contactId, async () => {
        const existing = await this.store.get(id);
        if (existing) return { duplicate: true, id };
        const encoded = {
          schema: 1,
          contactId,
          messageId: snapshot.messageId,
          direction: snapshot.direction,
          ciphertext: toBase64(snapshot.ciphertext),
          createdAt: snapshot.createdAt,
          deliveryState: snapshot.deliveryState
        };
        const rows = (await this.store.list()).filter((row) => row.id.startsWith('simplex/thread/' + contactId + '/'));
        if (rows.length >= MAX_MESSAGES) throw new Error('This local thread reached its retention limit. Archive or remove older messages before adding more.');
        await this.store.put(id, encoded);
        return { duplicate: false, id };
      });
    }

    async appendMany(contactId, messages) {
      validateContactId(contactId);
      if (!Array.isArray(messages) || messages.length < 1 || messages.length > 100) {
        throw new TypeError('A batch must contain between 1 and 100 messages.');
      }
      if (typeof this.store.putMany !== 'function') {
        throw new Error('Atomic encrypted vault batch writes are required for multi-message append.');
      }
      const snapshots = messages.map(snapshotMessage);
      const seen = new Set();
      snapshots.forEach((message) => {
        if (seen.has(message.messageId)) throw new TypeError('Message batch contains duplicate IDs.');
        seen.add(message.messageId);
      });
      return this.withLock('chat-contact-' + contactId, async () => {
        const prefix = 'simplex/thread/' + contactId + '/';
        const rows = (await this.store.list()).filter((row) => row.id.startsWith(prefix));
        const existingIds = new Set(rows.map((row) => row.id.slice(prefix.length)));
        const additions = snapshots.filter((message) => !existingIds.has(message.messageId));
        if (rows.length + additions.length > MAX_MESSAGES) {
          throw new Error('This local thread reached its retention limit. Archive or remove older messages before adding more.');
        }
        if (additions.length) {
          const records = additions.map((message) => ({
            id: recordId(contactId, message.messageId),
            value: {
              schema: 1,
              contactId,
              messageId: message.messageId,
              direction: message.direction,
              ciphertext: toBase64(message.ciphertext),
              createdAt: message.createdAt,
              deliveryState: message.deliveryState
            }
          }));
          await this.store.putMany(records);
        }
        return Object.freeze({
          inserted: additions.length,
          duplicates: snapshots.length - additions.length,
          ids: Object.freeze(additions.map((message) => recordId(contactId, message.messageId)))
        });
      });
    }

    async list(contactId, limit) {
      validateContactId(contactId);
      const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(MAX_MESSAGES, limit)) : 100;
      const prefix = 'simplex/thread/' + contactId + '/';
      return this.withLock('chat-contact-' + contactId, async () => {
        const ids = (await this.store.list()).filter((row) => row.id.startsWith(prefix)).map((row) => row.id);
        const records = await Promise.all(ids.map((id) => this.store.get(id)));
        return records.filter((record) => record && record.schema === 1 && record.contactId === contactId)
          .sort((a, b) => a.createdAt - b.createdAt || a.messageId.localeCompare(b.messageId))
          .slice(-count)
          .map((record) => ({
            messageId: record.messageId,
            direction: record.direction,
            ciphertext: fromBase64(record.ciphertext),
            createdAt: record.createdAt,
            deliveryState: record.deliveryState
          }));
      });
    }

    async updateDelivery(contactId, messageId, nextState, receipt) {
      validateContactId(contactId);
      if (typeof messageId !== 'string' || !ID_RE.test(messageId)) throw new TypeError('Message ID is invalid.');
      if (!['queued', 'sent', 'received', 'acknowledged', 'failed'].includes(nextState)) throw new TypeError('Delivery state is invalid.');
      const id = recordId(contactId, messageId);
      const receiptSnapshot = (nextState === 'received' || nextState === 'acknowledged') && receipt
        ? snapshotReceipt(receipt)
        : null;
      return this.withLock('chat-contact-' + contactId, async () => {
        const record = await this.store.get(id);
        if (!record || record.contactId !== contactId) return false;
        const allowed = {
          queued: ['sent', 'failed'],
          sent: ['received', 'acknowledged', 'failed'],
          received: ['acknowledged'],
          acknowledged: [],
          failed: ['queued']
        };
        if (record.deliveryState === nextState) return true;
        if (!allowed[record.deliveryState] || !allowed[record.deliveryState].includes(nextState)) {
          throw new Error('Invalid message delivery-state transition.');
        }
        if (nextState === 'received' || nextState === 'acknowledged') {
          if (!this.verifyReceipt || !receiptSnapshot || await this.verifyReceipt({ contactId, messageId, nextState, receipt: receiptSnapshot, record: Object.freeze({ ...record }) }) !== true) {
            throw new Error('An authenticated SMP delivery receipt is required for this state transition.');
          }
        }
        record.deliveryState = nextState;
        await this.store.put(id, record);
        return true;
      });
    }
  }

  return Object.freeze({ EncryptedThreadStore, maxMessages: MAX_MESSAGES, maxCiphertextBytes: MAX_CIPHERTEXT_BYTES });
});
