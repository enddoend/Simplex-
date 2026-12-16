(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueContactBinding = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREFIX = 'smp-queue-contact-binding-';

  function queueBytes(value) {
    if (!(value instanceof Uint8Array) || value.byteLength < 16 || value.byteLength > 24) {
      throw new TypeError('A 16–24 byte SMP queue ID is required.');
    }
    return value.slice();
  }

  function hex(value) {
    return Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function validContactId(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(value)) {
      throw new TypeError('A valid local contact ID is required.');
    }
    return value;
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Queue contact binding options are required.');
    }
    const repository = options.repository;
    const lockManager = options.lockManager;
    if (!repository || typeof repository.get !== 'function' || typeof repository.put !== 'function') {
      throw new TypeError('An encrypted protocol repository is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab queue lock manager is required.');
    }

    async function bind(queueIdValue, contactIdValue) {
      const queueId = queueBytes(queueIdValue);
      const contactId = validContactId(contactIdValue);
      const key = hex(queueId);
      const recordId = PREFIX + key;
      return lockManager.run('smp-queue-binding-' + key, async () => {
        const existing = await repository.get('queue', recordId);
        if (existing) {
          if (existing.version !== 1 || existing.queueId !== key ||
              typeof existing.contactId !== 'string' ||
              !['active', 'revoked'].includes(existing.state)) {
            throw new Error('Stored SMP queue/contact binding is invalid; refusing overwrite.');
          }
          if (existing.contactId !== contactId) {
            throw new Error('SMP queue is already bound to a different contact.');
          }
          if (existing.state !== 'active') {
            throw new Error('SMP queue/contact binding has been revoked.');
          }
          return Object.freeze({ queueId: key, contactId, state: 'active' });
        }
        await repository.put('queue', recordId, {
          version: 1, queueId: key, contactId, state: 'active'
        });
        return Object.freeze({ queueId: key, contactId, state: 'active' });
      });
    }

    async function resolve(queueIdValue) {
      const queueId = queueBytes(queueIdValue);
      const key = hex(queueId);
      const record = await repository.get('queue', PREFIX + key);
      if (!record || record.version !== 1 || record.queueId !== key ||
          record.state !== 'active' || typeof record.contactId !== 'string' ||
          !/^[A-Za-z0-9_-]{1,96}$/.test(record.contactId)) return null;
      return record.contactId;
    }

    async function revoke(queueIdValue, expectedContactId) {
      const queueId = queueBytes(queueIdValue);
      const contactId = validContactId(expectedContactId);
      const key = hex(queueId);
      return lockManager.run('smp-queue-binding-' + key, async () => {
        const record = await repository.get('queue', PREFIX + key);
        if (!record || record.version !== 1 || record.queueId !== key ||
            record.contactId !== contactId || record.state !== 'active') return false;
        await repository.put('queue', PREFIX + key, {
          version: 1, queueId: key, contactId, state: 'revoked'
        });
        return true;
      });
    }

    return Object.freeze({ bind, resolve, revoke });
  }

  return Object.freeze({ create });
});
