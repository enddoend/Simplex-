(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueSendGate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREFIX = 'smp-sender-state-';

  function copyQueueId(value) {
    if (!(value instanceof Uint8Array) || value.byteLength < 16 || value.byteLength > 24) {
      throw new RangeError('SMP sender queue ID must contain 16–24 bytes.');
    }
    return value.slice();
  }

  function hex(bytes) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('SMP queue SEND gate options are required.');
    }
    const repository = options.repository;
    const lockManager = options.lockManager;
    if (!repository || typeof repository.get !== 'function') {
      throw new TypeError('An unlocked encrypted queue-state repository is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab queue lock manager is required.');
    }

    async function run(queueIdValue, hasAuthorization, operation) {
      const queueId = copyQueueId(queueIdValue);
      if (typeof hasAuthorization !== 'boolean') throw new TypeError('Authorization presence must be explicit.');
      if (typeof operation !== 'function') throw new TypeError('A SEND operation callback is required.');
      const key = hex(queueId);
      return lockManager.run('smp-queue-' + key, async () => {
        // The authoritative encrypted record is read only after acquiring the
        // exact same lock used by queue lifecycle transitions.
        const stored = await repository.get('queue', PREFIX + key);
        if (!stored || stored.schemaVersion !== 1 ||
            !(stored.queueId instanceof Uint8Array) ||
            hex(stored.queueId) !== key ||
            !Number.isSafeInteger(stored.sequence) || stored.sequence < 1 ||
            !['unsecured', 'secured'].includes(stored.state)) {
          throw new Error('SMP SEND is blocked: sender queue state is missing, deleted, stale or invalid.');
        }
        if (stored.state === 'unsecured' && hasAuthorization) {
          throw new Error('SMP SEND on an unsecured queue must be unsigned.');
        }
        if (stored.state === 'secured' && !hasAuthorization) {
          throw new Error('SMP SEND on a secured queue requires authorization.');
        }
        return operation(stored.state);
      });
    }

    return Object.freeze({ run });
  }

  return Object.freeze({ create });
});
