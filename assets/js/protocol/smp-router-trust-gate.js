(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpRouterTrustGate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizeFingerprint(value) {
    if (typeof value !== 'string') throw new TypeError('An expected SHA-256 router fingerprint is required.');
    const normalized = value.replace(/:/g, '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) {
      throw new TypeError('Router fingerprint must be 32 bytes encoded as 64 hexadecimal characters.');
    }
    return normalized;
  }

  function create(options) {
    const settings = options || {};
    const expectedFingerprint = normalizeFingerprint(settings.expectedFingerprint);
    const verifyRouterIdentity = settings.verifyRouterIdentity;
    const verifyServiceSignature = settings.verifyServiceSignature;
    if (typeof verifyRouterIdentity !== 'function' || typeof verifyServiceSignature !== 'function') {
      throw new TypeError('Cryptographic router-identity and service-signature verifiers are required.');
    }

    const evidenceSet = new WeakSet();
    let generation = 0;

    async function verify(input) {
      if (!input || typeof input !== 'object' || !input.routerHello || !input.handshakeResponse ||
          !input.transcript || !input.serviceSignature) {
        throw new TypeError('Complete router handshake evidence is required.');
      }
      const identity = await verifyRouterIdentity({
        routerHello: input.routerHello,
        expectedFingerprint
      });
      if (!identity || identity.valid !== true ||
          normalizeFingerprint(identity.fingerprint) !== expectedFingerprint) {
        throw new Error('SMP router identity verification failed or fingerprint did not match.');
      }

      const signatureValid = await verifyServiceSignature({
        routerHello: input.routerHello,
        handshakeResponse: input.handshakeResponse,
        transcript: input.transcript,
        serviceSignature: input.serviceSignature
      });
      if (signatureValid !== true) {
        throw new Error('SMP service signature verification failed.');
      }

      const evidence = Object.freeze({
        fingerprint: expectedFingerprint,
        generation: ++generation,
        verified: true
      });
      evidenceSet.add(evidence);
      return evidence;
    }

    return Object.freeze({
      verify,
      isEvidence(value) { return !!value && typeof value === 'object' && evidenceSet.has(value); },
      expectedFingerprint
    });
  }

  return Object.freeze({ create, normalizeFingerprint });
});
