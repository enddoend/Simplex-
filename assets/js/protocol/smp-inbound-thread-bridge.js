(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpInboundThreadBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_BATCH = 100;
  const MAX_CIPHERTEXT_BYTES = 256 * 1024;
  const ID_RE = /^[A-Za-z0-9_-]{16,96}$/;

  function validContactId(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('A valid local contact ID is required.');
  }

  function copyCiphertext(value) {
    if (!(value instanceof Uint8Array) || value.byteLength < 1 || value.byteLength > MAX_CIPHERTEXT_BYTES) {
      throw new TypeError('Inbound ciphertext must be a bounded, non-empty Uint8Array.');
    }
    return new Uint8Array(value);
  }

  function create(options) {
    const settings = options || {};
    const threadStore = settings.threadStore;
    const verifyInbound = settings.verifyInbound;
    if (!threadStore || typeof threadStore.appendMany !== 'function') {
      throw new TypeError('An atomic encrypted thread store is required.');
    }
    if (typeof verifyInbound !== 'function') {
      throw new TypeError('A SimpleX agent authentication and ratchet verifier is required.');
    }

    // This bridge does not implement cryptography or trust a boolean supplied by
    // the network. verifyInbound must be backed by the official-compatible agent
    // and resolve only after framing, authentication and ratchet checks succeed.
    async function process(contactId, envelopes) {
      validContactId(contactId);
      if (!Array.isArray(envelopes) || envelopes.length < 1 || envelopes.length > MAX_BATCH) {
        throw new TypeError('Inbound batch must contain between 1 and 100 envelopes.');
      }

      const seen = new Set();
      const staged = [];
      for (const envelope of envelopes) {
        if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
          throw new TypeError('Inbound envelope must be an object.');
        }
        if (typeof envelope.messageId !== 'string' || !ID_RE.test(envelope.messageId)) {
          throw new TypeError('Inbound message ID is invalid.');
        }
        if (seen.has(envelope.messageId)) throw new TypeError('Inbound batch contains duplicate message IDs.');
        seen.add(envelope.messageId);
        const messageId = envelope.messageId;
        const ciphertext = copyCiphertext(envelope.ciphertext);
        // Pass a detached snapshot to the verifier. Never expose the caller's
        // mutable envelope object to protocol code: mutation must not change the
        // identifier or bytes against which the verifier result is checked.
        const verifierEnvelope = Object.freeze({
          messageId,
          ciphertext: ciphertext.slice(),
          transport: typeof envelope.transport === 'string' ? envelope.transport : undefined
        });

        const verified = await verifyInbound(Object.freeze({
          contactId,
          messageId,
          ciphertext: ciphertext.slice(),
          envelope: verifierEnvelope
        }));
        if (!verified || verified.authenticated !== true ||
            verified.contactId !== contactId ||
            verified.messageId !== messageId) {
          throw new Error('SimpleX inbound authentication or contact/message binding failed; batch was not stored.');
        }
        const verifiedCiphertext = copyCiphertext(verified.ciphertext);
        if (verifiedCiphertext.length !== ciphertext.length ||
            verifiedCiphertext.some((byte, index) => byte !== ciphertext[index])) {
          throw new Error('Verified ciphertext does not match the received envelope; batch was not stored.');
        }
        if (!Number.isSafeInteger(verified.createdAt) || verified.createdAt < 0) {
          throw new TypeError('Verified inbound timestamp is invalid.');
        }
        staged.push(Object.freeze({
          messageId: envelope.messageId,
          direction: 'inbound',
          ciphertext: verifiedCiphertext,
          createdAt: verified.createdAt,
          deliveryState: 'received'
        }));
      }

      // Do not persist any part of a batch until every envelope has passed the
      // injected authenticated agent/ratchet verifier.
      return threadStore.appendMany(contactId, staged);
    }

    return Object.freeze({ process });
  }

  return Object.freeze({ create, maxBatch: MAX_BATCH, maxCiphertextBytes: MAX_CIPHERTEXT_BYTES });
});
