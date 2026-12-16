(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexOpfsFileProvisioning = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const CONTRACT = 'pfcc-opfs-file-provisioning-v1';
  const DATABASE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
  const SUFFIXES = Object.freeze(['.sqlite', '.sqlite-journal', '.sqlite-wal', '.sqlite-shm']);
  const DEFAULT_MINIMUM_FREE_BYTES = 1024 * 1024;
  function create(options) {
    const settings = options || {};
    const scope = settings.scope || (typeof globalThis !== 'undefined' ? globalThis : null);
    if (!scope || scope.document || !scope.navigator || !scope.navigator.storage ||
        typeof scope.navigator.storage.getDirectory !== 'function') {
      throw new Error('OPFS provisioning must run in a worker-capable OPFS context.');
    }
    const storage = scope.navigator.storage;
    const getDirectory = storage.getDirectory.bind(storage);
    let provisioned = false;
    let closed = false;
    function assertActive() {
      if (closed) throw new Error('OPFS provisioning session is closed.');
      if (provisioned) throw new Error('This provisioning session has already completed.');
    }
    async function provision(databaseId) {
      assertActive();
      if (typeof databaseId !== 'string' || !DATABASE_ID.test(databaseId)) {
        throw new TypeError('Database ID must be a short alphanumeric identifier.');
      }
      const minimumFreeBytes = settings.minimumFreeBytes === undefined
        ? DEFAULT_MINIMUM_FREE_BYTES : settings.minimumFreeBytes;
      if (!Number.isSafeInteger(minimumFreeBytes) || minimumFreeBytes < 0 ||
          minimumFreeBytes > 64 * 1024 * 1024) {
        throw new TypeError('Minimum free-space requirement is outside the permitted bound.');
      }
      if (typeof storage.estimate === 'function') {
        const estimate = await storage.estimate();
        if (estimate && Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage) &&
            Math.max(0, estimate.quota - estimate.usage) < minimumFreeBytes) {
          throw new Error('Insufficient estimated OPFS quota for database provisioning.');
        }
      }
      const directory = await getDirectory();
      const filenames = SUFFIXES.map((suffix) => 'pfcc-' + databaseId + suffix);
      const created = [];
      const existing = [];
      for (const name of filenames) {
        let wasPresent = true;
        try { await directory.getFileHandle(name, { create: false }); }
        catch (error) {
          if (!error || error.name !== 'NotFoundError') throw error;
          wasPresent = false;
        }
        if (wasPresent) { existing.push(name); continue; }
        try {
          await directory.getFileHandle(name, { create: true });
          created.push(name);
        } catch (error) {
          const failure = new Error('OPFS provisioning stopped; existing files were preserved.');
          failure.cause = error;
          failure.createdFiles = Object.freeze(created.slice());
          failure.remainingFiles = Object.freeze(filenames.filter((item) =>
            !created.includes(item) && !existing.includes(item)));
          throw failure;
        }
      }
      provisioned = true;
      return Object.freeze({
        contract: CONTRACT, databaseId, filenames: Object.freeze(filenames),
        created: Object.freeze(created), existing: Object.freeze(existing),
        requiresPreopenBeforeSqlite: true, destructiveCleanupPerformed: false
      });
    }
    function close() { closed = true; }
    return Object.freeze({ contract: CONTRACT, provision, close, isClosed: () => closed });
  }
  return Object.freeze({ create, contract: CONTRACT, suffixes: SUFFIXES,
    defaultMinimumFreeBytes: DEFAULT_MINIMUM_FREE_BYTES });
});
