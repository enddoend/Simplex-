(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpEreadySyncCoordinator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    const lockManager = settings.lockManager;
    const validator = settings.validator;
    if (!repository || typeof repository.completeAgentRatchetResync !== 'function') {
      throw new TypeError('A protocol repository with atomic EREADY completion support is required.');
    }
    if (!lockManager || typeof lockManager.run !== 'function') {
      throw new TypeError('A cross-tab ratchet lock manager is required.');
    }
    if (!validator || typeof validator.validate !== 'function') {
      throw new TypeError('The SimpleX EREADY validator is required.');
    }

    async function begin(contactId, createSyncState) {
      if (typeof contactId !== 'string' || !contactId.length || contactId.length > 128) {
        throw new TypeError('A valid local contact ID is required.');
      }
      return repository.beginAgentRatchetResync(contactId, lockManager, createSyncState);
    }

    async function process(contactId, parsedMessage) {
      if (typeof contactId !== 'string' || !contactId.length || contactId.length > 128) {
        throw new TypeError('A valid local contact ID is required.');
      }
      return repository.completeAgentRatchetResync(contactId, lockManager, parsedMessage, validator);
    }

    return Object.freeze({ begin, process });
  }

  return Object.freeze({ create });
});
