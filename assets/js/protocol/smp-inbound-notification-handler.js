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
    const decodeMessagePayload = settings.decodeMessagePayload;
    const onOtherNotification = typeof settings.onOtherNotification === 'function'
      ? settings.onOtherNotification : function () {};

    if (!parser || typeof parser.parse !== 'function') throw new TypeError('An SMP router response parser is required.');
    if (!deliveryLedger || typeof deliveryLedger.process !== 'function') throw new TypeError('A durable inbound delivery ledger is required.');
    if (typeof decodeMessagePayload !== 'function') throw new TypeError('A protocol-specific SMP message payload decoder is required.');

    async function handle(frameBytes, errorParser) {
      const response = parser.parse(frameBytes, errorParser);
      if (response.category !== 'notification') {
        return Object.freeze({ status: 'ignored', reason: 'not-a-notification', type: response.type });
      }
      if (response.type !== 'MSG') {
        await onOtherNotification(response);
        return Object.freeze({ status: 'delegated', type: response.type });
      }

      // The decoder must implement the exact negotiated SMP version grammar.
      // This layer intentionally does not guess binary/string/base64 layouts.
      const message = await decodeMessagePayload(response);
      if (!message || !(message.messageId instanceof Uint8Array) ||
          !(message.ciphertext instanceof Uint8Array)) {
        throw new TypeError('SMP MSG decoder must return a binary messageId and ciphertext.');
      }
      const delivery = await deliveryLedger.process(message);
      return Object.freeze({ status: 'message', type: response.type, delivery });
    }

    return Object.freeze({ handle });
  }

  return Object.freeze({ create });
});
