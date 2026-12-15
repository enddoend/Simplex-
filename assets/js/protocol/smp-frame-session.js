(function (root, factory) {
  'use strict';
  const api = factory(
    typeof module === 'object' && module.exports ? require('./smp-frame-codec.js') : root.PFCCSmpFrameCodec,
    typeof module === 'object' && module.exports ? require('./smp-command-tag-codec.js') : root.PFCCSmpCommandTagCodec,
    typeof module === 'object' && module.exports ? require('./smp-response-correlation.js') : root.PFCCSmpResponseCorrelation,
    typeof module === 'object' && module.exports ? require('./smp-direct-command-policy.js') : root.PFCCSmpDirectCommandPolicy,
    typeof module === 'object' && module.exports ? require('./smp-command-argument-codec.js') : root.PFCCSmpCommandArgumentCodec
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpFrameSession = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (frameCodec, tagCodec, correlationApi, commandPolicy, argumentCodec) {
  'use strict';

  if (!frameCodec || !tagCodec || !correlationApi || !commandPolicy || !argumentCodec) {
    throw new Error('SMP frame, command-tag, correlation, command-policy and argument-codec modules must be loaded before the frame session.');
  }

  function ownData(object, name, fallback) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('SMP frame session options must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('SMP frame session options must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('SMP frame session options must not contain accessor properties.');
    }
    return descriptor.value;
  }

  function ownMethod(object, name) {
    if (!object || typeof object !== 'object') throw new TypeError('A block transport adapter is required.');
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('The block transport adapter must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
        typeof descriptor.value !== 'function') {
      throw new TypeError('The block transport adapter requires an own data method: ' + name);
    }
    return descriptor.value;
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('SMP frame session options are required.');
    }
    const transport = ownData(options, 'transport');
    const sendBlock = ownMethod(transport, 'sendBlock');
    const setReceiver = ownMethod(transport, 'setReceiver');
    const closeTransport = ownMethod(transport, 'close');
    const correlation = correlationApi.create(ownData(options, 'correlationOptions', {}));
    const getQueueSecurityState = ownData(options, 'getQueueSecurityState', null);\n    if (getQueueSecurityState !== null && typeof getQueueSecurityState !== 'function') {\n      throw new TypeError('getQueueSecurityState must be a trusted synchronous function.');\n    }\n    const serviceAuth = ownData(options, 'serviceAuth', false);
    if (typeof serviceAuth !== 'boolean') throw new TypeError('serviceAuth must be a boolean.');
    const onResponsesValue = ownData(options, 'onResponses', null);
    const onResponses = typeof onResponsesValue === 'function' ? onResponsesValue : function () {};
    const onErrorValue = ownData(options, 'onError', null);
    const onError = typeof onErrorValue === 'function' ? onErrorValue : function () {};

    let state = 'open';
    let unsubscribe = null;

    function reportError(error) {
      try { onError(error); } catch (_) {}
    }

    function fail(error) {
      if (state !== 'open') return;
      state = 'failed';
      correlation.clear();
      reportError(error);
      try { closeTransport(); } catch (_) {}
    }

    function receiveBlock(input) {
      if (state !== 'open') return;
      try {
        if (!(input instanceof Uint8Array) || input.byteLength !== 16384) {
          throw new TypeError('SMP transport adapter must deliver one complete 16,384-byte block per callback.');
        }
        const transmissions = frameCodec.decodeBlock(input, { serviceAuth });
        const staged = transmissions.map((transmission) => {
          const response = tagCodec.decodeResponse(transmission.command);
          const responseFields = {
            authorization: transmission.authorization.slice(),
            serviceSig: transmission.serviceSig ? transmission.serviceSig.slice() : null,
            correlationId: transmission.correlationId.slice(),
            entityId: transmission.entityId.slice(),
            tag: response.tag,
            payload: response.payload.slice()
          };
          const match = correlation.resolve(responseFields);
          return Object.freeze(Object.assign(responseFields, { correlation: match }));
        });
        onResponses(Object.freeze(staged));
      } catch (error) {
        fail(new Error('Invalid SMP response block: ' + (error && error.message ? error.message : 'decode failure')));
      }
    }

    try {
      const result = setReceiver(receiveBlock);
      if (typeof result === 'function') unsubscribe = result;
    } catch (error) {
      state = 'failed';
      try { closeTransport(); } catch (_) {}
      throw new Error('Could not register the SMP block receiver.');
    }

    function registerRequest(record) {
      if (state !== 'open') throw new Error('SMP frame session is not open.');
      return correlation.register(record);
    }

    function cancelRequest(correlationId) {
      return correlation.cancel(correlationId);
    }

    function send(transmissions) {
      if (state !== 'open') throw new Error('SMP frame session is not open.');
      let block;
      try {
        if (!Array.isArray(transmissions) || transmissions.length === 0) {
          throw new TypeError('At least one SMP transmission is required.');
        }
        transmissions.forEach((transmission) => {
          const commandBytes = ownData(transmission, 'command');
          const decodedCommand = tagCodec.decodeCommand(commandBytes);
          let queueSecurityState;\n          if (decodedCommand.tag === 'SEND') {\n            if (!getQueueSecurityState) {\n              throw new TypeError('SMP SEND is disabled until a trusted Agent queue-state resolver is configured.');\n            }\n            const queueId = ownData(transmission, 'entityId');\n            if (!(queueId instanceof Uint8Array)) {\n              throw new TypeError('SMP SEND requires a sender queue ID.');\n            }\n            queueSecurityState = getQueueSecurityState(queueId.slice());\n            if (queueSecurityState && typeof queueSecurityState.then === 'function') {\n              throw new TypeError('SMP queue security state must be resolved synchronously.');\n            }\n          }\n          commandPolicy.validate(decodedCommand, transmission, queueSecurityState);
          if (argumentCodec.noArgumentTags.includes(decodedCommand.tag) || decodedCommand.tag === 'ACK' || decodedCommand.tag === 'SEND' || decodedCommand.tag === 'KEY' || decodedCommand.tag === 'SKEY' || decodedCommand.tag === 'RKEY' || decodedCommand.tag === 'NKEY' || decodedCommand.tag === 'NEW' || decodedCommand.tag === 'LSET') {
            argumentCodec.decode({ tag: decodedCommand.tag, payload: decodedCommand.payload });
          }
        });
        block = frameCodec.encodeBlock(transmissions, { serviceAuth });
      } catch (error) {
        throw error;
      }
      try {
        sendBlock(block.slice());
      } catch (error) {
        fail(new Error('SMP block transport send failed.'));
        throw new Error('SMP frame session could not send the block.');
      }
    }

    function close() {
      if (state === 'closed') return;
      state = 'closed';
      correlation.clear();
      if (unsubscribe) {
        try { unsubscribe(); } catch (_) {}
        unsubscribe = null;
      }
      try { closeTransport(); } catch (_) {}
    }

    return Object.freeze({
      send,
      registerRequest,
      cancelRequest,
      close,
      getState: () => state
    });
  }

  return Object.freeze({ create });
});
