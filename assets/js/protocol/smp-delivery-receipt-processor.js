(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpDeliveryReceiptProcessor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function bytesOf(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError(label + ' must be binary data.');
  }

  function equalBytes(left, right) {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
    return difference === 0;
  }

  function cloneRecordValue(value, seen) {
    if (value === null || typeof value !== 'object') return value;
    const references = seen || new WeakMap();
    if (references.has(value)) return references.get(value);
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (ArrayBuffer.isView(value)) {
      return new value.constructor(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
    }
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) {
      const copy = [];
      references.set(value, copy);
      value.forEach((item) => copy.push(cloneRecordValue(item, references)));
      return copy;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Outbox receipt record contains an unsupported object value.');
    }
    const copy = Object.create(prototype);
    references.set(value, copy);
    Object.keys(value).forEach((key) => {
      copy[key] = cloneRecordValue(value[key], references);
    });
    return copy;
  }

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    const lockManager = settings.lockManager;
    const outboxState = settings.outboxState;
    if (!repository || typeof repository.scan !== 'function' || typeof repository.putMany !== 'function') {
      throw new TypeError('An encrypted protocol repository with scan and atomic putMany support is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab contact lock manager is required.');
    }
    if (!outboxState || typeof outboxState.deliveryOutcome !== 'function') {
      throw new TypeError('The SMP outbox state machine is required.');
    }

    // Call only with A_RCVD receipts extracted from an authenticated, decrypted
    // SimpleX Agent Protocol message. This module does not authenticate the input.
    async function prepare(contactId, receipts) {
      if (typeof contactId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(contactId)) {
        throw new TypeError('A valid local contact ID is required.');
      }
      if (!Array.isArray(receipts) || receipts.length < 1 || receipts.length > 255) {
        throw new TypeError('A non-empty authenticated delivery receipt list is required.');
      }
      const seen = new Set();
      let totalReceiptBytes = 0;
      const normalized = receipts.map((receipt) => {
        if (!receipt || typeof receipt.agentMessageId !== 'bigint' ||
            receipt.agentMessageId < 0n || receipt.agentMessageId > 0xffffffffffffffffn) {
          throw new TypeError('Delivery receipt must contain an unsigned 64-bit agent message ID.');
        }
        const messageHash = bytesOf(receipt.messageHash, 'Receipt message hash').slice();
        if (messageHash.length !== 32) {
          throw new RangeError('Receipt message hash must be exactly 32 bytes (SHA-256).');
        }
        const receiptInfo = bytesOf(receipt.receiptInfo, 'Receipt info').slice();
        // Bound untrusted decoded receipt metadata before it reaches encrypted
        // IndexedDB writes. The batch cap also bounds aggregate allocation.
        if (receiptInfo.byteLength > 4096) {
          throw new RangeError('Receipt info exceeds the 4 KiB safety limit.');
        }
        totalReceiptBytes += messageHash.byteLength + receiptInfo.byteLength;
        if (totalReceiptBytes > 64 * 1024) {
          throw new RangeError('Delivery receipt batch exceeds the 64 KiB safety limit.');
        }
        const key = receipt.agentMessageId.toString();
        if (seen.has(key)) throw new SyntaxError('Duplicate agent message ID in delivery receipt batch.');
        seen.add(key);
        return { agentMessageId: receipt.agentMessageId, messageHash, receiptInfo };
      });

      const apply = async () => {
        const pending = await repository.scan('pending');
        const result = { acknowledged: [], alreadyAcknowledged: [], unmatched: [], hashMismatch: [] };
        const writes = [];
        for (const receipt of normalized) {
          const sameId = pending.filter((entry) => entry.value &&
            entry.value.contactId === contactId &&
            typeof entry.value.agentMessageId === 'bigint' &&
            entry.value.agentMessageId === receipt.agentMessageId);
          if (!sameId.length) {
            result.unmatched.push(receipt.agentMessageId);
            continue;
          }
          if (sameId.length !== 1) {
            throw new Error('Multiple outbox records claim the same agent message ID; refusing receipt correlation.');
          }
          const entry = sameId[0];
          const storedHash = entry.value.agentMessageHash;
          if (!(storedHash instanceof Uint8Array) || !equalBytes(storedHash, receipt.messageHash)) {
            result.hashMismatch.push(receipt.agentMessageId);
            continue;
          }
          if (entry.value.status === 'acknowledged') {
            result.alreadyAcknowledged.push(receipt.agentMessageId);
            continue;
          }
          const record = { ...entry.value, id: entry.id };
          const acknowledged = outboxState.deliveryOutcome(
            record,
            'acknowledged',
            'Authenticated SimpleX A_RCVD receipt matched agent message ID and SHA-256 hash'
          );
          writes.push({
            type: 'pending',
            id: entry.id,
            value: {
              ...cloneRecordValue(entry.value),
              status: 'acknowledged',
              acknowledgedAt: acknowledged.updatedAt,
              receiptInfo: receipt.receiptInfo.slice(),
              receiptVerified: true
            }
          });
          result.acknowledged.push(receipt.agentMessageId);
        }
        // All matching receipts are committed together. If IndexedDB rejects
        // the transaction, no subset of this receipt batch is acknowledged.
        const frozenResult = Object.freeze({
          acknowledged: Object.freeze(result.acknowledged.slice()),
          alreadyAcknowledged: Object.freeze(result.alreadyAcknowledged.slice()),
          unmatched: Object.freeze(result.unmatched.slice()),
          hashMismatch: Object.freeze(result.hashMismatch.slice())
        });
        // Typed arrays cannot be made immutable with Object.freeze in supported
        // browsers. Keep the staged records private and return fresh byte copies
        // on every access so a caller cannot mutate the transaction payload
        // between verification and the repository's atomic commit.
        return Object.freeze({
          get writes() {
            return writes.map((write) => Object.freeze({
              type: write.type,
              id: write.id,
              value: Object.freeze(cloneRecordValue(write.value))
            }));
          },
          result: frozenResult
        });
      };
      return apply();
    }

    async function process(contactId, receipts, options) {
      const apply = async () => {
        const prepared = await prepare(contactId, receipts);
        if (prepared.writes.length) await repository.putMany(prepared.writes);
        return prepared.result;
      };
      if (options && options.lockHeld === true) return apply();
      return lockManager.run(contactId, apply);
    }

    return Object.freeze({ process, prepare });
  }

  return Object.freeze({ create });
});
