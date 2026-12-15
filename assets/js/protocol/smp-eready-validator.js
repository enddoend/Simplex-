(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpEreadyValidator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ID = 0xffffffffffffffffn;

  function validate(parsedMessage, expected) {
    if (!parsedMessage || parsedMessage.type !== 'ratchet_ready' ||
        typeof parsedMessage.readyMessageId !== 'bigint' ||
        parsedMessage.readyMessageId < 0n || parsedMessage.readyMessageId > MAX_ID) {
      throw new TypeError('A parsed SimpleX EREADY message with an unsigned 64-bit ID is required.');
    }
    if (!expected || expected.ratchetSyncPending !== true) {
      throw new Error('EREADY is only valid while an authenticated ratchet re-synchronization is pending.');
    }
    if (typeof expected.lastDecryptedExternalMessageId !== 'bigint' ||
        expected.lastDecryptedExternalMessageId < 0n ||
        expected.lastDecryptedExternalMessageId > MAX_ID) {
      throw new TypeError('The authenticated expected last-decrypted external message ID is required.');
    }
    if (parsedMessage.readyMessageId !== expected.lastDecryptedExternalMessageId) {
      throw new Error('EREADY last-decrypted message ID does not match the pending ratchet synchronization state.');
    }
    return Object.freeze({
      accepted: true,
      lastDecryptedExternalMessageId: parsedMessage.readyMessageId,
      ratchetSyncPending: false
    });
  }

  return Object.freeze({ validate });
});
