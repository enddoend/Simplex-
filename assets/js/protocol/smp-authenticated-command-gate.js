(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpAuthenticatedCommandGate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const session = settings.session;
    const pipeline = settings.pipeline;
    if (!session || typeof session.assertAuthenticated !== 'function') {
      throw new TypeError('An SMP session supervisor is required.');
    }
    if (!pipeline || typeof pipeline.sendRequest !== 'function') {
      throw new TypeError('An SMP wire pipeline is required.');
    }
    let closed = false;

    function sendRequest(command, fields) {
      if (closed) throw new Error('SMP authenticated command gate is closed.');
      session.assertAuthenticated();
      return pipeline.sendRequest(command, fields);
    }

    function close(reason) {
      if (closed) return false;
      closed = true;
      pipeline.close(reason || 'SMP authenticated command gate closed.');
      return true;
    }

    return Object.freeze({
      sendRequest,
      close,
      get isClosed() { return closed; }
    });
  }

  return Object.freeze({ create });
});
