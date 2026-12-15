(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueSecurityState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_PREFIX = 'smp-sender-state-';
  const STATES = Object.freeze(['unsecured', 'secured', 'deleted']);

  function ownData(object, name, fallback) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('Queue security value must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Queue security value must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Queue security value must not contain accessor properties.');
    }
    return descriptor.value;
  }

  function copyQueueId(value) {
    if (!(value instanceof Uint8Array) || value.byteLength < 16 || value.byteLength > 24) {
      throw new RangeError('Sender queue ID must contain 16–24 bytes.');
    }
    return value.slice();
  }

  function keyOf(id) {
    let key = '';
    for (let i = 0; i < id.length; i += 1) key += id[i].toString(16).padStart(2, '0');
    return key;
  }

  function queueStorageId(key) {
    return STORAGE_PREFIX + key;
  }

  function decodeStoredRecord(record) {
    const id = ownData(record, 'id');
    const value = ownData(record, 'value');
    return decodeStoredValue(id, value);
  }

  function decodeStoredValue(id, value) {
    if (typeof id !== 'string' || !id.startsWith(STORAGE_PREFIX)) {
      throw new TypeError('Persisted sender queue record has an invalid storage ID.');
    }
    const key = id.slice(STORAGE_PREFIX.length);
    if (!/^(?:[0-9a-f]{2}){16,24}$/.test(key)) {
      throw new TypeError('Persisted sender queue record has an invalid queue key.');
    }
    if (ownData(value, 'schemaVersion') !== 1) {
      throw new TypeError('Unsupported persisted sender queue state schema.');
    }
    const queueId = copyQueueId(ownData(value, 'queueId'));
    if (keyOf(queueId) !== key) {
      throw new TypeError('Persisted sender queue ID does not match its storage key.');
    }
    const state = ownData(value, 'state');
    const sequence = ownData(value, 'sequence');
    if (!STATES.includes(state) || !Number.isSafeInteger(sequence) || sequence < 1) {
      throw new TypeError('Persisted sender queue lifecycle state is invalid.');
    }
    return { key, record: Object.freeze({ state, sequence }) };
  }

  function create(options) {
    const verifyEvent = ownData(options, 'verifyEvent');
    const repository = ownData(options, 'repository', null);
    const lockManager = ownData(options, 'lockManager', null);
    const channel = ownData(options, 'channel', null);
    if (typeof verifyEvent !== 'function') {
      throw new TypeError('A trusted asynchronous queue-event verifier is required.');
    }
    if (repository !== null && (!repository || typeof repository.scan !== 'function' ||
        typeof repository.get !== 'function' || typeof repository.put !== 'function')) {
      throw new TypeError('Persistent queue state requires an unlocked encrypted protocol repository.');
    }
    if (repository !== null && (!lockManager || typeof lockManager.run !== 'function')) {
      throw new TypeError('Persistent queue state requires a cross-tab lock manager.');
    }
    if (repository !== null && (!channel || typeof channel.postMessage !== 'function' ||
        typeof channel.addEventListener !== 'function' || typeof channel.removeEventListener !== 'function')) {
      throw new TypeError('Persistent queue state requires a cross-tab invalidation channel.');
    }

    const records = new Map();
    const pendingByQueue = new Map();
    const staleKeys = new Set();
    let readyComplete = repository === null;

    async function restore() {
      if (!repository) return;
      const stored = await repository.scan('queue');
      if (!Array.isArray(stored)) throw new TypeError('Encrypted queue repository returned an invalid scan result.');
      const restored = new Map();
      for (const entry of stored) {
        const id = ownData(entry, 'id');
        if (typeof id !== 'string' || !id.startsWith(STORAGE_PREFIX)) continue;
        const decoded = decodeStoredRecord(entry);
        if (restored.has(decoded.key)) throw new Error('Duplicate persisted sender queue state was detected.');
        restored.set(decoded.key, decoded.record);
      }
      for (const [key, record] of restored) records.set(key, record);
      readyComplete = true;
    }

    const ready = restore();

    function onCrossTabChange(message) {
      const data = message && message.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      let type;
      let key;
      try {
        type = ownData(data, 'type');
        key = ownData(data, 'queueKey');
      } catch (error) { return; }
      // Broadcast messages only invalidate local cache; they never carry trusted state.
      if (type === 'pfcc-smp-queue-state-changed' && typeof key === 'string' &&
          /^(?:[0-9a-f]{2}){16,24}$/.test(key)) staleKeys.add(key);
    }

    if (channel) channel.addEventListener('message', onCrossTabChange);

    function assertReady() {
      if (!readyComplete) throw new Error('Sender queue security state is not ready; await its ready promise first.');
    }

    function getState(queueId) {
      assertReady();
      const id = copyQueueId(queueId);
      const key = keyOf(id);
      if (staleKeys.has(key)) return null;
      const record = records.get(key);
      if (!record || record.state === 'deleted') return null;
      return record.state;
    }

    function serializeQueue(key, operation) {
      const previous = pendingByQueue.get(key) || Promise.resolve();
      const current = previous.catch(() => {}).then(operation);
      pendingByQueue.set(key, current);
      return current.finally(() => {
        if (pendingByQueue.get(key) === current) pendingByQueue.delete(key);
      });
    }

    async function applyEvent(event) {
      await ready;
      const type = ownData(event, 'type');
      const queueId = copyQueueId(ownData(event, 'queueId'));
      const sequence = ownData(event, 'sequence');
      const proof = ownData(event, 'proof');
      if (!Number.isSafeInteger(sequence) || sequence < 1) {
        throw new RangeError('Authenticated queue event sequence must be a positive safe integer.');
      }
      if (!(proof instanceof Uint8Array) || proof.byteLength === 0 || proof.byteLength > 16384) {
        throw new RangeError('Authenticated queue event proof must contain 1–16,384 bytes.');
      }
      if (!['sender_queue_created', 'sender_queue_secured', 'sender_queue_deleted'].includes(type)) {
        throw new TypeError('Unsupported authenticated sender queue event.');
      }

      const key = keyOf(queueId);
      return serializeQueue(key, async () => {
        const operation = async () => {
          // Re-read the encrypted record while holding the cross-tab lock. A
          // second tab may have advanced this queue since this instance restored.
          if (repository) {
            const stored = await repository.get('queue', queueStorageId(key));
            if (stored === null || stored === undefined) records.delete(key);
            else records.set(key, decodeStoredValue(queueStorageId(key), stored).record);
            staleKeys.delete(key);
          }
        const previous = records.get(key);
        if (previous && sequence <= previous.sequence) {
          throw new Error('Sender queue event sequence must strictly increase; replay rejected.');
        }

        let nextState;
        if (type === 'sender_queue_created') {
          if (previous) throw new Error('Sender queue creation cannot replace an existing queue lifecycle.');
          nextState = 'unsecured';
        } else if (type === 'sender_queue_secured') {
          if (!previous || previous.state !== 'unsecured') {
            throw new Error('Only an existing unsecured sender queue can become secured.');
          }
          nextState = 'secured';
        } else {
          if (!previous || previous.state === 'deleted') {
            throw new Error('Only an existing sender queue can be deleted.');
          }
          nextState = 'deleted';
        }

        const verificationInput = Object.freeze({
          type,
          queueId: queueId.slice(),
          sequence,
          proof: proof.slice()
        });
        const verified = await verifyEvent(verificationInput);
        if (verified !== true) throw new Error('Sender queue event was not cryptographically verified.');

        // Persist the authenticated transition before publishing it to synchronous SEND checks.
        if (repository) {
          await repository.put('queue', queueStorageId(key), {
            schemaVersion: 1,
            queueId: queueId.slice(),
            state: nextState,
            sequence
          });
        }
        records.set(key, Object.freeze({ state: nextState, sequence }));
        staleKeys.delete(key);
        if (channel) channel.postMessage({ type: 'pfcc-smp-queue-state-changed', queueKey: key });
        return Object.freeze({ state: nextState, sequence });
        };
        if (repository) return lockManager.run('smp-queue-' + key, operation);
        return operation();
      });
    }

    return Object.freeze({ ready, getState, applyEvent });
  }

  return Object.freeze({ create });
});
