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
    const seen = new WeakSet();
    const budget = { nodes: 0, bytes: 0 };
    function clone(input, depth) {
      if (input === null || typeof input === 'boolean') return input;
      if (typeof input === 'number') {
        if (!Number.isFinite(input)) throw new TypeError('Agent record numbers must be finite.');
        return input;
      }
      if (typeof input === 'string') {
        budget.bytes += input.length * 2;
        if (budget.bytes > 256 * 1024) throw new RangeError('SimpleX Agent record exceeds 256 KiB.');
        return input;
      }
      if (typeof input !== 'object' || depth > 16) throw new TypeError('Agent record contains an unsupported value.');
      budget.nodes += 1;
      if (budget.nodes > 2048 || seen.has(input)) throw new TypeError('Agent record is cyclic or exceeds the node limit.');
      if (input instanceof Uint8Array) {
        budget.bytes += input.byteLength;
        if (budget.bytes > 256 * 1024) throw new RangeError('SimpleX Agent record exceeds 256 KiB.');
        return new Uint8Array(input);
      }
      if (input instanceof ArrayBuffer) {
        budget.bytes += input.byteLength;
        if (budget.bytes > 256 * 1024) throw new RangeError('SimpleX Agent record exceeds 256 KiB.');
        return input.slice(0);
      }
      if (ArrayBuffer.isView(input)) throw new TypeError('Agent records support only Uint8Array binary data.');
      const array = Array.isArray(input);
      if (!array) {
        const prototype = Object.getPrototypeOf(input);
        if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Agent records must use plain objects.');
      }
      seen.add(input);
      let copy;
      const descriptors = Object.getOwnPropertyDescriptors(input);
      if (array) {
        if (input.length > 256) throw new TypeError('Agent record array exceeds the item limit.');
        copy = [];
        for (let index = 0; index < input.length; index += 1) {
          const descriptor = descriptors[String(index)];
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) throw new TypeError('Agent arrays cannot contain holes or accessors.');
          copy.push(clone(descriptor.value, depth + 1));
        }
        if (Reflect.ownKeys(input).some((key) => key !== 'length' &&
            !(typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key) && Number(key) < input.length))) {
          throw new TypeError('Agent arrays cannot contain extra properties.');
        }
      } else {
        const keys = Reflect.ownKeys(descriptors);
        if (keys.length > 64 || keys.some((key) => typeof key !== 'string')) throw new TypeError('Agent record exceeds the field limit.');
        copy = Object.create(null);
        keys.forEach((key) => {
          const descriptor = descriptors[key];
          if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) throw new TypeError('Agent records cannot contain accessors.');
          budget.bytes += key.length * 2;
          if (budget.bytes > 256 * 1024) throw new RangeError('SimpleX Agent record exceeds 256 KiB.');
          copy[key] = clone(descriptor.value, depth + 1);
        });
      }
      seen.delete(input);
      return Array.isArray(copy) ? Object.freeze(copy) : Object.freeze(copy);
    }
    const result = clone(value, 0);
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new TypeError('SimpleX Agent records must be plain objects.');
    return result;
  }

  function create(options) {
    if (!options || typeof options !== 'object' || !options.sessionStore ||
        typeof options.sessionStore.get !== 'function' ||
        typeof options.sessionStore.put !== 'function' ||
        typeof options.sessionStore.list !== 'function' ||
        typeof options.sessionStore.delete !== 'function' ||
        (typeof options.closeSession !== 'function' && typeof options.sessionStore.close !== 'function') ||
        (options.closeSession !== undefined && typeof options.closeSession !== 'function')) {
      throw new TypeError('A closeable unlocked encrypted IndexedDB vault session is required.');
    }
    if (typeof options.withLock !== 'function') {
      throw new TypeError('A cross-tab exclusive lock provider is required.');
    }

    // Snapshot validated capabilities so later mutation of the caller's
    // options object or adapter cannot replace the lock or shutdown boundary.
    const session = options.sessionStore;
    const store = Object.freeze({
      get: session.get.bind(session),
      put: session.put.bind(session),
      putMany: typeof session.putMany === 'function' ? session.putMany.bind(session) : null,
      list: session.list.bind(session),
      delete: session.delete.bind(session),
      close: typeof session.close === 'function' ? session.close.bind(session) : null
    });
    const withLock = options.withLock;
    const closeSession = options.closeSession;
    let active = true;
    let closePromise = null;
    const prefix = 'simplex/agent/';

    let activeOperations = 0;
    let drainResolve = null;
    let drainPromise = null;

    function assertActive() {
      if (!active) throw new Error('SimpleX Agent vault bridge is locked.');
    }

    function beginOperation() {
      assertActive();
      activeOperations += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeOperations -= 1;
        if (!active && activeOperations === 0 && drainResolve) {
          drainResolve();
          drainResolve = null;
        }
      };
    }

    async function withOperation(operation) {
      const release = beginOperation();
      try {
        return await operation();
      } finally {
        release();
      }
    }
    function id(namespace, key) {
      validateNamespace(namespace);
      validateKey(key);
      return prefix + namespace + '/' + key;
    }

    async function get(namespace, key) {
      return withOperation(async () => {
        const recordId = id(namespace, key);
        return withLock('simplex-agent-vault-' + namespace, async () => {
          const value = await store.get(recordId);
          return value === null || value === undefined ? null : snapshot(value);
        });
      });
    }

    async function put(namespace, key, value) {
      return withOperation(async () => {
        const recordId = id(namespace, key);
        const safeValue = snapshot(value);
        return withLock('simplex-agent-vault-' + namespace, async () => {
          await store.put(recordId, safeValue);
          return true;
        });
      });
    }

    async function putMany(namespace, records) {
      return withOperation(async () => {
      validateNamespace(namespace);
      if (!Array.isArray(records) || records.length < 1 || records.length > MAX_BATCH ||
          typeof store.putMany !== 'function' || store.putMany === null) {
        throw new TypeError('Atomic Agent batch storage requires 1–100 records and vault putMany support.');
      }
      const seen = new Set();
      const safe = records.map((record) => {
        if (!record || typeof record !== 'object' || Array.isArray(record) ||
            (Object.getPrototypeOf(record) !== Object.prototype && Object.getPrototypeOf(record) !== null)) {
          throw new TypeError('Agent batch record must be a plain object.');
        }
        const descriptors = Object.getOwnPropertyDescriptors(record);
        const keys = Reflect.ownKeys(descriptors);
        if (keys.length !== 2 || !keys.includes('key') || !keys.includes('value')) {
          throw new TypeError('Agent batch record must contain exactly key and value fields.');
        }
        const keyDescriptor = descriptors.key;
        const valueDescriptor = descriptors.value;
        if (!Object.prototype.hasOwnProperty.call(keyDescriptor, 'value') ||
            !Object.prototype.hasOwnProperty.call(valueDescriptor, 'value')) {
          throw new TypeError('Agent batch fields must be own data properties.');
        }
        const key = keyDescriptor.value;
        validateKey(key);
        if (seen.has(key)) throw new TypeError('Agent batch contains duplicate keys.');
        seen.add(key);
        return Object.freeze({ id: id(namespace, key), value: snapshot(valueDescriptor.value) });
      });
      return withLock('simplex-agent-vault-' + namespace, async () => {
        await store.putMany(safe);
        return safe.length;
      });
      });
    }

    async function list(namespace, limit) {
      return withOperation(async () => {
      validateNamespace(namespace);
      const count = Number.isSafeInteger(limit) ? Math.max(1, Math.min(MAX_LIST, limit)) : 100;
      const namespacePrefix = prefix + namespace + '/';
      return withLock('simplex-agent-vault-' + namespace, async () => {
        const rows = await store.list();
        if (!Array.isArray(rows)) throw new TypeError('Vault list operation returned an invalid result.');
        const keys = [];
        rows.forEach((row) => {
          if (!row || typeof row !== 'object') return;
          const descriptor = Object.getOwnPropertyDescriptor(row, 'id');
          if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
              typeof descriptor.value !== 'string') return;
          if (descriptor.value.startsWith(namespacePrefix)) {
            keys.push(descriptor.value.slice(namespacePrefix.length));
          }
        });
        return keys.slice(0, count);
      });
      });
    }

    async function remove(namespace, key) {
      return withOperation(async () => {
        const recordId = id(namespace, key);
        return withLock('simplex-agent-vault-' + namespace, async () => {
          await store.delete(recordId);
          return true;
        });
      });
    }

    async function close() {
      if (closePromise) return closePromise;
      if (!active) return false;
      active = false;
      closePromise = (async () => {
        if (activeOperations > 0) {
          drainPromise = new Promise((resolve) => { drainResolve = resolve; });
          await drainPromise;
        }
        if (typeof closeSession === 'function') {
          await closeSession();
        } else {
          await store.close();
        }
        return true;
      })();
      return closePromise;
    }

    return Object.freeze({ get, put, putMany, list, remove, close, isActive: () => active });
  }

  async function createFromVaultStore(options) {
    if (!options || typeof options !== 'object' || !options.vaultStore ||
        typeof options.vaultStore.unlockProtocolStore !== 'function') {
      throw new TypeError('A VaultStore with unlockProtocolStore support is required.');
    }
    if (typeof options.withLock !== 'function') {
      throw new TypeError('A cross-tab exclusive lock provider is required.');
    }
    if (typeof options.passphrase !== 'string' || options.passphrase.length < 1) {
      throw new TypeError('A non-empty vault passphrase is required to unlock the Agent session.');
    }

    // The passphrase is used only for this unlock operation and is not retained
    // by the bridge or copied into Agent storage records.
    const sessionStore = await options.vaultStore.unlockProtocolStore(options.passphrase);
    try {
      if (!sessionStore || typeof sessionStore.get !== 'function' ||
          typeof sessionStore.put !== 'function' || typeof sessionStore.putMany !== 'function' ||
          typeof sessionStore.list !== 'function' || typeof sessionStore.delete !== 'function' ||
          typeof sessionStore.close !== 'function') {
        throw new TypeError('VaultStore returned an incomplete or non-closeable protocol session.');
      }
      return create({
        sessionStore,
        withLock: options.withLock,
        closeSession: () => sessionStore.close()
      });
    } catch (error) {
      if (sessionStore && typeof sessionStore.close === 'function') {
        await Promise.resolve().then(() => sessionStore.close()).catch(() => {});
      }
      throw error;
    }
  }

  return Object.freeze({
    create,
    createFromVaultStore,
    allowedNamespaces: ALLOWED_NAMESPACES,
    maxBatch: MAX_BATCH
  });
});
