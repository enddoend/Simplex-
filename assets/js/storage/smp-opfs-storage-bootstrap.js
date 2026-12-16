(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexOpfsStorageBootstrap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const CONTRACT = 'pfcc-opfs-storage-bootstrap-v1';
  function create(options) {
    const settings = options || {};
    const scope = settings.scope;
    const provisioningApi = settings.provisioningApi ||
      (typeof globalThis !== 'undefined' && globalThis.PFCCSimplexOpfsFileProvisioning);
    const storeApi = settings.storeApi ||
      (typeof globalThis !== 'undefined' && globalThis.PFCCSimplexOpfsSyncWorkerStore);
    const registryApi = settings.registryApi ||
      (typeof globalThis !== 'undefined' && globalThis.PFCCSimplexOpfsPreopenedFileRegistry);
    if (!provisioningApi || typeof provisioningApi.create !== 'function' ||
        !storeApi || typeof storeApi.create !== 'function' ||
        !registryApi || typeof registryApi.create !== 'function') {
      throw new TypeError('OPFS provisioning, sync-worker store and file registry modules are required.');
    }
    const provisioner = provisioningApi.create({ scope, minimumFreeBytes: settings.minimumFreeBytes });
    const store = storeApi.create({ scope });
    let registry = null;
    let state = 'idle';
    let initPromise = null;
    let closePromise = null;
    let provisionResult = null;

    function assertReady() {
      if (state !== 'ready' || !registry) throw new Error('OPFS storage bootstrap is not ready.');
    }

    function initialize(databaseId) {
      if (state === 'ready') return Promise.reject(new Error('OPFS storage bootstrap is already initialized.'));
      if (state === 'initializing') return Promise.reject(new Error('OPFS storage bootstrap initialization is already in progress.'));
      if (state !== 'idle') return Promise.reject(new Error('OPFS storage bootstrap cannot initialize from state: ' + state));
      state = 'initializing';
      initPromise = (async () => {
        try {
          provisionResult = await provisioner.provision(databaseId);
          if (state !== 'initializing') throw new Error('OPFS storage bootstrap was closed during provisioning.');
          await store.prepare(provisionResult.filenames);
          if (state !== 'initializing') throw new Error('OPFS storage bootstrap was closed during file preparation.');
          registry = registryApi.create({ store });
          registry.register(provisionResult.filenames);
          registry.seal();
          if (state !== 'initializing') throw new Error('OPFS storage bootstrap was closed before activation.');
          state = 'ready';
          return Object.freeze({
            contract: CONTRACT,
            databaseId: provisionResult.databaseId,
            filenames: provisionResult.filenames,
            created: provisionResult.created,
            existing: provisionResult.existing
          });
        } catch (error) {
          state = state === 'closed' ? 'closed' : 'failed';
          try { if (registry) registry.close(); } catch (_) {}
          try { store.close(); } catch (_) {}
          throw error;
        }
      })();
      return initPromise;
    }

    function open(path, flags) { assertReady(); return registry.open(path, flags); }
    function access(path, flags) { assertReady(); return registry.access(path, flags); }
    function fullPathname(path) { assertReady(); return registry.fullPathname(path); }

    function close() {
      if (closePromise) return closePromise;
      state = 'closed';
      closePromise = (async () => {
        if (initPromise) {
          try { await initPromise; } catch (_) {}
        }
        let failure = null;
        try { if (registry) registry.close(); } catch (error) { failure = error; }
        try { store.close(); } catch (error) { if (!failure) failure = error; }
        try { provisioner.close(); } catch (error) { if (!failure) failure = error; }
        if (failure) throw failure;
      })();
      return closePromise;
    }

    return Object.freeze({
      contract: CONTRACT, initialize, open, access, fullPathname, close,
      status: () => state,
      isReady: () => state === 'ready'
    });
  }
  return Object.freeze({ create, contract: CONTRACT });
});
