(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpSessionAccessComposition = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('Session access composition options are required.');
    }
    const contactAccess = options.contactAccess;
    const queueBindings = options.queueBindings;
    if (!contactAccess || typeof contactAccess.authorize !== 'function' ||
        typeof contactAccess.bind !== 'function' || typeof contactAccess.revoke !== 'function') {
      throw new TypeError('Encrypted local-to-WordPress contact access is required.');
    }
    if (!queueBindings || typeof queueBindings.bind !== 'function' ||
        typeof queueBindings.resolve !== 'function' || typeof queueBindings.revoke !== 'function') {
      throw new TypeError('Encrypted SMP queue-to-contact bindings are required.');
    }

    async function authorizeContact(localContactId) {
      return contactAccess.authorize(localContactId);
    }
    async function bindQueueToContact(queueId, localContactId) {
      return queueBindings.bind(queueId, localContactId);
    }
    async function resolveContactForQueue(queueId) {
      return queueBindings.resolve(queueId);
    }

    function queueControllerOptions(base) {
      return Object.freeze({ ...(base || {}), authorizeContact, bindQueueToContact });
    }
    function inboundNotificationOptions(base) {
      return Object.freeze({ ...(base || {}), authorizeContact, resolveContactForQueue });
    }
    function inboundProcessorOptions(base) {
      return Object.freeze({ ...(base || {}), authorizeContact });
    }
    function outboundProcessorOptions(base) {
      return Object.freeze({ ...(base || {}), authorizeContact });
    }

    async function revokeContact(localContactId, wordpressContactId) {
      return contactAccess.revoke(localContactId, wordpressContactId);
    }
    async function revokeQueue(queueId, localContactId) {
      return queueBindings.revoke(queueId, localContactId);
    }

    return Object.freeze({
      authorizeContact,
      bindQueueToContact,
      resolveContactForQueue,
      queueControllerOptions,
      inboundNotificationOptions,
      inboundProcessorOptions,
      outboundProcessorOptions,
      revokeContact,
      revokeQueue
    });
  }

  return Object.freeze({ create });
});
