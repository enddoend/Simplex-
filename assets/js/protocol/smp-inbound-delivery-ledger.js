(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpInboundDeliveryLedger = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function messageKey(messageId) {
    if (!(messageId instanceof Uint8Array) || messageId.byteLength !== 24) {
      throw new TypeError('SMP message ID must be exactly 24 bytes.');
    }
    return Array.from(messageId, (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    const lockManager = settings.lockManager;
    const sendAck = settings.sendAck;
    if (!repository || typeof repository.get !== 'function' ||
        typeof repository.putMany !== 'function') {
      throw new TypeError('An encrypted protocol repository with atomic batch writes is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab message lock manager is required.');
    }
    if (typeof sendAck !== 'function') throw new TypeError('An SMP ACK sender is required.');

    async function process(message) {
      if (!message || typeof message !== 'object') throw new TypeError('An inbound SMP message is required.');
      const key = messageKey(message.messageId);
      if (!(message.queueId instanceof Uint8Array) || message.queueId.byteLength < 16 || message.queueId.byteLength > 24) {
        throw new TypeError('SMP recipient queue ID must contain 16 to 24 bytes.');
      }
      const queueId = new Uint8Array(message.queueId);
      const queueKey = Array.from(queueId, (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (!(message.ciphertext instanceof Uint8Array) || message.ciphertext.byteLength < 1) {
        throw new TypeError('Only a non-empty encrypted SMP message body can be persisted.');
      }

      return lockManager.run('inbound-' + key, async () => {
        const messageRecordId = 'msg-' + key;
        const ledgerRecordId = 'ack-' + key;
        let ledger = await repository.get('session', ledgerRecordId);
        let storedMessage = await repository.get('received', messageRecordId);

        if (!ledger) {
          if (storedMessage) throw new Error('Inbound message exists without its ACK ledger; refusing unsafe overwrite.');
          const timestamp = new Date().toISOString();
          ledger = { version: 1, status: 'ack_pending', messageId: key, queueId: queueKey, receivedAt: timestamp };
          storedMessage = {
            version: 1,
            messageId: key,
            queueId: queueKey,
            ciphertext: new Uint8Array(message.ciphertext),
            receivedAt: timestamp
          };
          // The encrypted message and ACK intent must commit atomically before network ACK.
          await repository.putMany([
            { type: 'received', id: messageRecordId, value: storedMessage },
            { type: 'session', id: ledgerRecordId, value: ledger }
          ]);
        } else {
          if (ledger.messageId === key && ledger.queueId !== queueKey) {
            throw new Error('Duplicate SMP message ID belongs to a different queue; refusing to acknowledge.');
          }
          if (ledger.version !== 1 || !['ack_pending', 'acknowledged'].includes(ledger.status) || !storedMessage ||
              ledger.messageId !== key || ledger.queueId !== queueKey) {
            throw new Error('Inbound ACK ledger is inconsistent; refusing to acknowledge.');
          }
          if (!(storedMessage.ciphertext instanceof Uint8Array)) {
            throw new Error('Stored inbound ciphertext is invalid; refusing to acknowledge.');
          }
          if (storedMessage.queueId !== queueKey) {
            throw new Error('Duplicate SMP message ID belongs to a different queue; refusing to acknowledge.');
          }
          if (storedMessage.ciphertext.byteLength !== message.ciphertext.byteLength ||
              storedMessage.ciphertext.some((byte, index) => byte !== message.ciphertext[index])) {
            throw new Error('Duplicate SMP message ID has different ciphertext; refusing to acknowledge.');
          }
        }

        if (ledger.status === 'acknowledged') {
          return Object.freeze({ status: 'duplicate', ackSent: true, messageId: key });
        }

        // ACK is idempotent. If the network result is ambiguous or the following
        // local write fails, the durable ack_pending state permits safe ACK retry.
        await sendAck(queueId, new Uint8Array(message.messageId));
        await repository.put('session', ledgerRecordId, {
          version: 1,
          status: 'acknowledged',
          messageId: key,
          queueId: queueKey,
          receivedAt: ledger.receivedAt,
          acknowledgedAt: new Date().toISOString()
        });
        return Object.freeze({ status: 'acknowledged', ackSent: true, messageId: key });
      });
    }

    return Object.freeze({ process, messageKey });
  }

  return Object.freeze({ create, messageKey });
});
