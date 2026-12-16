(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PFCCSimplexAgentAdapterContract = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ENCRYPTED_PACKET_BYTES = 1024 * 1024;
  const REQUIRED_METHODS = Object.freeze([
    'connect',
    'disconnect',
    'createConnection',
    'sendEncrypted',
    'receive',
    'acknowledge'
  ]);

  function ownDataValue(object, key, description) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(description + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function assertPlainAdapter(adapter) {
    if (!adapter || typeof adapter !== 'object' || Array.isArray(adapter)) {
      throw new TypeError('SimpleX Agent adapter must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(adapter);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('SimpleX Agent adapter must not use a custom prototype.');
    }
  }

  function assertMetadata(adapter) {
    const protocolFamily = ownDataValue(adapter, 'protocolFamily', 'protocolFamily');
    const transport = ownDataValue(adapter, 'transport', 'transport');
    const transportRole = ownDataValue(adapter, 'transportRole', 'transportRole');
    const agentProtocolVersion = ownDataValue(adapter, 'agentProtocolVersion', 'agentProtocolVersion');
    const sourceRevision = ownDataValue(adapter, 'sourceRevision', 'sourceRevision');
    const buildId = ownDataValue(adapter, 'buildId', 'buildId');

    if (protocolFamily !== 'simplex-agent') {
      throw new TypeError('Adapter protocolFamily must be simplex-agent.');
    }
    if (transport !== 'wss' || transportRole !== 'agent-bridge') {
      throw new TypeError('WSS must terminate at an explicitly identified trusted Agent bridge, not be treated as a direct SMP relay connection.');
    }
    if (agentProtocolVersion !== 7) {
      throw new TypeError('Only the documented SimpleX SMP Agent protocol version 7 is accepted by this adapter contract.');
    }
    if (typeof sourceRevision !== 'string' || !/^[a-f0-9]{40,64}$/i.test(sourceRevision)) {
      throw new TypeError('Adapter sourceRevision must be an immutable 40–64 character hexadecimal upstream commit ID.');
    }
    if (typeof buildId !== 'string' || !buildId.trim() || buildId.length > 128) {
      throw new TypeError('Adapter buildId must identify the reviewed adapter build.');
    }
    return Object.freeze({ protocolFamily, transport, transportRole, agentProtocolVersion, sourceRevision, buildId });
  }

  function assertSecureEndpoint(endpoint) {
    if (typeof endpoint !== 'string' || endpoint.length > 2048) {
      throw new TypeError('SimpleX Agent bridge endpoint must be a valid WSS URL.');
    }
    let parsed;
    try {
      parsed = new URL(endpoint);
    } catch (_) {
      throw new TypeError('SimpleX relay endpoint must be a valid WSS URL.');
    }
    if (parsed.protocol !== 'wss:' || !parsed.hostname ||
        parsed.username || parsed.password || parsed.hash) {
      throw new TypeError('SimpleX Agent bridge endpoint must use credential-free WSS without a fragment.');
    }
    return parsed.href;
  }

  function createAgentAdapter(adapter) {
    assertPlainAdapter(adapter);
    const metadata = assertMetadata(adapter);
    const methods = Object.create(null);

    REQUIRED_METHODS.forEach(function (name) {
      const method = ownDataValue(adapter, name, name);
      if (typeof method !== 'function') {
        throw new TypeError('SimpleX Agent adapter method ' + name + ' must be a function.');
      }
      methods[name] = method;
    });

    let state = 'disconnected';
    let endpoint = null;
    let connectPromise = null;
    let disconnectPromise = null;
    const activeOperations = new Set();

    function requireConnected() {
      if (state !== 'connected') {
        throw new Error('SimpleX Agent adapter is not connected.');
      }
    }

    function invokeConnected(name, args) {
      try {
        requireConnected();
      } catch (error) {
        return Promise.reject(error);
      }
      // Schedule invocation after admission and track it before adapter code runs.
      // This closes the re-entrant disconnect race as well as ordinary async races.
      const operation = Promise.resolve().then(function () {
        return methods[name].apply(adapter, args);
      });
      activeOperations.add(operation);
      operation.then(function () {
        activeOperations.delete(operation);
      }, function () {
        activeOperations.delete(operation);
      });
      return operation;
    }

    function connect(nextEndpoint) {
      const normalized = assertSecureEndpoint(nextEndpoint);
      if (state === 'connected') {
        if (endpoint !== normalized) {
          return Promise.reject(new Error('Adapter is already connected to a different relay.'));
        }
        return Promise.resolve();
      }
      if (state === 'connecting') {
        if (endpoint !== normalized) {
          return Promise.reject(new Error('Adapter is connecting to a different relay.'));
        }
        return connectPromise;
      }
      if (state === 'disconnecting') {
        return Promise.reject(new Error('Adapter is disconnecting.'));
      }
      if (state === 'faulted') {
        return Promise.reject(new Error('Adapter cleanup is required before reconnecting.'));
      }

      endpoint = normalized;
      state = 'connecting';
      connectPromise = Promise.resolve().then(function () {
        return methods.connect.call(adapter, normalized);
      }).then(function (result) {
        if (state === 'connecting') state = 'connected';
        return result;
      }, function (error) {
        if (state === 'connecting') {
          state = 'disconnected';
          endpoint = null;
        }
        throw error;
      }).finally(function () {
        connectPromise = null;
      });
      return connectPromise;
    }

    function disconnect() {
      if (state === 'disconnected') return Promise.resolve();
      if (state === 'disconnecting') return disconnectPromise;

      const pendingConnect = state === 'connecting' ? connectPromise : null;
      state = 'disconnecting';
      const admittedOperations = Array.from(activeOperations);
      let cleanupSucceeded = false;
      let connectionError = null;
      disconnectPromise = Promise.resolve(pendingConnect).catch(function (error) {
        connectionError = error;
      }).then(function () {
        return Promise.allSettled(admittedOperations);
      }).then(function () {
        return methods.disconnect.call(adapter);
      }).then(function (result) {
        cleanupSucceeded = true;
        if (connectionError) throw connectionError;
        return result;
      }).finally(function () {
        state = cleanupSucceeded ? 'disconnected' : 'faulted';
        endpoint = null;
        disconnectPromise = null;
        connectPromise = null;
      });
      return disconnectPromise;
    }

    return Object.freeze({
      metadata,
      connect,
      disconnect,
      createConnection: function (request) {
        return invokeConnected('createConnection', [request]);
      },
      sendEncrypted: function (packet) {
        if (!(packet instanceof Uint8Array) || packet.byteLength < 1 ||
            packet.byteLength > MAX_ENCRYPTED_PACKET_BYTES) {
          throw new TypeError('Encrypted Agent packet must be a non-empty Uint8Array no larger than 1 MiB.');
        }
        return invokeConnected('sendEncrypted', [new Uint8Array(packet)]);
      },
      receive: function () {
        return invokeConnected('receive', []);
      },
      acknowledge: function (receipt) {
        return invokeConnected('acknowledge', [receipt]);
      }
    });
  }

  return Object.freeze({
    createAgentAdapter,
    assertSecureEndpoint,
    MAX_ENCRYPTED_PACKET_BYTES
  });
});
