(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexAgentSession = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SESSION_RECORD_KEY = 'session-lifecycle';

  function endpointValue(contract, endpoint) {
    if (!contract || typeof contract.assertSecureEndpoint !== 'function') {
      throw new TypeError('The reviewed SimpleX Agent adapter contract is required.');
    }
    return contract.assertSecureEndpoint(endpoint);
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('SimpleX Agent session options are required.');
    }
    const registry = options.registry;
    const vaultBridge = options.vaultBridge;
    const contactAccess = options.contactAccess;
    const contract = options.contract;
    if (!registry || typeof registry.register !== 'function' ||
        typeof registry.disconnect !== 'function' || typeof registry.getAgent !== 'function' ||
        typeof registry.getState !== 'function') {
      throw new TypeError('A provenance-verified SimpleX Agent registry is required.');
    }
    if (!vaultBridge || typeof vaultBridge.put !== 'function' ||
        typeof vaultBridge.get !== 'function' || typeof vaultBridge.isActive !== 'function') {
      throw new TypeError('An unlocked encrypted Agent vault bridge is required.');
    }
    if (!contactAccess || typeof contactAccess.authorize !== 'function') {
      throw new TypeError('A server-authoritative local contact access guard is required.');
    }

    let state = 'idle';
    let agentMetadata = null;
    let endpoint = null;
    let startPromise = null;
    let stopPromise = null;
    let generation = 0;

    function snapshot() {
      return Object.freeze({
        state,
        generation,
        endpoint,
        agent: agentMetadata ? Object.freeze({
          protocolFamily: agentMetadata.protocolFamily,
          transport: agentMetadata.transport,
          transportRole: agentMetadata.transportRole,
          agentApiVersion: agentMetadata.agentApiVersion,
          smpAgentProtocolVersion: agentMetadata.smpAgentProtocolVersion,
          sourceRevision: agentMetadata.sourceRevision,
          buildId: agentMetadata.buildId
        }) : null
      });
    }

    function assertVaultActive() {
      if (!vaultBridge.isActive()) throw new Error('The encrypted vault is locked; SimpleX Agent operations are blocked.');
    }

    function assertConnected() {
      assertVaultActive();
      if (state !== 'connected' || registry.getState() !== 'registered' || !registry.getAgent()) {
        throw new Error('SimpleX Agent session is not connected.');
      }
    }

    async function start(request) {
      if (state === 'connected') {
        if (endpoint !== request.endpoint) throw new Error('SimpleX Agent session is already connected to another relay.');
        return snapshot();
      }
      if (state === 'starting') return startPromise;
      if (state !== 'idle' && state !== 'failed' && state !== 'stopped') {
        throw new Error('SimpleX Agent session cannot start from state ' + state + '.');
      }
      assertVaultActive();
      if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new TypeError('Agent start request must include the adapter, provenance evidence, and Agent bridge endpoint.');
      }
      const normalizedEndpoint = endpointValue(contract, request.endpoint);
      if (!request.adapter || request.evidence === undefined) {
        throw new TypeError('A pinned Agent adapter and provenance evidence are required.');
      }
      state = 'starting';
      generation += 1;
      endpoint = normalizedEndpoint;
      const currentGeneration = generation;
      startPromise = (async () => {
        let registered = false;
        try {
          const agent = await registry.register(request.adapter, request.evidence);
          registered = true;
          if (currentGeneration !== generation || state !== 'starting') {
            throw new Error('SimpleX Agent start was superseded.');
          }
          await agent.connect(normalizedEndpoint);
          if (currentGeneration !== generation || state !== 'starting') {
            throw new Error('SimpleX Agent start was superseded.');
          }
          agentMetadata = agent.metadata;
          await vaultBridge.put('agent', SESSION_RECORD_KEY, {
            version: 1,
            state: 'connected',
            endpoint: normalizedEndpoint,
            protocolFamily: agentMetadata.protocolFamily,
            transport: agentMetadata.transport,
            transportRole: agentMetadata.transportRole,
            agentApiVersion: agentMetadata.agentApiVersion,
          smpAgentProtocolVersion: agentMetadata.smpAgentProtocolVersion,
            sourceRevision: agentMetadata.sourceRevision,
            buildId: agentMetadata.buildId
          });
          state = 'connected';
          return snapshot();
        } catch (error) {
          const supersededByStop = state === 'stopping' && currentGeneration !== generation;
          if (!supersededByStop && (registered || registry.getState() !== 'empty')) {
            await registry.disconnect().catch(() => {});
          }
          agentMetadata = null;
          endpoint = null;
          if (!supersededByStop) {
            state = 'failed';
            try {
              await vaultBridge.put('agent', SESSION_RECORD_KEY, {
                version: 1, state: 'failed', failureCode: 'agent-session-start-failed'
              });
            } catch (ignored) { /* preserve original failure; vault remains fail-closed */ }
          }
          throw error;
        } finally {
          startPromise = null;
        }
      })();
      return startPromise;
    }

    async function createConnection(request) {
      assertConnected();
      if (!request || typeof request !== 'object' || Array.isArray(request)) {
        throw new TypeError('A contact-scoped SimpleX connection request is required.');
      }
      if (typeof request.localContactId !== 'string' ||
          !/^[A-Za-z0-9_-]{1,96}$/.test(request.localContactId)) {
        throw new TypeError('A valid local SimpleX contact ID is required.');
      }
      const localContactId = request.localContactId;
      const agentRequest = request.agentRequest;
      if (!agentRequest || typeof agentRequest !== 'object' || Array.isArray(agentRequest)) {
        throw new TypeError('The reviewed SimpleX Agent connection request payload is required.');
      }
      // Membership is checked immediately before handing the operation to the
      // trusted Agent. No WP contact ID is inferred from the local SimpleX ID.
      const decision = await contactAccess.authorize(localContactId);
      if (!decision || decision.allowed !== true) {
        throw new Error('SimpleX connection creation denied by WordPress contact and membership policy.');
      }
      assertConnected();
      const agent = registry.getAgent();
      return agent.createConnection(agentRequest);
    }

    async function stop(reason) {
      if (state === 'idle' || state === 'stopped') return false;
      if (state === 'stopping') return stopPromise;
      state = 'stopping';
      generation += 1;
      stopPromise = (async () => {
        let disconnectError = null;
        // If shutdown races startup, let registration/connect cleanup settle
        // before asking the registry to disconnect a second time.
        if (startPromise) {
          try { await startPromise; } catch (error) {
            if (state !== 'stopping') disconnectError = error;
          }
        }
        try {
          await registry.disconnect();
        } catch (error) {
          if (!disconnectError) disconnectError = error;
        }
        agentMetadata = null;
        endpoint = null;
        try {
          assertVaultActive();
          await vaultBridge.put('agent', SESSION_RECORD_KEY, {
            version: 1,
            state: disconnectError ? 'cleanup-failed' : 'stopped',
            reason: typeof reason === 'string' ? reason.slice(0, 64) : 'client-stop'
          });
        } catch (error) {
          if (!disconnectError) disconnectError = error;
        }
        state = disconnectError ? 'failed' : 'stopped';
        if (disconnectError) throw disconnectError;
        return true;
      })().finally(() => { stopPromise = null; });
      return stopPromise;
    }

    return Object.freeze({
      start,
      createConnection,
      stop,
      getSnapshot: snapshot
    });
  }

  return Object.freeze({ create });
});
