(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpRouterPinStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normalizeFingerprint(value) {
    if (typeof value !== 'string') throw new TypeError('Router fingerprint is required.');
    const normalized = value.replace(/:/g, '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalized)) throw new TypeError('Router fingerprint must be 64 hexadecimal characters.');
    return normalized;
  }

  function create(options) {
    const settings = options || {};
    const repository = settings.repository;
    if (!repository || typeof repository.get !== 'function' || typeof repository.put !== 'function') {
      throw new TypeError('An encrypted protocol repository is required for router pins.');
    }
    const namespace = typeof settings.namespace === 'string' && /^[A-Za-z0-9_-]{1,48}$/.test(settings.namespace)
      ? settings.namespace : 'default';
    const recordId = 'router-pin-' + namespace;

    async function get() {
      const pin = await repository.get('profile', recordId);
      if (pin === null || pin === undefined) return null;
      if (!pin || pin.version !== 1) throw new Error('Stored router pin has an unsupported format.');
      return Object.freeze({
        fingerprint: normalizeFingerprint(pin.fingerprint),
        pinnedAt: pin.pinnedAt
      });
    }

    async function pin(fingerprint, confirmation) {
      if (!confirmation || confirmation.outOfBandConfirmed !== true) {
        throw new Error('Router pinning requires explicit out-of-band fingerprint confirmation.');
      }
      const normalized = normalizeFingerprint(fingerprint);
      const existing = await get();
      if (existing && existing.fingerprint !== normalized) {
        throw new Error('Router fingerprint mismatch: an existing pin cannot be silently replaced.');
      }
      if (existing) return existing;
      const value = Object.freeze({
        version: 1,
        fingerprint: normalized,
        pinnedAt: new Date().toISOString()
      });
      await repository.put('profile', recordId, value);
      return Object.freeze({ fingerprint: normalized, pinnedAt: value.pinnedAt });
    }

    async function assertMatches(fingerprint) {
      const normalized = normalizeFingerprint(fingerprint);
      const existing = await get();
      if (!existing) throw new Error('No router fingerprint is pinned; out-of-band confirmation is required.');
      if (existing.fingerprint !== normalized) throw new Error('Pinned SMP router fingerprint does not match.');
      return true;
    }

    return Object.freeze({ get, pin, assertMatches });
  }

  return Object.freeze({ create, normalizeFingerprint });
});
