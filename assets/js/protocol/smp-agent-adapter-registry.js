(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PFCCSimplexAgentRegistry = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function readOwnData(object, key) {
    if (!object || (Object.getPrototypeOf(object) !== Object.prototype && Object.getPrototypeOf(object) !== null)) {
      throw new TypeError('Agent registration must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Agent registration metadata must use own data properties.');
    }
    return descriptor.value;
  }

  const REQUIRED_AGENT_METHODS = Object.freeze(['connect', 'disconnect', 'createConnection', 'sendEncrypted', 'receive', 'acknowledge']);

  function readAgentIdentity(adapter) {
    const identity = {
      protocolFamily: readOwnData(adapter, 'protocolFamily'),
      transport: readOwnData(adapter, 'transport'),
      sourceRevision: readOwnData(adapter, 'sourceRevision'),
      buildId: readOwnData(adapter, 'buildId'),
      methods: Object.create(null)
    };
    REQUIRED_AGENT_METHODS.forEach((name) => {
      const method = readOwnData(adapter, name);
      if (typeof method !== 'function') {
        throw new TypeError('SimpleX Agent method ' + name + ' must be an own function.');
      }
      identity.methods[name] = method;
    });
    return identity;
  }

  function create(options) {
    if (!options || typeof options !== 'object' ||
        !options.contract || typeof options.contract.createAgentAdapter !== 'function' ||
        typeof options.verifyProvenance !== 'function') {
      throw new TypeError('A SimpleX adapter contract and asynchronous provenance verifier are required.');
    }

    let state = 'empty';
    let agent = null;
    let registrationPromise = null;
    let disconnectPromise = null;
    let metadata = null;

    async function register(adapter, evidence) {
      if (state !== 'empty') {
        throw new Error('SimpleX Agent registry is not empty.');
      }
      // Read only own data properties before invoking the verifier. This prevents
      // attacker-controlled getters from running during metadata inspection.
      const initialIdentity = readAgentIdentity(adapter);
      const candidate = Object.freeze({
        protocolFamily: initialIdentity.protocolFamily,
        transport: initialIdentity.transport,
        sourceRevision: initialIdentity.sourceRevision,
        buildId: initialIdentity.buildId
      });
      if (candidate.protocolFamily !== 'simplex-agent' || candidate.transport !== 'wss' ||
          typeof candidate.sourceRevision !== 'string' ||
          !/^[a-f0-9]{40,64}$/i.test(candidate.sourceRevision) ||
          typeof candidate.buildId !== 'string' || !candidate.buildId.trim()) {
        throw new TypeError('SimpleX Agent metadata is incomplete or invalid.');
      }

      state = 'verifying';
      registrationPromise = Promise.resolve().then(() =>
        options.verifyProvenance(Object.freeze({
          metadata: candidate,
          evidence
        }))
      ).then((verified) => {
        if (verified !== true) {
          throw new Error('SimpleX Agent provenance verification failed.');
        }
        // The verifier is asynchronous. Re-read the immutable identity fields
        // immediately before wrapping so a mutable adapter cannot swap its
        // claimed revision/build while verification is in flight.
        const currentIdentity = readAgentIdentity(adapter);
        for (const key of Object.keys(candidate)) {
          if (currentIdentity[key] !== candidate[key]) {
            throw new Error('SimpleX Agent identity changed during provenance verification.');
          }
        }
        for (const name of REQUIRED_AGENT_METHODS) {
          if (currentIdentity.methods[name] !== initialIdentity.methods[name]) {
            throw new Error('SimpleX Agent method set changed during provenance verification.');
          }
        }
        const wrapped = options.contract.createAgentAdapter(adapter);
        metadata = wrapped.metadata;
        agent = wrapped;
        state = 'registered';
        return wrapped;
      }).catch((error) => {
        state = 'empty';
        throw error;
      }).finally(() => {
        registrationPromise = null;
      });
      return registrationPromise;
    }

    async function disconnect() {
      if (state === 'empty') return false;
      if (state === 'verifying') {
        await registrationPromise.catch(() => {});
        if (state === 'empty') return false;
      }
      if (state === 'disconnecting') return disconnectPromise;
      if (!agent) throw new Error('SimpleX Agent registry requires cleanup before reuse.');
      state = 'disconnecting';
      const current = agent;
      disconnectPromise = current.disconnect().then(() => {
        if (agent === current) {
          agent = null;
          metadata = null;
          state = 'empty';
        }
        return true;
      }).catch((error) => {
        state = 'faulted';
        throw error;
      }).finally(() => {
        disconnectPromise = null;
      });
      return disconnectPromise;
    }

    return Object.freeze({
      register,
      disconnect,
      getState: () => state,
      getMetadata: () => metadata,
      getAgent: () => state === 'registered' ? agent : null
    });
  }

  return Object.freeze({ create });
});
