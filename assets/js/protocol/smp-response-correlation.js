(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpResponseCorrelation = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_PENDING = 4096;
  const RESPONSE_TAGS = Object.freeze([
    'IDS', 'LNK', 'SOK', 'SOKS', 'MSG', 'ALLS', 'NID', 'NMSG',
    'PKEY', 'RRES', 'PRES', 'END', 'ENDS', 'DELD', 'INFO',
    'OK', 'ERR', 'PONG', 'RNAME'
  ]);
  const RESPONSE_SET = new Set(RESPONSE_TAGS);

  function ownData(object, name, fallback) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('Correlation record must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Correlation record must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Correlation records must not contain accessor properties.');
    }
    return descriptor.value;
  }

  function bytes(value, name, allowEmpty) {
    if (!(value instanceof Uint8Array)) throw new TypeError(name + ' must be a Uint8Array.');
    if (!allowEmpty && value.byteLength === 0) throw new RangeError(name + ' must not be empty.');
    return value.slice();
  }

  function keyOf(id) {
    let result = '';
    for (let i = 0; i < id.length; i += 1) result += id[i].toString(16).padStart(2, '0');
    return result;
  }

  function create(options) {
    const settings = options || {};
    const maxPending = ownData(settings, 'maxPending', MAX_PENDING);
    if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > MAX_PENDING) {
      throw new RangeError('maxPending must be between 1 and 4096.');
    }
    const pending = new Map();

    function register(record) {
      const correlationId = bytes(ownData(record, 'correlationId'), 'Correlation ID', false);
      if (correlationId.byteLength !== 24) throw new RangeError('SMP request correlation IDs must be exactly 24 bytes.');
      const expectedTagsValue = ownData(record, 'expectedTags');
      if (!Array.isArray(expectedTagsValue) || expectedTagsValue.length === 0 || expectedTagsValue.length > RESPONSE_TAGS.length) {
        throw new TypeError('At least one expected router response tag is required.');
      }
      const expectedTags = [];
      for (let i = 0; i < expectedTagsValue.length; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(expectedTagsValue, i)) throw new TypeError('Expected response tags must not be sparse.');
        const descriptor = Object.getOwnPropertyDescriptor(expectedTagsValue, String(i));
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
          throw new TypeError('Expected response tags must use own data properties.');
        }
        const tag = descriptor.value;
        if (typeof tag !== 'string' || !RESPONSE_SET.has(tag) || expectedTags.includes(tag)) {
          throw new TypeError('Expected response tags must be unique known SMP router tags.');
        }
        expectedTags.push(tag);
      }
      const entityIdValue = ownData(record, 'entityId', new Uint8Array(0));
      const entityId = bytes(entityIdValue, 'Entity ID', true);
      const key = keyOf(correlationId);
      if (pending.has(key)) throw new Error('SMP correlation ID is already pending.');
      if (pending.size >= maxPending) throw new Error('SMP pending response limit reached.');
      pending.set(key, Object.freeze({
        correlationId,
        expectedTags: Object.freeze(expectedTags),
        entityId
      }));
      return key;
    }

    function resolve(response) {
      const correlationId = bytes(ownData(response, 'correlationId'), 'Response correlation ID', true);
      const tag = ownData(response, 'tag');
      const entityId = bytes(ownData(response, 'entityId'), 'Response entity ID', true);
      if (typeof tag !== 'string' || !RESPONSE_SET.has(tag)) throw new TypeError('Unknown SMP router response tag.');
      if (correlationId.byteLength === 0) {
        return Object.freeze({ kind: 'notification', matched: false, request: null });
      }
      if (correlationId.byteLength !== 24) throw new RangeError('SMP response correlation IDs must be empty or exactly 24 bytes.');
      const key = keyOf(correlationId);
      const request = pending.get(key);
      if (!request) return Object.freeze({ kind: 'unmatched', matched: false, request: null });
      if (!request.expectedTags.includes(tag)) {
        throw new Error('SMP response tag does not match the registered request.');
      }
      if (request.entityId.byteLength > 0 && keyOf(request.entityId) !== keyOf(entityId)) {
        throw new Error('SMP response entity ID does not match the registered request.');
      }
      pending.delete(key);
      return Object.freeze({
        kind: 'response',
        matched: true,
        request: Object.freeze({
          correlationId: request.correlationId.slice(),
          entityId: request.entityId.slice(),
          expectedTags: request.expectedTags.slice()
        })
      });
    }

    function cancel(correlationId) {
      const id = bytes(correlationId, 'Correlation ID', false);
      if (id.byteLength !== 24) throw new RangeError('SMP request correlation IDs must be exactly 24 bytes.');
      return pending.delete(keyOf(id));
    }

    return Object.freeze({
      register,
      resolve,
      cancel,
      has: (id) => {
        const copy = bytes(id, 'Correlation ID', false);
        if (copy.byteLength !== 24) throw new RangeError('SMP request correlation IDs must be exactly 24 bytes.');
        return pending.has(keyOf(copy));
      },
      size: () => pending.size,
      clear: () => pending.clear()
    });
  }

  return Object.freeze({ create, responseTags: RESPONSE_TAGS, maxPending: MAX_PENDING });
});
