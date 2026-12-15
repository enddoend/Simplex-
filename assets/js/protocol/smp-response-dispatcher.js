(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpResponseDispatcher = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CORRELATION_BYTES = 24;

  function ownData(object, name, fallback) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('SMP transmission envelopes must not contain accessor properties.');
    }
    return descriptor.value;
  }

  function copyBytes(value, label) {
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    }
    throw new TypeError(label + ' must be binary data.');
  }

  function normalize(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
        (Object.getPrototypeOf(envelope) !== Object.prototype && Object.getPrototypeOf(envelope) !== null)) {
      throw new TypeError('A plain decoded SMP transmission envelope is required.');
    }
    const correlationId = copyBytes(ownData(envelope, 'correlationId'), 'Correlation ID');
    if (correlationId.byteLength !== 0 && correlationId.byteLength !== CORRELATION_BYTES) {
      throw new RangeError('SMP correlation ID must be empty or exactly 24 bytes.');
    }
    const authorizationValue = ownData(envelope, 'authorization', undefined);
    const authorization = authorizationValue === undefined
      ? new Uint8Array(0) : copyBytes(authorizationValue, 'Authorization');
    const entityIdValue = ownData(envelope, 'entityId', undefined);
    const entityId = entityIdValue === undefined
      ? new Uint8Array(0) : copyBytes(entityIdValue, 'Entity ID');
    const command = copyBytes(ownData(envelope, 'command'), 'SMP command');
    if (command.byteLength === 0) throw new RangeError('SMP command must not be empty.');
    const serviceSigValue = ownData(envelope, 'serviceSig', undefined);
    const serviceSig = serviceSigValue === undefined || serviceSigValue === null
      ? null : copyBytes(serviceSigValue, 'Service signature');
    return Object.freeze({ authorization, serviceSig, correlationId, entityId, command });
  }

  function create(options) {
    const settings = options || {};
    const manager = settings.correlationManager;
    if (!manager || typeof manager.resolve !== 'function') {
      throw new TypeError('A compatible SMP correlation manager is required.');
    }
    const onNotification = typeof settings.onNotification === 'function'
      ? settings.onNotification : function () {};
    const onUnmatchedResponse = typeof settings.onUnmatchedResponse === 'function'
      ? settings.onUnmatchedResponse : function () {};
    const onHandlerError = typeof settings.onHandlerError === 'function'
      ? settings.onHandlerError : function () {};

    function dispatch(input) {
      const envelope = normalize(input);
      if (envelope.correlationId.byteLength === 0) {
        try {
          onNotification(envelope);
        } catch (error) {
          try { onHandlerError(error, 'notification'); } catch (ignored) { /* observer errors are isolated */ }
          return Object.freeze({ type: 'notification', delivered: false, error });
        }
        return Object.freeze({ type: 'notification', delivered: true });
      }

      let matched;
      try {
        matched = manager.resolve(envelope.correlationId, envelope);
      } catch (error) {
        try { onHandlerError(error, 'response'); } catch (ignored) { /* observer errors are isolated */ }
        return Object.freeze({ type: 'invalid-response', matched: false, error });
      }
      if (!matched) {
        try { onUnmatchedResponse(envelope); } catch (error) {
          try { onHandlerError(error, 'unmatched-response'); } catch (ignored) { /* observer errors are isolated */ }
        }
      }
      return Object.freeze({ type: 'response', matched });
    }

    return Object.freeze({ dispatch });
  }

  return Object.freeze({ create, correlationIdBytes: CORRELATION_BYTES });
});
