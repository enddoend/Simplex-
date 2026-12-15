(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpBrowserSecurityContext = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function create(options) {
    const settings = options || {};
    const sessionStore = settings.sessionStore;
    if (!sessionStore || typeof sessionStore.get !== 'function' ||
        typeof sessionStore.put !== 'function' || typeof sessionStore.list !== 'function' ||
        typeof sessionStore.delete !== 'function' || typeof sessionStore.putMany !== 'function' ||
        typeof sessionStore.deleteMany !== 'function') {
      throw new TypeError('An unlocked encrypted vault session store is required.');
    }
    if (typeof settings.verifyQueueEvent !== 'function') {
      throw new TypeError('A reviewed SimpleX Agent queue-event verifier is required; queue security cannot be initialized without it.');
    }

    const repositoryApi = settings.repositoryApi || root.PFCCProtocolRepository;
    const lockApi = settings.lockApi || root.PFCCRatchetLock;
    const queueStateApi = settings.queueStateApi || root.PFCCSmpQueueSecurityState;
    const sendGateApi = settings.sendGateApi || root.PFCCSmpQueueSendGate;
    if (!repositoryApi || typeof repositoryApi.ProtocolRepository !== 'function' ||
        !lockApi || typeof lockApi.RatchetLock !== 'function' ||
        !queueStateApi || typeof queueStateApi.create !== 'function' ||
        !sendGateApi || typeof sendGateApi.create !== 'function') {
      throw new Error('SimpleX browser security dependencies are unavailable.');
    }

    const Channel = Object.prototype.hasOwnProperty.call(settings, 'BroadcastChannel')
      ? settings.BroadcastChannel
      : (root && typeof root.BroadcastChannel === 'function' ? root.BroadcastChannel : null);
    if (typeof Channel !== 'function') {
      throw new Error('BroadcastChannel is required for cross-tab queue-state invalidation.');
    }
    const locks = Object.prototype.hasOwnProperty.call(settings, 'locks')
      ? settings.locks
      : (root && root.navigator ? root.navigator.locks : null);
    if (!locks || typeof locks.request !== 'function') {
      throw new Error('Web Locks are required for atomic cross-tab queue operations.');
    }
    const cryptoApi = Object.prototype.hasOwnProperty.call(settings, 'crypto')
      ? settings.crypto
      : (root && root.crypto ? root.crypto : null);
    if (!cryptoApi || !cryptoApi.subtle ||
        typeof cryptoApi.subtle.digest !== 'function') {
      throw new Error('Web Crypto is required for cross-tab lock identifiers.');
    }

    const repository = new repositoryApi.ProtocolRepository({ store: sessionStore });
    const lockManager = new lockApi.RatchetLock({ locks, crypto: cryptoApi });
    const channel = new Channel('pfcc-smp-queue-state-v1');
    let closed = false;
    let closePromise = null;

    try {
      const queueState = queueStateApi.create({
        verifyEvent: settings.verifyQueueEvent,
        repository,
        lockManager,
        channel
      });
      const queueSendGate = sendGateApi.create({ repository, lockManager });
      const initialization = Promise.resolve(queueState.ready);
      const ready = initialization.then(() => undefined);
      async function close() {
        if (closePromise) return closePromise;
        closed = true;
        closePromise = (async () => {
          try {
            if (channel && typeof channel.close === 'function') channel.close();
          } finally {
            // Do not lock the vault while queue-state recovery is still using it.
            // A failed initializer is still awaited before the shared store is closed.
            await initialization.catch(() => undefined);
            await repository.lock();
          }
        })();
        return closePromise;
      }
      return Object.freeze({
        repository,
        lockManager,
        queueState,
        queueSendGate,
        ready,
        close,
        get isClosed() { return closed; }
      });
    } catch (error) {
      try { if (channel && typeof channel.close === 'function') channel.close(); } catch (_) {}
      try { repository.lock(); } catch (_) {}
      throw error;
    }
  }

  return Object.freeze({ create });
});
