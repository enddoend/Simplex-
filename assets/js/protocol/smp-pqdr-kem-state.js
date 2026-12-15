(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimpleXPQDRKEMState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const X448_SPKI_PREFIX = Object.freeze([0x30, 0x42, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6f, 0x03, 0x39, 0x00]);
  const X448_SPKI_BYTES = 68;
  const MODE = Object.freeze({ DISABLED: 'disabled', AWAITING_PEER: 'awaiting_peer', ACTIVE: 'active' });
  const HEADER_KEM = Object.freeze({ NONE: 'none', PROPOSED: 'proposed', ACCEPTED: 'accepted' });

  function fail(message) { throw new Error('SimpleX PQDR KEM state: ' + message); }

  function ownOption(input, name, fallback) {
    if (!Object.prototype.hasOwnProperty.call(input, name)) return fallback;
    const descriptor = Object.getOwnPropertyDescriptor(input, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('PQDR state option "' + name + '" must be an own data property.');
    }
    return descriptor.value;
  }

  function createState(options) {
    const input = options == null ? Object.create(null) : options;
    if (typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('PQDR state options must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('PQDR state options must be a plain object.');
    }
    const mode = ownOption(input, 'mode', MODE.DISABLED) || MODE.DISABLED;
    if (!Object.values(MODE).includes(mode)) throw new TypeError('Unsupported local PQDR KEM mode.');
    const pqEnabled = ownOption(input, 'pqEnabled', true) !== false;
    const allowDowngrade = ownOption(input, 'allowDowngrade', false) === true;
    const hasPendingKemPrivateKey = ownOption(input, 'hasPendingKemPrivateKey', false) === true;
    if (mode !== MODE.DISABLED && !pqEnabled) {
      throw new TypeError('Negotiating or active PQDR state requires PQ to be enabled by local policy.');
    }
    if (mode === MODE.ACTIVE && !hasPendingKemPrivateKey) {
      throw new TypeError('Active PQDR state requires a pending local KEM private key for the next peer ciphertext.');
    }
    if (mode === MODE.AWAITING_PEER && !hasPendingKemPrivateKey) {
      throw new TypeError('Awaiting-peer PQDR state requires a pending local KEM private key.');
    }
    if (mode === MODE.DISABLED && hasPendingKemPrivateKey) {
      throw new TypeError('Disabled PQDR state cannot retain a pending KEM private key.');
    }
    return Object.freeze({ mode, pqEnabled, allowDowngrade, hasPendingKemPrivateKey });
  }

  function ownDataField(input, name, required) {
    if (!Object.prototype.hasOwnProperty.call(input, name)) {
      if (required) throw new TypeError('Authenticated PQDR header is missing "' + name + '".');
      return undefined;
    }
    const descriptor = Object.getOwnPropertyDescriptor(input, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('PQDR header field "' + name + '" must be an own data property.');
    }
    return descriptor.value;
  }

  function snapshotHeader(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new TypeError('An authenticated decoded PQDR header is required.');
    }
    const snapshot = {
      maxVersion: ownDataField(input, 'maxVersion', true),
      dhPublicKey: ownDataField(input, 'dhPublicKey', true),
      kem: ownDataField(input, 'kem', true),
      prevMsgCount: ownDataField(input, 'prevMsgCount', true),
      msgCount: ownDataField(input, 'msgCount', true),
      kemEncapsulationKey: ownDataField(input, 'kemEncapsulationKey', false) ?? null,
      kemCiphertext: ownDataField(input, 'kemCiphertext', false) ?? null
    };
    for (const field of ['dhPublicKey', 'kemEncapsulationKey', 'kemCiphertext']) {
      if (snapshot[field] instanceof Uint8Array) snapshot[field] = new Uint8Array(snapshot[field]);
    }
    return Object.freeze(snapshot);
  }

  function validateHeader(header) {
    if (!header || typeof header !== 'object') throw new TypeError('An authenticated decoded PQDR header is required.');
    if (!Number.isInteger(header.maxVersion) || header.maxVersion < 0 || header.maxVersion > 0xffff) {
      throw new TypeError('PQDR maximum E2E version must be an unsigned 16-bit integer.');
    }
    if (!(header.dhPublicKey instanceof Uint8Array) || header.dhPublicKey.length !== X448_SPKI_BYTES ||
        !X448_SPKI_PREFIX.every((byte, index) => header.dhPublicKey[index] === byte)) {
      throw new TypeError('PQDR DH public key must be a 68-byte X448 X.509 SubjectPublicKeyInfo value.');
    }
    for (const field of ['prevMsgCount', 'msgCount']) {
      if (!Number.isInteger(header[field]) || header[field] < 0 || header[field] > 0xffffffff) {
        throw new TypeError('PQDR ' + field + ' must be an unsigned 32-bit integer.');
      }
    }
    if (!Object.values(HEADER_KEM).includes(header.kem)) throw new TypeError('Unsupported incoming PQDR KEM header state.');
    if (header.kem === HEADER_KEM.PROPOSED) {
      if (!(header.kemEncapsulationKey instanceof Uint8Array) || header.kemEncapsulationKey.length !== 1158 || header.kemCiphertext != null) {
        throw new TypeError('Proposed PQDR header must contain only a valid SNTRUP761 encapsulation key.');
      }
    } else if (header.kem === HEADER_KEM.ACCEPTED) {
      if (!(header.kemEncapsulationKey instanceof Uint8Array) || header.kemEncapsulationKey.length !== 1158 ||
          !(header.kemCiphertext instanceof Uint8Array) || header.kemCiphertext.length !== 1039) {
        throw new TypeError('Accepted PQDR header must contain a valid SNTRUP761 ciphertext and encapsulation key.');
      }
    } else if (header.kemEncapsulationKey != null || header.kemCiphertext != null) {
      throw new TypeError('No-KEM header must not contain KEM material.');
    }
  }

  function applyInbound(current, header, context) {
    const state = createState(current);
    const authenticatedHeader = snapshotHeader(header);
    validateHeader(authenticatedHeader);
    if (!context || typeof context !== 'object' ||
        !Object.prototype.hasOwnProperty.call(context, 'dhRatchet')) {
      throw new TypeError('PQDR KEM processing requires an explicit DH-ratchet decision from the authenticated Double Ratchet layer.');
    }
    const ratchetDescriptor = Object.getOwnPropertyDescriptor(context, 'dhRatchet');
    if (!ratchetDescriptor || !Object.prototype.hasOwnProperty.call(ratchetDescriptor, 'value') ||
        typeof ratchetDescriptor.value !== 'boolean') {
      throw new TypeError('PQDR DH-ratchet decision must be an own boolean data property.');
    }
    if (!ratchetDescriptor.value) {
      return Object.freeze({
        state,
        action: 'defer_kem_until_dh_ratchet',
        requiresKEM: false
      });
    }

    if (authenticatedHeader.kem === HEADER_KEM.NONE) {
      if (state.mode !== MODE.DISABLED && !state.allowDowngrade) {
        fail('unexpected no-KEM header would downgrade an enabled or negotiating PQ session.');
      }
      return Object.freeze({
        state: createState({ mode: MODE.DISABLED, pqEnabled: state.pqEnabled, allowDowngrade: state.allowDowngrade }),
        action: state.mode === MODE.DISABLED ? 'continue_classical_ratchet' : 'explicitly_disable_pq',
        requiresKEM: false
      });
    }

    if (!state.pqEnabled) fail('peer supplied PQ KEM parameters while local PQ policy is disabled.');

    if (authenticatedHeader.kem === HEADER_KEM.PROPOSED) {
      return Object.freeze({
        state: createState({
          mode: MODE.AWAITING_PEER,
          pqEnabled: true,
          allowDowngrade: state.allowDowngrade,
          hasPendingKemPrivateKey: true
        }),
        action: 'encapsulate_and_reply_accepted',
        peerEncapsulationKey: new Uint8Array(authenticatedHeader.kemEncapsulationKey),
        requiresKEM: true
      });
    }

    if (!state.hasPendingKemPrivateKey) {
      fail('accepted header cannot be decapsulated: no matching pending local KEM private key is recorded.');
    }

    return Object.freeze({
      state: createState({
        mode: MODE.ACTIVE,
        pqEnabled: true,
        allowDowngrade: state.allowDowngrade,
        hasPendingKemPrivateKey: true
      }),
      action: 'decapsulate_then_advance_hybrid_ratchet',
      ciphertext: new Uint8Array(authenticatedHeader.kemCiphertext),
      peerEncapsulationKey: new Uint8Array(authenticatedHeader.kemEncapsulationKey),
      requiresKEM: true
    });
  }

  function markLocalKemKeyRotated(current) {
    const state = createState(current);
    if (!state.pqEnabled || state.mode === MODE.DISABLED) fail('cannot rotate a KEM key while PQ mode is disabled.');
    return createState({
      mode: state.mode,
      pqEnabled: state.pqEnabled,
      allowDowngrade: state.allowDowngrade,
      hasPendingKemPrivateKey: true
    });
  }

  function disableByPolicy(current) {
    const state = createState(current);
    if (!state.allowDowngrade) fail('PQ disable requires an explicit downgrade policy.');
    return createState({
      mode: MODE.DISABLED,
      pqEnabled: false,
      allowDowngrade: true,
      hasPendingKemPrivateKey: false
    });
  }

  return Object.freeze({ MODE, HEADER_KEM, createState, applyInbound, markLocalKemKeyRotated, disableByPolicy });
});
