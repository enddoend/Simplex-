(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimplexWebLockProvider = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PREFIX = 'pfcc-simplex-vault-v1-';

  function create(options) {
    const settings = options || {};
    const locks = settings.locks || (typeof navigator !== 'undefined' ? navigator.locks : null);
    const cryptoProvider = settings.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    const Encoder = settings.TextEncoder || (typeof TextEncoder !== 'undefined' ? TextEncoder : null);
    if (!locks || typeof locks.request !== 'function') {
      throw new Error('Web Locks are required for cross-tab Agent vault coordination.');
    }
    if (!cryptoProvider || !cryptoProvider.subtle || typeof cryptoProvider.subtle.digest !== 'function' || !Encoder) {
      throw new Error('Web Crypto and TextEncoder are required for private vault lock identifiers.');
    }

    // Capture the validated capabilities once; callers cannot replace them later.
    const request = locks.request.bind(locks);
    const digest = cryptoProvider.subtle.digest.bind(cryptoProvider.subtle);
    const EncoderClass = Encoder;

    async function lockName(resource) {
      if (typeof resource !== 'string' || resource.length < 1 || resource.length > 128 ||
          !/^[A-Za-z0-9._:-]+$/.test(resource) || resource.includes('..')) {
        throw new TypeError('Invalid resource identifier for Agent vault locking.');
      }
      const bytes = new EncoderClass().encode(resource);
      const hash = await digest('SHA-256', bytes);
      return PREFIX + Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
    }

    async function withLock(resource, operation) {
      if (typeof operation !== 'function') throw new TypeError('An Agent vault lock callback is required.');
      const name = await lockName(resource);
      let invoked = false;
      return request(name, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('The Agent vault resource is busy in another tab; retry the operation.');
        if (invoked) throw new Error('The Web Locks provider invoked a lock callback more than once.');
        invoked = true;
        return operation();
      }).then((result) => {
        if (!invoked) throw new Error('Unable to acquire the Agent vault lock.');
        return result;
      });
    }

    return Object.freeze({ withLock, lockName });
  }

  return Object.freeze({ create, prefix: PREFIX });
});
