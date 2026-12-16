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
    const agentMessageChain = settings.agentMessageChain;
    const eReadyValidator = settings.eReadyValidator;
    const deliveryReceiptProcessor = settings.deliveryReceiptProcessor;
    const authorizeContact = settings.authorizeContact;
    if (!repository || typeof repository.commitInboundRatchetStep !== 'function') {
      throw new TypeError('An encrypted protocol repository with inbound ratchet commit support is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab ratchet lock manager is required.');
    }
    if (typeof decryptAndValidate !== 'function') {
      throw new TypeError('A reviewed router decryptor, agent validator and E2EE ratchet processor are required.');
    }
    if (!eReadyValidator || typeof eReadyValidator.validate !== 'function') {
      throw new TypeError('The SimpleX EREADY validator is required.');
    }
    if (!agentMessageChain || typeof agentMessageChain.validateAndHash !== 'function') {
      throw new TypeError('The SimpleX agent message-chain validator is required.');
    }
    if (typeof authorizeContact !== 'function') {
      throw new TypeError('A server-authoritative contact membership authorization callback is required.');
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
      const access = await authorizeContact(contactId);
      if (access !== true && !(access && access.allowed === true)) {
        throw new Error('Inbound SMP processing is blocked: contact membership is not authorized.');
      }
      return repository.commitInboundRatchetStep(
        contactId,
        lockManager,
        { messageRecordId: 'msg-' + id, ledgerRecordId: 'ack-' + id },
        async (ratchetState, storedDelivery, chainState, ratchetSyncState) => {
          if (storedDelivery.messageId !== id) {
            throw new Error('Inbound delivery ID does not match its persisted router message ID.');
          }
          if (!chainState || typeof chainState.nextMessageId !== 'bigint' ||
              !(chainState.previousHash instanceof Uint8Array)) {
            throw new Error('Persisted SimpleX agent chain state is missing or invalid; refusing inbound processing.');
          }
          const result = await decryptAndValidate({
            contactId,
            ratchetState,
            queueId: storedDelivery.queueId,
            routerMessageId: new Uint8Array(input.messageId),
            encryptedRouterBody: new Uint8Array(storedDelivery.ciphertext)
          });
          if (!result || !Object.prototype.hasOwnProperty.call(result, 'nextState') ||
              !result.message || typeof result.message !== 'object' || Array.isArray(result.message) ||
              !result.agentMessage || typeof result.agentMessage !== 'object') {
            throw new TypeError('Authenticated decryptor must return nextState, decoded message and parsed agentMessage.');
          }
          const chain = await agentMessageChain.validateAndHash(result.agentMessage, chainState);
          let receiptUpdates = [];
          if (result.agentMessage.type === 'delivery_receipts') {
            if (!deliveryReceiptProcessor || typeof deliveryReceiptProcessor.prepare !== 'function') {
              throw new Error('Staged delivery receipt updates are required for atomic inbound processing.');
            }
            const preparedReceipts = await deliveryReceiptProcessor.prepare(contactId, result.agentMessage.receipts);
            receiptUpdates = preparedReceipts.writes;
          }
          const step = {
            nextState: result.nextState,
            message: result.message,
            agentMessage: result.agentMessage,
            chainState: { nextMessageId: chain.nextMessageId, previousHash: chain.previousHash, hashAlgorithm: chain.hashAlgorithm },
            additionalRecords: receiptUpdates
          };
          if (input.threadContactId !== undefined || result.threadCiphertext !== undefined) {
            if (!Number.isSafeInteger(input.threadContactId) || input.threadContactId < 1 ||
                !(result.threadCiphertext instanceof Uint8Array) ||
                result.threadCiphertext.byteLength < 1 || result.threadCiphertext.byteLength > 256 * 1024) {
              throw new TypeError('Thread persistence requires a valid WordPress contact ID and authenticated E2EE ciphertext.');
            }
            step.threadRecord = {
              contactId: input.threadContactId,
              ciphertext: new Uint8Array(result.threadCiphertext),
              createdAt: Number.isSafeInteger(result.createdAt) && result.createdAt >= 0
                ? result.createdAt
                : Date.now()
            };
          }
          if (result.agentMessage.type === 'ratchet_ready') {
            step.ereadyCompletion = eReadyValidator.validate(result.agentMessage, ratchetSyncState);
          }
          return step;
        }
      );
    }

    return Object.freeze({ process });
  }

  return Object.freeze({ create });
});
