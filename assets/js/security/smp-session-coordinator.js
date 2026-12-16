(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexSessionCoordinator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const OPERATIONS = new Set(['append', 'appendMany', 'get', 'listConversation', 'remove']);

  function requiredFunction(value, label) {
    if (typeof value !== 'function') throw new TypeError(label + ' must be a function.');
    return value;
  }

  function create(options) {
    const settings = options || {};
    const createWorkerClient = requiredFunction(settings.createWorkerClient, 'Worker client factory');
    const createAccessGuard = requiredFunction(settings.createAccessGuard, 'Access guard factory');
    const createVaultLifecycle = requiredFunction(settings.createVaultLifecycle, 'Vault lifecycle factory');
    const authorize = requiredFunction(settings.authorize, 'Server authorization callback');
    const accountId = String(settings.accountId || '');
    if (!/^[1-9][0-9]{0,14}$/.test(accountId)) {
      throw new TypeError('A valid WordPress account ID is required.');
    }

    let state = 'locked';
    let workerClient = null;
    let accessGuard = null;
    let lifecycle = null;
    let cleanupPromise = null;
    let terminal = false;

    function handleLifecycleLock(reason) {
      const controller = lifecycle;
      const pending = cleanup(reason);
      pending.finally(() => {
        if (controller && lifecycle === controller) {
          try { controller.destroy(); } catch (_) {}
          lifecycle = null;
        }
      });
      return pending;
    }

    function cleanup(reason) {
      if (cleanupPromise) return cleanupPromise;
      const client = workerClient;
      const guard = accessGuard;
      workerClient = null;
      accessGuard = null;
      state = terminal ? 'closed' : 'locked';
      if (guard) {
        try { guard.close(); } catch (_) { /* fail closed */ }
      }
      cleanupPromise = (async () => {
        if (client) {
          try { await client.close(); } catch (_) { /* worker termination remains best effort */ }
        }
        return reason || 'locked';
      })().finally(() => {
        cleanupPromise = null;
      });
      return cleanupPromise;
    }

    async function unlock(passphrase) {
      if (terminal) throw new Error('SimpleX session coordinator is closed.');
      if (state === 'unlocked') throw new Error('SimpleX session is already unlocked.');
      if (cleanupPromise) await cleanupPromise;
      if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 4096) {
        throw new TypeError('Vault passphrase must contain 12 to 4096 characters.');
      }

      state = 'unlocking';
      let client;
      try {
        client = createWorkerClient();
      } catch (error) {
        state = 'locked';
        throw error;
      }
      if (!client || typeof client.unlock !== 'function' || typeof client.close !== 'function' ||
          Array.from(OPERATIONS).some((operation) => typeof client[operation] !== 'function')) {
        state = 'locked';
        if (client && typeof client.close === 'function') {
          try { await client.close(); } catch (_) { /* invalid clients remain fail-closed */ }
        }
        throw new TypeError('Worker client factory returned an invalid client.');
      }
      workerClient = client;
      try {
        accessGuard = createAccessGuard({ authorize });
      } catch (error) {
        await cleanup('access-guard-factory-failed');
        throw error;
      }
      if (!accessGuard || typeof accessGuard.run !== 'function' || typeof accessGuard.close !== 'function') {
        await cleanup('invalid-access-guard');
        throw new TypeError('Access guard factory returned an invalid guard.');
      }
      try {
        lifecycle = createVaultLifecycle({
          accountId,
          idleMs: settings.idleMs,
          document: settings.document,
          window: settings.window,
          channelFactory: settings.channelFactory,
          onLock: (reason) => handleLifecycleLock(reason)
        });
      } catch (error) {
        await cleanup('vault-lifecycle-factory-failed');
        throw error;
      }
      if (!lifecycle || typeof lifecycle.start !== 'function' ||
          typeof lifecycle.unlock !== 'function' || typeof lifecycle.lock !== 'function' ||
          typeof lifecycle.destroy !== 'function') {
        await cleanup('invalid-lifecycle');
        state = 'locked';
        throw new TypeError('Vault lifecycle factory returned an invalid controller.');
      }

      try {
        lifecycle.start();
        try {
          await client.unlock(passphrase);
        } finally {
          // Drop this coordinator's reference as soon as the worker handshake settles.
          // Worker messaging and JavaScript strings cannot be reliably zeroized.
          passphrase = '';
        }
        if (terminal || state !== 'unlocking') throw new Error('SimpleX session was locked during unlock.');
        lifecycle.unlock();
        if (lifecycle.isLocked && lifecycle.isLocked()) throw new Error('Vault remained locked after unlock.');
        state = 'unlocked';
        return true;
      } catch (error) {
        await cleanup('unlock-failed');
        try { lifecycle.destroy(); } catch (_) {}
        lifecycle = null;
        state = terminal ? 'closed' : 'locked';
        throw error;
      }
    }

    async function run(contactId, operation, ...args) {
      if (terminal || state !== 'unlocked' || !workerClient || !accessGuard) {
        throw new Error('Unlock the SimpleX vault before using chat operations.');
      }
      if (!OPERATIONS.has(operation)) throw new TypeError('Unsupported encrypted chat operation.');
      const guard = accessGuard;
      const client = workerClient;
      return guard.run(contactId, async () => {
        if (terminal || state !== 'unlocked' || client !== workerClient) {
          throw new Error('SimpleX session was locked before the operation began.');
        }
        const method = client[operation];
        if (typeof method !== 'function') throw new Error('Worker client does not implement the requested operation.');
        return method.apply(client, args);
      });
    }

    async function lock(reason) {
      if (terminal) return false;
      const wasActive = state !== 'locked';
      if (lifecycle && wasActive) lifecycle.lock(reason || 'manual');
      await cleanup(reason || 'manual');
      if (lifecycle) {
        try { lifecycle.destroy(); } catch (_) {}
        lifecycle = null;
      }
      return wasActive;
    }

    async function close() {
      if (terminal) return;
      terminal = true;
      if (lifecycle) {
        try { lifecycle.destroy(); } catch (_) {}
        lifecycle = null;
      }
      await cleanup('coordinator-closed');
      state = 'closed';
    }

    return Object.freeze({
      unlock,
      run,
      lock,
      close,
      get state() { return state; }
    });
  }

  return Object.freeze({ create, operations: Object.freeze(Array.from(OPERATIONS)) });
});
