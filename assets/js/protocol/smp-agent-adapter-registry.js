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

  const REQUIRED_AGENT_METHODS = Object.freeze(['connect', 'disconnect', 'createConnection', 'joinConnection', 'allowConnection', 'sendMessage', 'ackMessage', 'subscribeConnection', 'synchronizeRatchet', 'suspendConnection', 'deleteConnection']);

  // Provenance evidence may be inspected asynchronously. Copy it into a bounded,
  // immutable data-only snapshot before yielding to the verifier so callers cannot
  // swap a digest, revision, or signature while verification is in flight.
  function snapshotEvidence(value) {
    const seen = new WeakSet();
    const budget = { nodes: 0, bytes: 0 };
    function clone(input, depth) {
      if (input === null || typeof input === 'boolean') return input;
      if (typeof input === 'number') {
        if (!Number.isFinite(input)) throw new TypeError('Provenance evidence numbers must be finite.');
        return input;
      }
      if (typeof input === 'string') {
        budget.bytes += input.length * 2;
        if (budget.bytes > 65536) throw new RangeError('Provenance evidence exceeds 64 KiB.');
        return input;
      }
      if (!input || typeof input !== 'object' || depth > 8) {
        throw new TypeError('Provenance evidence contains an unsupported value.');
      }
      budget.nodes += 1;
      if (budget.nodes > 512 || seen.has(input)) {
        throw new TypeError('Provenance evidence is cyclic or exceeds the node limit.');
      }
      const array = Array.isArray(input);
      if (!array) {
        const prototype = Object.getPrototypeOf(input);
        if (prototype !== Object.prototype && prototype !== null) {
          throw new TypeError('Provenance evidence must use plain objects.');
        }
      }
      seen.add(input);
      const descriptors = Object.getOwnPropertyDescriptors(input);
      let copy;
      if (array) {
        if (input.length > 128) throw new TypeError('Provenance evidence array exceeds the item limit.');
        copy = [];
        for (let i = 0; i < input.length; i += 1) {
          const descriptor = descriptors[String(i)];
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Provenance evidence arrays cannot contain holes or accessors.');
          }
          copy.push(clone(descriptor.value, depth + 1));
        }
        if (Reflect.ownKeys(input).some((key) => key !== 'length' &&
            !(typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < input.length))) {
          throw new TypeError('Provenance evidence arrays cannot contain extra properties.');
        }
      } else {
        const keys = Reflect.ownKeys(descriptors);
        if (keys.length > 64 || keys.some((key) => typeof key !== 'string')) {
          throw new TypeError('Provenance evidence exceeds the field limit.');
        }
        copy = Object.create(null);
        keys.forEach((key) => {
          const descriptor = descriptors[key];
          if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            throw new TypeError('Provenance evidence cannot contain accessors.');
          }
          if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
            throw new TypeError('Provenance evidence contains a forbidden property.');
          }
          budget.bytes += key.length * 2;
          if (budget.bytes > 65536) throw new RangeError('Provenance evidence exceeds 64 KiB.');
          copy[key] = clone(descriptor.value, depth + 1);
        });
      }
      seen.delete(input);
      return Object.freeze(copy);
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Provenance evidence must be a plain object.');
    }
    return clone(value, 0);
  }

  function readAgentIdentity(adapter) {
    const identity = {
      protocolFamily: readOwnData(adapter, 'protocolFamily'),
      transport: readOwnData(adapter, 'transport'),
      transportRole: readOwnData(adapter, 'transportRole'),
      agentApiVersion: readOwnData(adapter, 'agentApiVersion'),
      smpAgentProtocolVersion: readOwnData(adapter, 'smpAgentProtocolVersion'),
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
      const evidenceSnapshot = snapshotEvidence(evidence);
      const candidate = Object.freeze({
        protocolFamily: initialIdentity.protocolFamily,
        transport: initialIdentity.transport,
        transportRole: initialIdentity.transportRole,
        agentApiVersion: initialIdentity.agentApiVersion,
        smpAgentProtocolVersion: initialIdentity.smpAgentProtocolVersion,
        sourceRevision: initialIdentity.sourceRevision,
        buildId: initialIdentity.buildId
      });
      if (candidate.protocolFamily !== 'simplex-agent' || candidate.transport !== 'wss' ||
          candidate.transportRole !== 'agent-bridge' || candidate.agentApiVersion !== 7 || candidate.smpAgentProtocolVersion !== 8 ||
          typeof candidate.sourceRevision !== 'string' ||
          !/^[a-f0-9]{40,64}$/i.test(candidate.sourceRevision) ||
          typeof candidate.buildId !== 'string' || !candidate.buildId.trim()) {
        throw new TypeError('SimpleX Agent metadata is incomplete or invalid.');
      }

      state = 'verifying';
      registrationPromise = Promise.resolve().then(() =>
        options.verifyProvenance(Object.freeze({
          metadata: candidate,
          evidence: evidenceSnapshot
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
