(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpInboundNotificationHandler = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const parser = settings.responseParser;
    const deliveryLedger = settings.deliveryLedger;
    const onOtherNotification = typeof settings.onOtherNotification === 'function'
      ? settings.onOtherNotification : function () {};

    if (!parser || typeof parser.parse !== 'function') throw new TypeError('An SMP router response parser is required.');
    if (!deliveryLedger || typeof deliveryLedger.process !== 'function') throw new TypeError('A durable inbound delivery ledger is required.');

    async function handle(frameBytes, errorParser) {
      const response = parser.parse(frameBytes, errorParser);
      if (response.category !== 'notification') {
        return Object.freeze({ status: 'ignored', reason: 'not-a-notification', type: response.type });
      }
      if (response.type !== 'MSG') {
        await onOtherNotification(response);
        return Object.freeze({ status: 'delegated', type: response.type });
      }

      // The response parser has already decoded the binary SMP v23 MSG
      // framing. Keep the router ID distinct from any application-level msgId.
      if (!(response.messageId instanceof Uint8Array) ||
          !(response.encryptedBody instanceof Uint8Array)) {
        throw new TypeError('SMP MSG parser did not return a binary router ID and encrypted body.');
      }
      const delivery = await deliveryLedger.process({
        messageId: response.messageId,
        ciphertext: response.encryptedBody
      });
      return Object.freeze({ status: 'message', type: response.type, delivery });
    }

    return Object.freeze({ handle });
  }

  return Object.freeze({ create });
});
