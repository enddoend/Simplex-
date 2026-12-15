(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpWirePipeline = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const transport = settings.transport;
    const blockCodec = settings.blockCodec;
    const transmissionCodec = settings.transmissionCodec;
    const correlationManager = settings.correlationManager;
    const dispatcherApi = settings.dispatcher;
    if (!transport || typeof transport.send !== 'function' || typeof transport.close !== 'function') {
      throw new TypeError('A compatible SMP transport is required.');
    }
    if (!blockCodec || typeof blockCodec.encode !== 'function' || typeof blockCodec.decode !== 'function') {
      throw new TypeError('A compatible SMP block codec is required.');
    }
    if (!transmissionCodec || typeof transmissionCodec.encode !== 'function' || typeof transmissionCodec.decode !== 'function') {
      throw new TypeError('A compatible SMP transmission codec is required.');
    }
    if (!correlationManager || typeof correlationManager.request !== 'function' ||
        typeof correlationManager.close !== 'function') {
      throw new TypeError('A compatible SMP correlation manager is required.');
    }
    if (!dispatcherApi || typeof dispatcherApi.create !== 'function') {
      throw new TypeError('A compatible SMP response dispatcher is required.');
    }

    const onNotification = typeof settings.onNotification === 'function' ? settings.onNotification : function () {};
    const onFrameError = typeof settings.onFrameError === 'function' ? settings.onFrameError : function () {};
    const dispatcher = dispatcherApi.create({
      correlationManager,
      onNotification,
      onUnmatchedResponse: settings.onUnmatchedResponse,
      onHandlerError: settings.onHandlerError
    });
    let closed = false;

    function receiveFrame(frame) {
      if (closed) return Object.freeze({ accepted: false, reason: 'closed' });
      try {
        const transmissions = blockCodec.decode(frame);
        const results = transmissions.map((bytes) => {
          const envelope = transmissionCodec.decode(bytes, settings.decodeOptions);
          return dispatcher.dispatch(envelope);
        });
        return Object.freeze({ accepted: true, count: results.length, results: Object.freeze(results) });
      } catch (error) {
        try { onFrameError(error); } catch (ignored) { /* observer errors are isolated */ }
        return Object.freeze({ accepted: false, error });
      }
    }

    function sendRequest(command, fields) {
      if (closed) throw new Error('SMP wire pipeline is closed.');
      const request = correlationManager.request();
      try {
        const extra = fields || {};
        const transmission = transmissionCodec.encode({
          authorization: extra.authorization,
          serviceSig: extra.serviceSig,
          correlationId: request.correlationId,
          entityId: extra.entityId,
          command
        });
        const block = blockCodec.encode([transmission]);
        transport.send(block);
      } catch (error) {
        request.cancel(error);
        throw error;
      }
      return Object.freeze({
        correlationId: request.correlationId.slice(),
        promise: request.promise,
        cancel: request.cancel
      });
    }

    function close(reason) {
      if (closed) return false;
      closed = true;
      correlationManager.close(reason || 'SMP wire pipeline closed.');
      transport.close();
      return true;
    }

    return Object.freeze({
      receiveFrame,
      sendRequest,
      close,
      get isClosed() { return closed; }
    });
  }

  return Object.freeze({ create });
});
