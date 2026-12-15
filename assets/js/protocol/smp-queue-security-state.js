(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueSecurityState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function ownData(object, name, fallback) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('Queue security event must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Queue security event must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Queue security event must not contain accessor properties.');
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

  function create(options) {
    const verifyEvent = ownData(options, 'verifyEvent');
    if (typeof verifyEvent !== 'function') {
      throw new TypeError('A trusted asynchronous queue-event verifier is required.');
    }

    const records = new Map();

    function getState(queueId) {
      const id = copyQueueId(queueId);
      const record = records.get(keyOf(id));
      if (!record || record.state === 'deleted') return null;
      return record.state;
    }

    async function applyEvent(event) {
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

      // Re-check after awaiting verification so concurrent events cannot roll state back.
      const current = records.get(key);
      if (current !== previous) {
        throw new Error('Sender queue lifecycle changed during event verification; retry with fresh state.');
      }
      records.set(key, Object.freeze({ state: nextState, sequence }));
      return Object.freeze({ state: nextState, sequence });
    }

    return Object.freeze({ getState, applyEvent });
  }

  return Object.freeze({ create });
});
