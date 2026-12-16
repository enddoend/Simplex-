(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpInboundNotificationHandler = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function bytes(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError(label + ' must be binary data.');
  }

  function create(options) {
    const settings = options || {};
    const parser = settings.responseParser;
    const deliveryLedger = settings.deliveryLedger;
    const resolveContactForQueue = settings.resolveContactForQueue;
    const authorizeContact = settings.authorizeContact;
    const onOtherNotification = typeof settings.onOtherNotification === 'function'
      ? settings.onOtherNotification : function () {};

    if (!parser || typeof parser.parse !== 'function') throw new TypeError('An SMP router response parser is required.');
    if (!deliveryLedger || typeof deliveryLedger.process !== 'function') throw new TypeError('A durable inbound delivery ledger is required.');
    if (typeof resolveContactForQueue !== 'function' || typeof authorizeContact !== 'function') {
      throw new TypeError('A queue-to-contact resolver and server-authoritative membership authorization callback are required.');
    }

    async function handleEnvelope(input, errorParser) {
      if (!input || typeof input !== 'object') throw new TypeError('A decoded SMP transmission envelope is required.');
      const correlationId = bytes(input.correlationId, 'SMP correlation ID');
      if (correlationId.byteLength !== 0) {
        throw new TypeError('Only uncorrelated SMP router notifications may enter the inbound notification handler.');
      }
      const queueId = bytes(input.entityId, 'SMP recipient queue ID');
      if (queueId.byteLength < 16 || queueId.byteLength > 24) {
        throw new RangeError('SMP recipient queue ID must contain 16 to 24 bytes.');
      }
      const response = parser.parse(input.command, errorParser);
      if (response.category !== 'notification') {
        return Object.freeze({ status: 'ignored', reason: 'not-a-notification', type: response.type });
      }
      if (response.type !== 'MSG') {
        await onOtherNotification(response, new Uint8Array(queueId));
        return Object.freeze({ status: 'delegated', type: response.type });
      }
      if (!(response.messageId instanceof Uint8Array) ||
          !(response.encryptedBody instanceof Uint8Array)) {
        throw new TypeError('SMP MSG parser did not return a binary router ID and encrypted body.');
      }
      const contactId = await resolveContactForQueue(new Uint8Array(queueId));
      if (typeof contactId !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(contactId)) {
        throw new Error('Inbound SMP notification is blocked: queue is not bound to a known contact.');
      }
      const access = await authorizeContact(contactId);
      if (access !== true && !(access && access.allowed === true)) {
        throw new Error('Inbound SMP notification is blocked: contact membership is not authorized.');
      }
      const delivery = await deliveryLedger.process({
        queueId: new Uint8Array(queueId),
        messageId: response.messageId,
        ciphertext: response.encryptedBody
      });
      return Object.freeze({ status: 'message', type: response.type, delivery });
    }

    return Object.freeze({ handleEnvelope });
  }

  return Object.freeze({ create });
});
