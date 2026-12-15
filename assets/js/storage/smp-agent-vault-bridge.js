(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexAgentVaultBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ALLOWED_NAMESPACES = Object.freeze(['agent', 'connection', 'queue', 'ratchet']);
  const MAX_KEY_LENGTH = 96;
  const MAX_BATCH = 100;
  const MAX_LIST = 500;

  function validateNamespace(namespace) {
    if (!ALLOWED_NAMESPACES.includes(namespace)) {
      throw new TypeError('SimpleX Agent storage namespace is not permitted.');
    }
  }

  function validateKey(key) {
    if (typeof key !== 'string' || key.length < 1 || key.length > MAX_KEY_LENGTH ||
        !/^[A-Za-z0-9._:-]+$/.test(key) || key.includes('..')) {
      throw new TypeError('SimpleX Agent storage key is invalid.');
    }
  }

  function snapshot(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) ||
        (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new TypeError('SimpleX Agent records must be plain objects.');
    }
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Reflect.ownKeys(descriptors);
    if (keys.length > 64 || keys.some((key) => typeof key !== 'string')) {
      throw new TypeError('SimpleX Agent record exceeds the field limit.');
    }
    const copy = Object.create(null);
    let bytes = 0;
    keys.forEach((key) => {
      const descriptor = descriptors[key];
      if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
        throw new TypeError('SimpleX Agent records cannot contain accessors.');
      }
      const item = descriptor.value;
      if (typeof item === 'string') {
        bytes += item.length * 2;
        copy[key] = item;
      } else if (typeof item === 'number' && Number.isFinite(item)) {
        copy[key] = item;
      } else if (typeof item === 'boolean' || item === null) {
        copy[key] = item;
      } else if (item instanceof Uint8Array) {
        bytes += item.byteLength;
        copy[key] = new Uint8Array(item);
      } else {
        throw new TypeError('SimpleX Agent records support only scalar fields and Uint8Array values.');
      }
      if (bytes > 256 * 1024) throw new RangeError('SimpleX Agent record exceeds 256 KiB.');
    });
    return Object.freeze(copy);
  }

  function create(options) {
    if (!options || typeof options !== 'object' || !options.sessionStore ||
        typeof options.sessionStore.get !== 'function' ||
        typeof options.sessionStore.put !== 'function' ||
        typeof options.sessionStore.list !== 'function' ||
        typeof options.sessionStore.delete !== 'function') {
      throw new TypeError('An unlocked encrypted IndexedDB vault session is required.');
    }
    if (typeof options.withLock !== 'function') {
      throw new TypeError('A cross-tab exclusive lock provider is required.');
    }

    const store = options.sessionStore;
    let active = true;
    const prefix = 'simplex/agent/';

    function assertActive() {
      if (!active) throw new Error('SimpleX Agent vault bridge is locked.');
    }
    function id(namespace, key) {
      validateNamespace(namespace);
      validateKey(key);
      return prefix + namespace + '/' + key;
    }

    async function get(namespace, key) {
      assertActive();
      const recordId = id(namespace, key);
      return options.withLock('simplex-agent-vault-' + namespace, async () => {
        assertActive();
        const value = await store.get(recordId);
        assertActive();
        return value === null || value === undefined ? null : snapshot(value);
      });
    }

    async function put(namespace, key, value) {
      assertActive();
      const recordId = id(namespace, key);
      const safeValue = snapshot(value);
      return options.withLock('simplex-agent-vault-' + namespace, async () => {
        assertActive();
        await store.put(recordId, safeValue);
        assertActive();
        return true;
      });
    }

    async function putMany(namespace, records) {
      assertActive();
      validateNamespace(namespace);
      if (!Array.isArray(records) || records.length < 1 || records.length > MAX_BATCH ||
          typeof store.putMany !== 'function') {
        throw new TypeError('Atomic Agent batch storage requires 1–100 records and vault putMany support.');
      }
      const seen = new Set();
      const safe = records.map((record) => {
        if (!record || typeof record !== 'object') throw new TypeError('Agent batch record is invalid.');
        const key = record.key;
        validateKey(key);
        if (seen.has(key)) throw new TypeError('Agent batch contains duplicate keys.');
        seen.add(key);
        return Object.freeze({ id: id(namespace, key), value: snapshot(record.value) });
      });
      return options.withLock('simplex-agent-vault-' + namespace, async () => {
        assertActive();
        await store.putMany(safe);
        assertActive();
        return safe.length;
      });
    }

    async function list(namespace, limit) {
      assertActive();
      validateNamespace(namespace);
      const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(MAX_LIST, limit)) : 100;
      const namespacePrefix = prefix + namespace + '/';
      return options.withLock('simplex-agent-vault-' + namespace, async () => {
        assertActive();
        const rows = await store.list();
        assertActive();
        return rows.filter((row) => row && typeof row.id === 'string' && row.id.startsWith(namespacePrefix))
          .slice(0, count)
          .map((row) => row.id.slice(namespacePrefix.length));
      });
    }

    async function remove(namespace, key) {
      assertActive();
      const recordId = id(namespace, key);
      return options.withLock('simplex-agent-vault-' + namespace, async () => {
        assertActive();
        await store.delete(recordId);
        assertActive();
        return true;
      });
    }

    async function close() {
      if (!active) return false;
      active = false;
      return true;
    }

    return Object.freeze({ get, put, putMany, list, remove, close, isActive: () => active });
  }

  return Object.freeze({
    create,
    allowedNamespaces: ALLOWED_NAMESPACES,
    maxBatch: MAX_BATCH
  });
});
