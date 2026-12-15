(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpAgentEnvelope = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CURRENT_VERSION = 7;
  const TYPES = Object.freeze({ CONFIRMATION: 0x43, MESSAGE: 0x4d, INVITATION: 0x49, RATCHET_KEY: 0x52 });
  const MIN_VERSION = 1;

  function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('Decrypted SMP agent body must be binary data.');
  }

  function parse(input, options) {
    const bytes = bytesOf(input).slice();
    const settings = options || {};
    const maxBytes = Number.isInteger(settings.maxBytes) ? settings.maxBytes : 16384;
    if (bytes.byteLength < 3 || bytes.byteLength > maxBytes) {
      throw new RangeError('SMP agent envelope size is outside the permitted range.');
    }
    const version = (bytes[0] << 8) | bytes[1];
    if (version < MIN_VERSION || version > CURRENT_VERSION) {
      throw new RangeError('Unsupported SMP agent protocol version.');
    }
    const type = bytes[2];
    const payload = bytes.slice(3);
    if (type === TYPES.MESSAGE) {
      if (payload.byteLength < 1) throw new RangeError('Agent message envelope is missing encrypted ratchet data.');
      return Object.freeze({ version, type: 'message', encryptedRatchetMessage: payload });
    }
    if (type === TYPES.CONFIRMATION) {
      if (payload.byteLength < 2) throw new RangeError('Agent confirmation envelope is truncated.');
      const pqFlag = payload[0];
      if (pqFlag !== 0x30 && pqFlag !== 0x31) throw new SyntaxError('Agent confirmation has an invalid PQ negotiation flag.');
      if (payload.byteLength < 2) throw new RangeError('Agent confirmation is missing encrypted connection information.');
      // PQ ratchet parameters are defined by pqdr.md and are not safely
      // separable here without its version-aware parser. Preserve the complete
      // remainder as opaque bytes; never guess a boundary.
      return Object.freeze({
        version, type: 'confirmation', pqEnabled: pqFlag === 0x31,
        confirmationData: payload.slice(1)
      });
    }
    if (type === TYPES.INVITATION) {
      if (payload.byteLength < 2) throw new RangeError('Agent invitation is missing its connection-link length.');
      const linkLength = (payload[0] << 8) | payload[1];
      if (linkLength < 1 || 2 + linkLength > payload.byteLength) {
        throw new RangeError('Agent invitation connection-link length is invalid.');
      }
      const linkBytes = payload.slice(2, 2 + linkLength);
      let connectionLink;
      try { connectionLink = new TextDecoder('utf-8', { fatal: true }).decode(linkBytes); }
      catch (error) { throw new SyntaxError('Agent invitation connection link is not valid UTF-8.'); }
      if (!/^(simplex|https?):\/\//i.test(connectionLink)) {
        throw new SyntaxError('Agent invitation connection link has an unsupported scheme.');
      }
      return Object.freeze({
        version, type: 'invitation', connectionLink,
        connectionInfo: payload.slice(2 + linkLength)
      });
    }
    if (type === TYPES.RATCHET_KEY) {
      if (payload.byteLength < 1) throw new RangeError('Agent ratchet-key envelope is missing ratchet parameters.');
      return Object.freeze({ version, type: 'ratchet_key', ratchetParametersAndInfo: payload });
    }
    throw new SyntaxError('Unknown SMP agent envelope type.');
  }

  function encodeMessageEnvelope(encryptedRatchetMessage, version) {
    const body = bytesOf(encryptedRatchetMessage);
    const v = version === undefined ? CURRENT_VERSION : version;
    if (!Number.isInteger(v) || v < MIN_VERSION || v > CURRENT_VERSION) {
      throw new RangeError('Unsupported SMP agent protocol version.');
    }
    if (body.byteLength < 1 || body.byteLength > 16381) throw new RangeError('Encrypted agent message size is invalid.');
    const output = new Uint8Array(3 + body.byteLength);
    output[0] = (v >> 8) & 0xff;
    output[1] = v & 0xff;
    output[2] = TYPES.MESSAGE;
    output.set(body, 3);
    return output;
  }

  return Object.freeze({ parse, encodeMessageEnvelope, currentVersion: CURRENT_VERSION });
});
