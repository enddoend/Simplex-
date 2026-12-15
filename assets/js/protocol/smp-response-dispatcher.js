(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpResponseDispatcher = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CORRELATION_BYTES = 24;

  function copyBytes(value, label) {
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    }
    throw new TypeError(label + ' must be binary data.');
  }

  function normalize(envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
      throw new TypeError('A decoded SMP transmission envelope is required.');
    }
    const correlationId = copyBytes(envelope.correlationId, 'Correlation ID');
    if (correlationId.byteLength !== 0 && correlationId.byteLength !== CORRELATION_BYTES) {
      throw new RangeError('SMP correlation ID must be empty or exactly 24 bytes.');
    }
    const authorization = envelope.authorization === undefined
      ? new Uint8Array(0) : copyBytes(envelope.authorization, 'Authorization');
    const entityId = envelope.entityId === undefined
      ? new Uint8Array(0) : copyBytes(envelope.entityId, 'Entity ID');
    const command = copyBytes(envelope.command, 'SMP command');
    if (command.byteLength === 0) throw new RangeError('SMP command must not be empty.');
    const serviceSig = envelope.serviceSig === undefined || envelope.serviceSig === null
      ? null : copyBytes(envelope.serviceSig, 'Service signature');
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
