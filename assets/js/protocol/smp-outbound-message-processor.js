(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpOutboundMessageProcessor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    const lockManager = settings.lockManager;
    const runtime = settings.runtime;
    const outboxState = settings.outboxState;
    const commandBuilder = settings.commandBuilder;
    const responseParser = settings.responseParser;
    const encodeAndEncrypt = settings.encodeAndEncrypt;
    const ratchetSyncState = settings.ratchetSyncState;
    const authorizeContact = settings.authorizeContact;

    if (!repository || typeof repository.commitRatchetStep !== 'function' ||
        typeof repository.get !== 'function' || typeof repository.put !== 'function') {
      throw new TypeError('An encrypted protocol repository with atomic ratchet/outbox support is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') throw new TypeError('A cross-tab ratchet lock manager is required.');
    if (!runtime || typeof runtime.sendRequest !== 'function' || typeof runtime.state !== 'string') {
      throw new TypeError('An authenticated SMP connection runtime is required.');
    }
    if (!outboxState || typeof outboxState.transition !== 'function' ||
        typeof outboxState.deliveryOutcome !== 'function' || typeof outboxState.mayTransmit !== 'function') {
      throw new TypeError('The SMP outbox state machine is required.');
    }
    if (!commandBuilder || typeof commandBuilder.send !== 'function') throw new TypeError('The SMP SEND command builder is required.');
    if (!responseParser || typeof responseParser.parse !== 'function') throw new TypeError('The SMP router response parser is required.');
    if (typeof encodeAndEncrypt !== 'function') {
      throw new TypeError('A reviewed SimpleX agent encoder and E2EE ratchet encryptor is required.');
    }
    if (!ratchetSyncState || typeof ratchetSyncState.canSendApplicationMessage !== 'function' ||
        !ratchetSyncState.STATES) {
      throw new TypeError('The SimpleX ratchet synchronization state model is required.');
    }
    if (typeof authorizeContact !== 'function') {
      throw new TypeError('A server-authoritative contact membership authorization callback is required.');
    }

    async function assertContactAccess(contactId) {
      const decision = await authorizeContact(contactId);
      if (decision !== true && !(decision && decision.allowed === true)) {
        throw new Error('SMP message transmission is blocked: contact membership is not authorized.');
      }
    }

    function readRatchetSyncRecord(record) {
      if (record === null || record === undefined) {
        return { state: ratchetSyncState.STATES.OK, pending: false };
      }
      if (typeof record !== 'object' || Array.isArray(record)) {
        throw new TypeError('Persisted ratchet synchronization record is invalid.');
      }
      const prototype = Object.getPrototypeOf(record);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError('Persisted ratchet synchronization record must be a plain object.');
      }
      const stateDescriptor = Object.getOwnPropertyDescriptor(record, 'state');
      const pendingDescriptor = Object.getOwnPropertyDescriptor(record, 'ratchetSyncPending');
      if (stateDescriptor && !Object.prototype.hasOwnProperty.call(stateDescriptor, 'value')) {
        throw new TypeError('Persisted ratchet synchronization state must be a data property.');
      }
      if (pendingDescriptor && !Object.prototype.hasOwnProperty.call(pendingDescriptor, 'value')) {
        throw new TypeError('Persisted ratchet synchronization pending flag must be a data property.');
      }
      if (pendingDescriptor && typeof pendingDescriptor.value !== 'boolean') {
        throw new TypeError('Persisted ratchet synchronization pending flag is invalid.');
      }
      if (stateDescriptor && typeof stateDescriptor.value !== 'string') {
        throw new TypeError('Persisted ratchet synchronization state is invalid.');
      }
      return {
        state: stateDescriptor ? stateDescriptor.value :
          (pendingDescriptor && pendingDescriptor.value ? ratchetSyncState.STATES.STARTED : ratchetSyncState.STATES.OK),
        pending: !!(pendingDescriptor && pendingDescriptor.value)
      };
    }

    async function sendText(contactId, text, context) {
      if (typeof contactId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(contactId)) {
        throw new TypeError('A valid local contact ID is required.');
      }
      if (typeof text !== 'string' || text.length < 1 || text.length > 10000) {
        throw new TypeError('Message text must contain 1 to 10000 characters.');
      }
      if (runtime.state !== 'authenticated') throw new Error('SMP session is not authenticated.');
      // Gate before touching the ratchet, then repeat immediately before wire transmission.
      await assertContactAccess(contactId);

      const packetId = 'out-' + createId();
      const committed = await repository.commitRatchetStep(contactId, lockManager, async (ratchetState) => {
        // This check runs inside the same per-contact Web Lock as the ratchet
        // transaction. A concurrent resynchronization cannot race past it.
        const syncRecord = await repository.get('session', 'ratchet-sync-' + contactId);
        const syncSnapshot = readRatchetSyncRecord(syncRecord);
        if (syncSnapshot.pending || !ratchetSyncState.canSendApplicationMessage(syncSnapshot.state)) {
          throw new Error('Application messages are blocked until SimpleX ratchet resynchronization completes.');
        }

        const encrypted = await encodeAndEncrypt({ contactId, ratchetState, text, context: context || {} });
        if (!encrypted || !Object.prototype.hasOwnProperty.call(encrypted, 'nextState') ||
            !(encrypted.packet instanceof Uint8Array) ||
            encrypted.packet.byteLength < 1 || encrypted.packet.byteLength > commandBuilder.maxEncryptedMessageBytes) {
          throw new TypeError('Encryptor must return nextState and a bounded encrypted Uint8Array packet.');
        }
        const hasReceiptIdentity = encrypted.agentMessageId !== undefined || encrypted.agentMessageHash !== undefined;
        if (hasReceiptIdentity && (typeof encrypted.agentMessageId !== 'bigint' ||
            encrypted.agentMessageId < 0n || encrypted.agentMessageId > 0xffffffffffffffffn ||
            !(encrypted.agentMessageHash instanceof Uint8Array) || encrypted.agentMessageHash.length !== 32)) {
          throw new TypeError('Receipt correlation requires an unsigned 64-bit agent message ID and its 32-byte SHA-256 hash.');
        }
        return {
          nextState: encrypted.nextState,
          pending: {
            id: packetId,
            packet: encrypted.packet.slice(),
            ...(hasReceiptIdentity ? {
              agentMessageId: encrypted.agentMessageId,
              agentMessageHash: encrypted.agentMessageHash.slice()
            } : {})
          }
        };
      });

      let record = { id: committed.pendingId, status: 'pending', attempts: 0, contactId, createdAt: new Date().toISOString() };
      let transmitted = false;
      try {
        record = outboxState.transition(record, 'sending');
        const pending = await repository.get('pending', record.id);
        if (!pending || pending.status !== 'pending' || !(pending.packet instanceof Uint8Array)) {
          throw new Error('Durable encrypted outbox packet is missing or invalid.');
        }
        await repository.put('pending', record.id, { ...pending, status: 'sending', attempts: record.attempts, sendingAt: record.updatedAt });
        const command = commandBuilder.send(pending.packet);
        await assertContactAccess(contactId);
        transmitted = true;
        const request = runtime.sendRequest(command, context && context.requestFields ? context.requestFields : {});
        const envelope = await request.promise;
        if (!envelope || !(envelope.command instanceof Uint8Array)) {
          throw new Error('SMP response envelope did not contain a binary command.');
        }
        const response = responseParser.parse(envelope.command);
        if (!response || response.category !== 'response' || response.type !== 'OK') {
          throw new Error('SMP SEND did not receive the protocol OK response.');
        }
        // SMP OK confirms router acceptance of SEND, not recipient delivery.
        // Keep the packet in awaiting_ack until an authenticated Agent Protocol
        // delivery acknowledgement is processed separately.
        const deliveryStatus = await lockManager.run(contactId, async () => {
          const latest = await repository.get('pending', record.id);
          if (!latest) throw new Error('Durable outbox packet disappeared before delivery status reconciliation.');
          // A fast authenticated A_RCVD may arrive before the SMP SEND response.
          // Never overwrite that stronger acknowledgement with stale awaiting_ack.
          if (latest.status === 'acknowledged') return 'acknowledged';
          if (latest.status !== 'sending') {
            throw new Error('Outbox state changed unexpectedly before SMP acceptance could be recorded.');
          }
          record = outboxState.deliveryOutcome(record, 'accepted', 'SMP router accepted SEND; recipient delivery is not yet confirmed');
          await repository.put('pending', record.id, { ...latest, status: 'awaiting_ack', acceptedAt: record.updatedAt });
          return 'accepted_by_smp';
        });
        return Object.freeze({ status: deliveryStatus, pendingId: record.id });
      } catch (error) {
        const current = await repository.get('pending', record.id).catch(() => null);
        if (current && current.status !== 'acknowledged' && current.status !== 'failed') {
          try {
            record = outboxState.deliveryOutcome(record, transmitted ? 'ambiguous' : 'definitely_not_sent',
              error && error.message ? error.message : 'Send failed');
            await repository.put('pending', record.id, { ...current, status: record.status, detail: record.detail || '' });
          } catch (persistError) {
            // Leave the durable packet for explicit reconciliation; never auto-resend.
          }
        }
        throw error;
      }
    }

    return Object.freeze({ sendText });
  }

  function createId() {
    const provider = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!provider || typeof provider.getRandomValues !== 'function') throw new Error('Web Crypto is required for outbox packet identifiers.');
    return Array.from(provider.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  return Object.freeze({ create });
});
