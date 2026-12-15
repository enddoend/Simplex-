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
    const queueSendGate = settings.queueSendGate || null;
    if (queueSendGate !== null && (!queueSendGate || typeof queueSendGate.run !== 'function')) {
      throw new TypeError('queueSendGate must expose an asynchronous run() method.');
    }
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

    function commandTag(command) {
      if (!(command instanceof Uint8Array) || command.byteLength < 1) {
        throw new TypeError('SMP command must be non-empty binary data.');
      }
      let end = command.indexOf(0x20);
      if (end < 0) end = command.byteLength;
      if (end < 1) throw new TypeError('SMP command tag is empty.');
      let tag = '';
      for (let index = 0; index < end; index += 1) {
        const byte = command[index];
        if (byte < 0x41 || byte > 0x5a) throw new TypeError('SMP command tag must use uppercase ASCII.');
        tag += String.fromCharCode(byte);
      }
      return tag;
    }

    function sendRequest(command, fields) {
      if (closed) throw new Error('SMP wire pipeline is closed.');
      const extra = fields || {};
      const tag = commandTag(command);
      const isSend = tag === 'SEND';
      if (isSend && !queueSendGate) {
        throw new Error('SMP SEND is disabled until an atomic cross-tab queue SEND gate is configured.');
      }
      if (isSend && (!(extra.entityId instanceof Uint8Array) ||
          extra.entityId.byteLength < 16 || extra.entityId.byteLength > 24)) {
        throw new TypeError('SMP SEND requires a 16–24 byte sender queue ID.');
      }
      const authorization = extra.authorization === undefined || extra.authorization === null
        ? new Uint8Array(0) : extra.authorization;
      if (isSend && !(authorization instanceof Uint8Array)) {
        throw new TypeError('SMP SEND authorization must be binary data.');
      }
      const request = correlationManager.request({ entityId: extra.entityId });
      let block;
      try {
        const transmission = transmissionCodec.encode({
          authorization: extra.authorization,
          serviceSig: extra.serviceSig,
          correlationId: request.correlationId,
          entityId: extra.entityId,
          command
        });
        block = blockCodec.encode([transmission]);
      } catch (error) {
        request.cancel(error);
        throw error;
      }

      const write = () => {
        if (closed) throw new Error('SMP wire pipeline is closed.');
        if (request.isPending !== true) throw new Error('SMP request is no longer pending; transport write cancelled.');
        transport.send(block);
      };
      if (isSend) {
        Promise.resolve().then(() => queueSendGate.run(
          new Uint8Array(extra.entityId),
          authorization.byteLength > 0,
          async (authoritativeState) => {
            const expected = authorization.byteLength > 0 ? 'secured' : 'unsecured';
            if (authoritativeState !== expected) {
              throw new Error('SMP SEND authorization does not match authoritative queue state.');
            }
            write();
          }
        )).catch((error) => request.cancel(error));
      } else {
        try { write(); } catch (error) {
          request.cancel(error);
          throw error;
        }
      }
      return Object.freeze({
        correlationId: request.correlationId.slice(),
        promise: request.promise,
        get isPending() { return request.isPending === true; },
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
