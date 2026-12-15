(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpInboundMessageProcessor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    const lockManager = settings.lockManager;
    const decryptAndValidate = settings.decryptAndValidate;
    if (!repository || typeof repository.commitInboundRatchetStep !== 'function') {
      throw new TypeError('An encrypted protocol repository with inbound ratchet commit support is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab ratchet lock manager is required.');
    }
    if (typeof decryptAndValidate !== 'function') {
      throw new TypeError('A reviewed router decryptor, agent validator and E2EE ratchet processor are required.');
    }

    async function process(input) {
      if (!input || typeof input !== 'object' ||
          !(input.messageId instanceof Uint8Array) || input.messageId.byteLength !== 24) {
        throw new TypeError('A valid 24-byte SMP router message ID is required.');
      }
      const id = Array.from(input.messageId, (byte) => byte.toString(16).padStart(2, '0')).join('');
      const contactId = input.contactId;
      if (typeof contactId !== 'string' || !contactId.length || contactId.length > 96) {
        throw new TypeError('A known local contact ID is required to process inbound ciphertext.');
      }
      return repository.commitInboundRatchetStep(
        contactId,
        lockManager,
        { messageRecordId: 'msg-' + id, ledgerRecordId: 'ack-' + id },
        async (ratchetState, storedDelivery) => {
          if (storedDelivery.messageId !== id) {
            throw new Error('Inbound delivery ID does not match its persisted router message ID.');
          }
          const result = await decryptAndValidate({
            contactId,
            ratchetState,
            queueId: storedDelivery.queueId,
            routerMessageId: new Uint8Array(input.messageId),
            encryptedRouterBody: new Uint8Array(storedDelivery.ciphertext)
          });
          if (!result || !Object.prototype.hasOwnProperty.call(result, 'nextState') ||
              !result.message || typeof result.message !== 'object' || Array.isArray(result.message)) {
            throw new TypeError('Authenticated decryptor must return nextState and a decoded message object.');
          }
          return { nextState: result.nextState, message: result.message };
        }
      );
    }

    return Object.freeze({ process });
  }

  return Object.freeze({ create });
});
