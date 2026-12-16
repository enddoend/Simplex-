(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCChatAccessGuard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function validContactId(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new TypeError('A positive contact relationship ID is required.');
    }
    return id;
  }

  function create(options) {
    if (!options || typeof options.authorize !== 'function') {
      throw new TypeError('A server-authoritative contact authorization callback is required.');
    }
    const authorize = options.authorize;
    const active = new Map();
    const generations = new Map();
    let closed = false;

    async function run(contactIdValue, operation) {
      if (closed) throw new Error('Chat access guard is closed.');
      const contactId = validContactId(contactIdValue);
      if (typeof operation !== 'function') throw new TypeError('A guarded chat operation callback is required.');
      const generation = generations.get(contactId) || 0;

      // No cached membership grant: every guarded operation asks WordPress again.
      const decision = await authorize(contactId);
      if (closed) throw new Error('Chat access guard is closed.');
      if ((generations.get(contactId) || 0) !== generation) {
        throw new Error('Chat access changed while authorization was in progress.');
      }
      if (!decision || decision.allowed !== true || Number(decision.contact_id) !== contactId) {
        throw new Error('Chat operation denied: the server did not authorize this contact.');
      }

      const controller = new AbortController();
      let controllers = active.get(contactId);
      if (!controllers) {
        controllers = new Set();
        active.set(contactId, controllers);
      }
      controllers.add(controller);
      try {
        if (closed || (generations.get(contactId) || 0) !== generation) {
          throw new Error('Chat access was invalidated before the operation began.');
        }
        return await operation(Object.freeze({ contactId, signal: controller.signal }));
      } finally {
        controllers.delete(controller);
        if (!controllers.size) active.delete(contactId);
      }
    }

    function invalidate(contactIdValue, reason) {
      const contactId = validContactId(contactIdValue);
      generations.set(contactId, (generations.get(contactId) || 0) + 1);
      const controllers = active.get(contactId);
      if (controllers) {
        for (const controller of controllers) {
          try { controller.abort(reason || 'contact-access-revoked'); } catch (_) { controller.abort(); }
        }
        active.delete(contactId);
      }
      return true;
    }

    function close() {
      if (closed) return;
      closed = true;
      for (const [contactId, controllers] of active) {
        generations.set(contactId, (generations.get(contactId) || 0) + 1);
        for (const controller of controllers) controller.abort('guard-closed');
      }
      active.clear();
    }

    return Object.freeze({ run, invalidate, close, get isClosed() { return closed; } });
  }

  return Object.freeze({ create });
});
