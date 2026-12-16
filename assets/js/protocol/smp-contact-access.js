(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpContactAccess = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREFIX = 'smp-wp-contact-binding-';

  function localId(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(value)) {
      throw new TypeError('A valid local SimpleX contact ID is required.');
    }
    return value;
  }

  function wpId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new TypeError('A valid WordPress contact ID is required.');
    }
    return id;
  }

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Contact access options are required.');
    }
    const repository = options.repository;
    const lockManager = options.lockManager;
    const signedAuthorize = options.signedAuthorize;
    if (!repository || typeof repository.get !== 'function' || typeof repository.put !== 'function') {
      throw new TypeError('An encrypted protocol repository is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab contact lock manager is required.');
    }
    if (typeof signedAuthorize !== 'function') {
      throw new TypeError('A signed server-authoritative WordPress authorization callback is required.');
    }

    async function bind(localContactId, wordpressContactId) {
      const local = localId(localContactId);
      const wp = wpId(wordpressContactId);
      const key = PREFIX + local;
      return lockManager.run('smp-wp-contact-' + local, async () => {
        const existing = await repository.get('session', key);
        if (existing) {
          if (existing.version !== 1 || existing.localContactId !== local ||
              !Number.isSafeInteger(existing.wordpressContactId) ||
              !['active', 'revoked'].includes(existing.state)) {
            throw new Error('Stored local/WordPress contact binding is invalid; refusing overwrite.');
          }
          if (existing.wordpressContactId !== wp) {
            throw new Error('Local SimpleX contact is already bound to another WordPress contact.');
          }
          if (existing.state !== 'active') {
            throw new Error('Local/WordPress contact binding has been revoked.');
          }
          return Object.freeze({ localContactId: local, wordpressContactId: wp, state: 'active' });
        }
        await repository.put('session', key, {
          version: 1, localContactId: local, wordpressContactId: wp, state: 'active'
        });
        return Object.freeze({ localContactId: local, wordpressContactId: wp, state: 'active' });
      });
    }

    async function resolve(localContactId) {
      const local = localId(localContactId);
      const record = await repository.get('session', PREFIX + local);
      if (!record || record.version !== 1 || record.localContactId !== local ||
          !Number.isSafeInteger(record.wordpressContactId) || record.wordpressContactId < 1 ||
          record.state !== 'active') return null;
      return record.wordpressContactId;
    }

    async function authorize(localContactId) {
      const local = localId(localContactId);
      const wordpressContactId = await resolve(local);
      if (wordpressContactId === null) {
        throw new Error('Chat access denied: local contact has no active trusted WordPress binding.');
      }
      // Never cache grants: every protocol operation reaches the signed WP endpoint.
      const decision = await signedAuthorize(wordpressContactId);
      if (decision !== true && !(decision && decision.allowed === true &&
          Number(decision.contact_id) === wordpressContactId)) {
        throw new Error('Chat access denied by the WordPress membership and contact policy.');
      }
      return Object.freeze({ allowed: true, localContactId: local, wordpressContactId });
    }

    async function revoke(localContactId, expectedWordPressContactId) {
      const local = localId(localContactId);
      const wp = wpId(expectedWordPressContactId);
      return lockManager.run('smp-wp-contact-' + local, async () => {
        const key = PREFIX + local;
        const record = await repository.get('session', key);
        if (!record || record.version !== 1 || record.localContactId !== local ||
            record.wordpressContactId !== wp || record.state !== 'active') return false;
        await repository.put('session', key, {
          version: 1, localContactId: local, wordpressContactId: wp, state: 'revoked'
        });
        return true;
      });
    }

    return Object.freeze({ bind, resolve, authorize, revoke });
  }

  return Object.freeze({ create });
});
