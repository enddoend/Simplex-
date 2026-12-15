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
    const getQueueSecurityState = ownData(options, 'getQueueSecurityState', null);
    const queueSendGate = ownData(options, 'queueSendGate', null);
    if (queueSendGate !== null && (!queueSendGate || typeof queueSendGate.run !== 'function')) {
      throw new TypeError('queueSendGate must provide a trusted asynchronous run method.');
    }
    if (getQueueSecurityState !== null && typeof getQueueSecurityState !== 'function') {
      throw new TypeError('getQueueSecurityState must be a trusted synchronous function.');
    }
    const serviceAuth = ownData(options, 'serviceAuth', false);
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
      if (Array.isArray(transmissions) && transmissions.some((transmission) => {
        try { return tagCodec.decodeCommand(ownData(transmission, 'command')).tag === 'SEND'; }
        catch (_) { return false; }
      })) {
        throw new Error('SMP SEND must use sendWithQueueGate so queue state and transport write share one cross-tab lock.');
      }
      let block;
      try {
        if (!Array.isArray(transmissions) || transmissions.length === 0) {
          throw new TypeError('At least one SMP transmission is required.');
        }
        transmissions.forEach((transmission) => {
          const commandBytes = ownData(transmission, 'command');
          const decodedCommand = tagCodec.decodeCommand(commandBytes);
          let queueSecurityState;
          if (decodedCommand.tag === 'SEND') {
            if (!getQueueSecurityState) {
              throw new TypeError('SMP SEND is disabled until a trusted Agent queue-state resolver is configured.');
            }
            const queueId = ownData(transmission, 'entityId');
            if (!(queueId instanceof Uint8Array)) {
              throw new TypeError('SMP SEND requires a sender queue ID.');
            }
            queueSecurityState = getQueueSecurityState(queueId.slice());
          }
          commandPolicy.validate(decodedCommand, transmission, queueSecurityState);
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

    async function sendWithQueueGate(transmissions) {
      if (state !== 'open') throw new Error('SMP frame session is not open.');
      if (!queueSendGate) throw new Error('SMP SEND is disabled until an atomic cross-tab queue SEND gate is configured.');
      if (!Array.isArray(transmissions) || transmissions.length === 0) {
        throw new TypeError('At least one SMP transmission is required.');
      }
      let block;
      let queueId = null;
      let hasAuthorization = null;
      let containsSend = false;
      try {
        transmissions.forEach((transmission) => {
          const commandBytes = ownData(transmission, 'command');
          const decodedCommand = tagCodec.decodeCommand(commandBytes);
          let queueSecurityState;
          if (decodedCommand.tag === 'SEND') {
            containsSend = true;
            const currentQueueId = ownData(transmission, 'entityId');
            const authorization = ownData(transmission, 'authorization', new Uint8Array(0));
            if (!(currentQueueId instanceof Uint8Array) ||
                !(authorization instanceof Uint8Array)) {
              throw new TypeError('SMP SEND requires queue ID and authorization byte arrays.');
            }
            if (queueId && (queueId.byteLength !== currentQueueId.byteLength ||
                queueId.some((byte, index) => byte !== currentQueueId[index]))) {
              throw new TypeError('A gated SMP block cannot mix sender queues.');
            }
            const signed = authorization.byteLength > 0;
            if (hasAuthorization !== null && hasAuthorization !== signed) {
              throw new TypeError('A gated SMP block cannot mix SEND authorization modes.');
            }
            queueId = currentQueueId.slice();
            hasAuthorization = signed;
            queueSecurityState = signed ? 'secured' : 'unsecured';
          }
          commandPolicy.validate(decodedCommand, transmission, queueSecurityState);
          if (argumentCodec.noArgumentTags.includes(decodedCommand.tag) || decodedCommand.tag === 'ACK' || decodedCommand.tag === 'SEND' || decodedCommand.tag === 'KEY' || decodedCommand.tag === 'SKEY' || decodedCommand.tag === 'RKEY' || decodedCommand.tag === 'NKEY' || decodedCommand.tag === 'NEW' || decodedCommand.tag === 'LSET') {
            argumentCodec.decode({ tag: decodedCommand.tag, payload: decodedCommand.payload });
          }
        });
        if (!containsSend || !queueId || hasAuthorization === null) {
          throw new TypeError('sendWithQueueGate requires at least one SMP SEND command.');
        }
        block = frameCodec.encodeBlock(transmissions, { serviceAuth });
      } catch (error) {
        throw error;
      }
      try {
        return await queueSendGate.run(queueId, hasAuthorization, async (authoritativeState) => {
          if (state !== 'open') throw new Error('SMP frame session is not open.');
          if (authoritativeState !== (hasAuthorization ? 'secured' : 'unsecured')) {
            throw new Error('SMP SEND authorization does not match the authoritative queue state.');
          }
          try {
            sendBlock(block.slice());
          } catch (error) {
            fail(new Error('SMP block transport send failed.'));
            throw new Error('SMP frame session could not send the block.');
          }
        });
      } catch (error) {
        throw error;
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
      sendWithQueueGate,
      registerRequest,
      cancelRequest,
      close,
      getState: () => state
    });
  }

  return Object.freeze({ create });
});
