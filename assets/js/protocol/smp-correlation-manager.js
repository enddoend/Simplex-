(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCorrelationManager = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CORRELATION_BYTES = 24;
  const DEFAULT_TIMEOUT_MS = 15000;
  const MAX_TIMEOUT_MS = 120000;
  const DEFAULT_MAX_PENDING = 64;
  const MAX_PENDING_LIMIT = 4096;

  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('Correlation ID must be binary data.');
  }

  function keyOf(value) {
    const bytes = asBytes(value);
    if (bytes.byteLength !== CORRELATION_BYTES) {
      throw new RangeError('Correlation ID must be exactly 24 bytes.');
    }
    let key = '';
    for (let i = 0; i < bytes.length; i += 1) key += bytes[i].toString(16).padStart(2, '0');
    return key;
  }

  function create(options) {
    const settings = options || {};
    const cryptoImpl = settings.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    const setTimer = settings.setTimeout || setTimeout;
    const clearTimer = settings.clearTimeout || clearTimeout;
    const timeoutMs = Number.isInteger(settings.timeoutMs)
      ? settings.timeoutMs : DEFAULT_TIMEOUT_MS;
    const maxPending = Number.isInteger(settings.maxPending)
      ? settings.maxPending : DEFAULT_MAX_PENDING;
    const onTimeout = typeof settings.onTimeout === 'function' ? settings.onTimeout : function () {};

    if (!cryptoImpl || typeof cryptoImpl.getRandomValues !== 'function') {
      throw new Error('A cryptographically secure random generator is required.');
    }
    if (timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError('Request timeout must be between 1 and 120000 milliseconds.');
    }
    if (maxPending < 1 || maxPending > MAX_PENDING_LIMIT) {
      throw new RangeError('Pending request limit must be between 1 and 4096.');
    }
    if (typeof setTimer !== 'function' || typeof clearTimer !== 'function') {
      throw new TypeError('Timer functions are required.');
    }

    const pending = new Map();
    let closed = false;

    function remove(key, entry) {
      if (pending.get(key) !== entry) return false;
      pending.delete(key);
      clearTimer(entry.timer);
      return true;
    }

    function settle(key, value, isError) {
      const entry = pending.get(key);
      if (!entry || !remove(key, entry)) return false;
      if (isError) entry.reject(value instanceof Error ? value : new Error(String(value || 'SMP request failed.')));
      else entry.resolve(value);
      return true;
    }

    function createId() {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const bytes = new Uint8Array(CORRELATION_BYTES);
        cryptoImpl.getRandomValues(bytes);
        const key = keyOf(bytes);
        if (!pending.has(key)) return { bytes, key };
      }
      throw new Error('Could not allocate a unique SMP correlation ID.');
    }

    function request(options) {
      if (closed) throw new Error('SMP correlation manager is closed.');
      const requestOptions = options || {};
      let expectedEntityId = null;
      if (requestOptions.entityId !== undefined && requestOptions.entityId !== null) {
        expectedEntityId = asBytes(requestOptions.entityId).slice();
      }
      if (pending.size >= maxPending) throw new Error('Too many outstanding SMP requests.');
      const id = createId();
      let resolvePromise;
      let rejectPromise;
      const promise = new Promise((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
      });
      const entry = { resolve: resolvePromise, reject: rejectPromise, timer: null, expectedEntityId };
      pending.set(id.key, entry);
      entry.timer = setTimer(() => {
        if (!remove(id.key, entry)) return;
        const error = new Error('SMP request timed out.');
        entry.reject(error);
        try { onTimeout(id.bytes.slice()); } catch (ignored) { /* observer errors do not affect request state */ }
      }, timeoutMs);
      const correlationId = id.bytes.slice();
      return Object.freeze({
        correlationId,
        promise,
        get isPending() { return pending.get(id.key) === entry; },
        cancel: (reason) => settle(id.key, reason instanceof Error ? reason : new Error(reason || 'SMP request cancelled.'), true)
      });
    }

    function resolve(correlationId, response) {
      const key = keyOf(correlationId);
      const entry = pending.get(key);
      if (!entry) return false;
      if (entry.expectedEntityId !== null) {
        if (!response || typeof response !== 'object' || Array.isArray(response)) return false;
        const prototype = Object.getPrototypeOf(response);
        if (prototype !== Object.prototype && prototype !== null) return false;
        const descriptor = Object.getOwnPropertyDescriptor(response, 'entityId');
        // Never invoke a response-supplied getter while checking entity binding.
        if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
            descriptor.value === undefined || descriptor.value === null) return false;
        let responseEntityId;
        try { responseEntityId = asBytes(descriptor.value); } catch (ignored) { return false; }
        const expected = entry.expectedEntityId;
        if (responseEntityId.byteLength !== expected.byteLength) return false;
        for (let index = 0; index < expected.byteLength; index += 1) {
          if (responseEntityId[index] !== expected[index]) return false;
        }
      }
      return settle(key, response, false);
    }

    function reject(correlationId, error) {
      return settle(keyOf(correlationId), error, true);
    }

    function close(reason) {
      if (closed) return;
      closed = true;
      const error = reason instanceof Error ? reason : new Error(reason || 'SMP correlation manager closed.');
      for (const [key, entry] of pending) {
        remove(key, entry);
        entry.reject(error);
      }
    }

    return Object.freeze({
      request,
      resolve,
      reject,
      close,
      get pendingCount() { return pending.size; },
      get isClosed() { return closed; }
    });
  }

  return Object.freeze({
    create,
    correlationIdBytes: CORRELATION_BYTES,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    maxTimeoutMs: MAX_TIMEOUT_MS,
    defaultMaxPending: DEFAULT_MAX_PENDING,
    maxPendingLimit: MAX_PENDING_LIMIT
  });
});
