(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpHandshakeCoordinator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function create(options) {
    const settings = options || {};
    const session = settings.session;
    const trustGate = settings.trustGate;
    const openTransport = settings.openTransport;
    const exchangeHandshake = settings.exchangeHandshake;
    const closeTransport = typeof settings.closeTransport === 'function' ? settings.closeTransport : async function () {};
    if (!session || typeof session.beginConnect !== 'function' || typeof session.authenticate !== 'function' || typeof session.fail !== 'function') {
      throw new TypeError('A compatible SMP session supervisor is required.');
    }
    if (!trustGate || typeof trustGate.verify !== 'function' || typeof trustGate.isEvidence !== 'function') {
      throw new TypeError('A compatible SMP router trust gate is required.');
    }
    if (typeof openTransport !== 'function' || typeof exchangeHandshake !== 'function') {
      throw new TypeError('Transport opener and SMP handshake exchange functions are required.');
    }

    let running = false;

    async function connect(context) {
      if (running) throw new Error('An SMP handshake is already in progress.');
      running = true;
      try {
        session.beginConnect();
        await openTransport(context);
        session.transportOpened();
        session.beginHandshake();
        const handshake = await exchangeHandshake(context);
        const evidence = await trustGate.verify(handshake);
        if (!trustGate.isEvidence(evidence)) throw new Error('Router trust gate returned invalid authentication evidence.');
        session.authenticate(evidence);
        return Object.freeze({ authenticated: true, evidence });
      } catch (error) {
        try { session.fail(error); } catch (ignored) { /* preserve the original handshake error */ }
        try { await closeTransport(error); } catch (ignored) { /* cleanup failure must not hide auth failure */ }
        throw error;
      } finally {
        running = false;
      }
    }

    async function close(reason) {
      if (typeof session.beginClose === 'function') session.beginClose();
      try { await closeTransport(reason); }
      finally {
        if (typeof session.finishClose === 'function') session.finishClose();
      }
    }

    return Object.freeze({
      connect,
      close,
      get isConnecting() { return running; }
    });
  }

  return Object.freeze({ create });
});
