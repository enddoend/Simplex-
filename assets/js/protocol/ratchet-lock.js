(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCRatchetLock = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function validateContactId(contactId) {
    if (typeof contactId !== 'string' || contactId.length < 1 || contactId.length > 128 ||
        /[\u0000-\u001F\u007F]/.test(contactId)) {
      throw new TypeError('Invalid contact identifier for ratchet locking.');
    }
  }

  function toHex(bytes) {
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  class RatchetLock {
    constructor(options) {
      const settings = options || {};
      this.locks = settings.locks || (typeof navigator !== 'undefined' ? navigator.locks : null);
      this.crypto = settings.crypto || (typeof crypto !== 'undefined' ? crypto : null);
      if (!this.crypto || !this.crypto.subtle || typeof this.crypto.subtle.digest !== 'function') {
        throw new Error('Web Crypto is required for ratchet lock identifiers.');
      }
    }

    async lockName(contactId) {
      validateContactId(contactId);
      const digest = await this.crypto.subtle.digest('SHA-256', new TextEncoder().encode(contactId));
      return 'pfcc-ratchet-' + toHex(digest);
    }

    async run(contactId, operation) {
      validateContactId(contactId);
      if (typeof operation !== 'function') throw new TypeError('A ratchet operation callback is required.');
      if (!this.locks || typeof this.locks.request !== 'function') {
        throw new Error('This browser does not support Web Locks; ratchet operations are disabled to prevent concurrent state changes.');
      }
      const name = await this.lockName(contactId);
      let acquired = false;
      return this.locks.request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('This contact ratchet is active in another tab. Retry after that operation finishes.');
        acquired = true;
        return operation();
      }).then((result) => {
        if (!acquired) throw new Error('Unable to acquire the contact ratchet lock.');
        return result;
      });
    }
  }

  return Object.freeze({ RatchetLock });
});
