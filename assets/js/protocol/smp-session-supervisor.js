(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpSessionSupervisor = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRANSITIONS = Object.freeze({
    idle: new Set(['connecting', 'closed']),
    connecting: new Set(['transport_open', 'failed', 'closing']),
    transport_open: new Set(['handshaking', 'failed', 'closing']),
    handshaking: new Set(['authenticated', 'failed', 'closing']),
    authenticated: new Set(['degraded', 'closing', 'failed']),
    degraded: new Set(['connecting', 'closing', 'failed']),
    closing: new Set(['closed', 'failed']),
    closed: new Set(),
    failed: new Set(['connecting', 'closing', 'closed'])
  });

  function create(options) {
    const settings = options || {};
    const onState = typeof settings.onState === 'function' ? settings.onState : function () {};
    const trustGate = settings.trustGate;
    if (!trustGate || typeof trustGate.isEvidence !== 'function') {
      throw new TypeError('A router trust gate is required before an SMP session can be authenticated.');
    }
    const onError = typeof settings.onError === 'function' ? settings.onError : function () {};
    let state = 'idle';
    let generation = 0;
    let failure = null;

    function transition(next, detail) {
      if (!Object.prototype.hasOwnProperty.call(TRANSITIONS, next) || !TRANSITIONS[state].has(next)) {
        throw new Error('Invalid SMP session transition: ' + state + ' -> ' + next);
      }
      const previous = state;
      state = next;
      if (next === 'connecting') { generation += 1; failure = null; }
      if (next === 'failed') failure = detail || new Error('SMP session failed.');
      try { onState(Object.freeze({ previous, state: next, generation, detail: detail || null })); }
      catch (error) { try { onError(error); } catch (ignored) { /* isolate observer failures */ } }
      return state;
    }

    function fail(error) {
      if (state === 'closed' || state === 'closing' || state === 'failed') return false;
      transition('failed', error instanceof Error ? error : new Error(String(error || 'SMP session failed.')));
      return true;
    }

    function assertAuthenticated() {
      if (state !== 'authenticated') throw new Error('SMP commands are blocked until router authentication succeeds.');
      return true;
    }

    return Object.freeze({
      get state() { return state; },
      get generation() { return generation; },
      get failure() { return failure; },
      transition,
      fail,
      assertAuthenticated,
      beginConnect() { return transition('connecting'); },
      transportOpened() { return transition('transport_open'); },
      beginHandshake() { return transition('handshaking'); },
      authenticate(evidence) {
        if (!trustGate.isEvidence(evidence)) {
          throw new Error('SMP session authentication requires verified router identity and service-signature evidence.');
        }
        return transition('authenticated', evidence);
      },
      degrade(reason) { return transition('degraded', reason || null); },
      beginClose() {
        if (state === 'closed') return false;
        if (state !== 'closing') transition('closing');
        return true;
      },
      finishClose() {
        if (state === 'closed') return false;
        if (state !== 'closing') throw new Error('SMP session must enter closing before it can close.');
        transition('closed');
        return true;
      }
    });
  }

  return Object.freeze({ create, states: Object.freeze(Object.keys(TRANSITIONS)) });
});
