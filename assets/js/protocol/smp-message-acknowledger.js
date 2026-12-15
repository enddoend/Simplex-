(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpMessageAcknowledger = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    if (typeof settings.persistMessage !== 'function') throw new TypeError('persistMessage callback is required.');
    if (typeof settings.sendCommand !== 'function') throw new TypeError('sendCommand callback is required.');
    if (!settings.commandBuilder || typeof settings.commandBuilder.acknowledge !== 'function') {
      throw new TypeError('A compatible SMP command builder is required.');
    }
    const completed = new Set();
    const inFlight = new Map();

    function acknowledge(message) {
      if (!message || typeof message !== 'object') return Promise.reject(new TypeError('A message record is required.'));
      const id = message.messageId;
      if (!(id instanceof Uint8Array) || id.byteLength !== 24) {
        return Promise.reject(new TypeError('Message record must contain a 24-byte messageId.'));
      }
      const key = Array.from(id).map((v) => v.toString(16).padStart(2, '0')).join('');
      if (completed.has(key)) return Promise.resolve(Object.freeze({ status: 'already-acknowledged' }));
      if (inFlight.has(key)) return inFlight.get(key);

      const operation = (async function () {
        // ACK only after durable local persistence succeeds.
        await settings.persistMessage(message);
        const command = settings.commandBuilder.acknowledge(id);
        await settings.sendCommand(command);
        completed.add(key);
        return Object.freeze({ status: 'acknowledged' });
      })();
      inFlight.set(key, operation);
      operation.finally(() => {
        if (inFlight.get(key) === operation) inFlight.delete(key);
      }).catch(() => {});
      return operation;
    }

    return Object.freeze({
      acknowledge,
      get pendingCount() { return inFlight.size; },
      get acknowledgedCount() { return completed.size; }
    });
  }

  return Object.freeze({ create });
});
