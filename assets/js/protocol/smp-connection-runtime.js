(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpConnectionRuntime = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const required = [
      ['transportApi', 'create'], ['wirePipelineApi', 'create'],
      ['handshakeCoordinatorApi', 'create'], ['session', 'beginConnect'],
      ['trustGate', 'verify'], ['blockCodec', 'encode'],
      ['transmissionCodec', 'encode'], ['correlationManager', 'request'],
      ['dispatcher', 'create']
    ];
    for (const [name, method] of required) {
      if (!settings[name] || typeof settings[name][method] !== 'function') {
        throw new TypeError(name + ' with ' + method + '() is required.');
      }
    }
    if (typeof settings.exchangeHandshake !== 'function') {
      throw new TypeError('A protocol-specific handshake exchange function is required.');
    }

    let pipeline = null;
    let stopped = false;
    const transport = settings.transportApi.create({
      endpoint: settings.endpoint,
      WebSocket: settings.WebSocket,
      connectionTimeoutMs: settings.connectionTimeoutMs,
      maxFrameBytes: settings.maxFrameBytes,
      onFrame(frame) {
        if (!pipeline || stopped) return;
        pipeline.receiveFrame(frame);
      },
      onState(event) {
        if (typeof settings.onTransportState === 'function') {
          try { settings.onTransportState(event); } catch (ignored) { /* isolate observers */ }
        }
        if (event && event.state === 'closed' && !stopped &&
            settings.session.state === 'authenticated') {
          try { settings.session.degrade(event.detail || 'transport-closed'); }
          catch (ignored) { /* session may already be closing */ }
        }
      }
    });

    pipeline = settings.wirePipelineApi.create({
      transport,
      blockCodec: settings.blockCodec,
      transmissionCodec: settings.transmissionCodec,
      correlationManager: settings.correlationManager,
      dispatcher: settings.dispatcher,
      queueSendGate: settings.queueSendGate,
      decodeOptions: settings.decodeOptions,
      onNotification: settings.onNotification,
      onFrameError: settings.onFrameError,
      onUnmatchedResponse: settings.onUnmatchedResponse,
      onHandlerError: settings.onHandlerError
    });

    const handshake = settings.handshakeCoordinatorApi.create({
      session: settings.session,
      trustGate: settings.trustGate,
      openTransport: () => transport.connect(),
      exchangeHandshake: settings.exchangeHandshake,
      closeTransport: () => transport.close()
    });

    function connect(context) {
      if (stopped) return Promise.reject(new Error('SMP connection runtime is closed.'));
      return handshake.connect(context);
    }

    function sendRequest(command, fields) {
      if (stopped) throw new Error('SMP connection runtime is closed.');
      settings.session.assertAuthenticated();
      return pipeline.sendRequest(command, fields);
    }

    async function close(reason) {
      if (stopped) return false;
      stopped = true;
      try { await handshake.close(reason || 'client-close'); }
      finally { pipeline.close(reason || 'client-close'); }
      return true;
    }

    return Object.freeze({
      connect,
      sendRequest,
      close,
      get state() { return settings.session.state; },
      get transportState() { return transport.getState(); },
      get isClosed() { return stopped; }
    });
  }

  return Object.freeze({ create });
});
