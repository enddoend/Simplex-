(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpHandshakeParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BLOCK_BYTES = 16384;
  const HEADER_BYTES = 2;
  const PAD_BYTE = 0x23;

  function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('SMP handshake block must be binary data.');
  }

  function parseRouterHello(input, options) {
    const block = bytesOf(input);
    if (block.byteLength !== BLOCK_BYTES) throw new RangeError('SMP handshake block must be exactly 16384 bytes.');
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const bodyLength = view.getUint16(0, false);
    if (bodyLength < 5 || bodyLength > BLOCK_BYTES - HEADER_BYTES) throw new RangeError('Invalid SMP router hello length.');
    const end = HEADER_BYTES + bodyLength;
    for (let i = end; i < BLOCK_BYTES; i += 1) {
      if (block[i] !== PAD_BYTE) throw new SyntaxError('Invalid SMP router hello padding.');
    }

    let offset = HEADER_BYTES;
    const minVersion = view.getUint16(offset, false); offset += 2;
    const maxVersion = view.getUint16(offset, false); offset += 2;
    if (minVersion < 6 || maxVersion < minVersion) throw new RangeError('Invalid SMP router version range.');
    const sessionLength = block[offset++];
    if (sessionLength < 1 || offset + sessionLength > end) throw new SyntaxError('Invalid SMP session identifier.');
    const sessionIdentifier = block.slice(offset, offset + sessionLength); offset += sessionLength;
    const extension = block.slice(offset, end);

    const settings = options || {};
    const clientMin = Number.isInteger(settings.minVersion) ? settings.minVersion : 6;
    const clientMax = Number.isInteger(settings.maxVersion) ? settings.maxVersion : 23;
    if (clientMin < 6 || clientMax < clientMin) throw new RangeError('Invalid client SMP version range.');
    const negotiatedVersion = Math.min(maxVersion, clientMax);
    if (negotiatedVersion < Math.max(minVersion, clientMin)) {
      throw new Error('No compatible SMP protocol version.');
    }

    return Object.freeze({
      minVersion, maxVersion, negotiatedVersion,
      sessionIdentifier,
      // Certificate chain and signed router key are retained opaque until
      // a dedicated X.509/signature verifier is supplied.
      extension,
      requiresRouterIdentityVerification: true
    });
  }

  function parseHandshakeResponse(input) {
    const block = bytesOf(input);
    if (block.byteLength !== BLOCK_BYTES) throw new RangeError('SMP handshake response must be exactly 16384 bytes.');
    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const length = view.getUint16(0, false);
    if (length < 2 || length > BLOCK_BYTES - HEADER_BYTES) throw new RangeError('Invalid SMP handshake response length.');
    const end = HEADER_BYTES + length;
    for (let i = end; i < BLOCK_BYTES; i += 1) {
      if (block[i] !== PAD_BYTE) throw new SyntaxError('Invalid SMP handshake response padding.');
    }
    const marker = block[HEADER_BYTES];
    const payload = block.slice(HEADER_BYTES + 1, end);
    if (marker === 0x45) { // E
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const code = decoder.decode(payload);
      if (!code || !/^[A-Z_]+$/.test(code)) throw new SyntaxError('Invalid SMP handshake error code.');
      return Object.freeze({ status: 'error', code });
    }
    if (marker === 0x52) { // R
      if (payload.length < 1 || payload[0] !== payload.length - 1) {
        throw new SyntaxError('Invalid SMP service ID shortString.');
      }
      return Object.freeze({ status: 'service', serviceId: payload.slice(1) });
    }
    throw new SyntaxError('Unknown SMP handshake response marker.');
  }

  return Object.freeze({ parseRouterHello, parseHandshakeResponse, blockBytes: BLOCK_BYTES });
});
