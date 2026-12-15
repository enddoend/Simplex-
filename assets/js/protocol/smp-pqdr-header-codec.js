(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimpleXPQDRHeaderCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // SimpleX PQDR wire constants from simplexmq/protocol/pqdr.md.
  const X448_SPKI_PREFIX = Object.freeze([0x30, 0x42, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6f, 0x03, 0x39, 0x00]);
  const X448_SPKI_BYTES = 68;
  const SNTRUP761_PUBLIC_KEY_BYTES = 1158;
  const SNTRUP761_CIPHERTEXT_BYTES = 1039;
  const PADDED_HEADER_BYTES = Object.freeze({ legacy: 88, pq: 2310 });
  // Largest current PQDR plaintext header: accepted KEM state, including both
  // length-prefixed SNTRUP761 values and the two message counters.
  const MAX_PLAINTEXT_HEADER_BYTES = 2282;
  const KEM = Object.freeze({ NONE: 'none', PROPOSED: 'proposed', ACCEPTED: 'accepted' });

  function bytesOf(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError(label + ' must be binary data.');
  }
  function validateX448Spki(value, label) {
    const key = bytesOf(value, label);
    if (key.length !== X448_SPKI_BYTES || !X448_SPKI_PREFIX.every((byte, index) => key[index] === byte)) {
      throw new RangeError(label + ' must be a 68-byte X448 X.509 SubjectPublicKeyInfo value.');
    }
    return key;
  }
  function readU16(bytes, offset, label) {
    if (offset + 2 > bytes.length) throw new RangeError(label + ' is truncated.');
    return (bytes[offset] << 8) | bytes[offset + 1];
  }
  function readU32(bytes, offset, label) {
    if (offset + 4 > bytes.length) throw new RangeError(label + ' is truncated.');
    return (((bytes[offset] * 0x1000000) + (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) + bytes[offset + 3]) >>> 0);
  }
  function writeU16(value, label) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) throw new RangeError(label + ' must be an unsigned 16-bit integer.');
    return new Uint8Array([value >>> 8, value & 0xff]);
  }
  function writeU32(value, label) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new RangeError(label + ' must be an unsigned 32-bit integer.');
    return new Uint8Array([value >>> 24, value >>> 16, value >>> 8, value]);
  }
  function concat(parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  function readLargeBytes(bytes, offset, expectedLength, label) {
    const length = readU16(bytes, offset, label + ' length');
    const start = offset + 2;
    const end = start + length;
    if (end > bytes.length) throw new RangeError(label + ' is truncated.');
    if (length !== expectedLength) throw new RangeError(label + ' must contain exactly ' + expectedLength + ' bytes.');
    return { value: bytes.slice(start, end), nextOffset: end };
  }
  function encodeLargeBytes(value, expectedLength, label) {
    const bytes = bytesOf(value, label);
    if (bytes.length !== expectedLength) throw new RangeError(label + ' must contain exactly ' + expectedLength + ' bytes.');
    return concat([writeU16(bytes.length, label + ' length'), bytes]);
  }

  function parse(input) {
    const source = bytesOf(input, 'PQDR plaintext header');
    if (source.length > MAX_PLAINTEXT_HEADER_BYTES) throw new RangeError('PQDR plaintext header exceeds the maximum supported wire size.');
    const bytes = source.slice();
    if (bytes.length < 2 + 1 + 1 + 8) throw new RangeError('PQDR plaintext header is too short.');
    let offset = 0;
    const maxVersion = readU16(bytes, offset, 'Maximum E2E version'); offset += 2;
    const dhLength = bytes[offset++];
    if (dhLength !== X448_SPKI_BYTES || offset + dhLength > bytes.length) throw new RangeError('X448 DH public key is missing, truncated, or not a 68-byte X.509 SubjectPublicKeyInfo value.');
    const dhPublicKey = validateX448Spki(bytes.slice(offset, offset + dhLength), 'X448 DH public key').slice(); offset += dhLength;

    if (offset >= bytes.length) throw new RangeError('PQDR KEM state marker is missing.');
    let kem;
    let kemEncapsulationKey = null;
    let kemCiphertext = null;
    const marker = bytes[offset++];
    if (marker === 0x30) {
      kem = KEM.NONE;
    } else if (marker === 0x31) {
      if (offset >= bytes.length) throw new RangeError('PQDR KEM state subtype is missing.');
      const subtype = bytes[offset++];
      if (subtype === 0x50) {
        const parsed = readLargeBytes(bytes, offset, SNTRUP761_PUBLIC_KEY_BYTES, 'SNTRUP761 encapsulation key');
        kemEncapsulationKey = parsed.value; offset = parsed.nextOffset; kem = KEM.PROPOSED;
      } else if (subtype === 0x41) {
        const ciphertext = readLargeBytes(bytes, offset, SNTRUP761_CIPHERTEXT_BYTES, 'SNTRUP761 ciphertext');
        kemCiphertext = ciphertext.value; offset = ciphertext.nextOffset;
        const key = readLargeBytes(bytes, offset, SNTRUP761_PUBLIC_KEY_BYTES, 'SNTRUP761 encapsulation key');
        kemEncapsulationKey = key.value; offset = key.nextOffset; kem = KEM.ACCEPTED;
      } else {
        throw new SyntaxError('Unsupported PQDR KEM state subtype.');
      }
    } else {
      throw new SyntaxError('Unsupported PQDR KEM state marker.');
    }

    const prevMsgCount = readU32(bytes, offset, 'Previous sending-chain message count'); offset += 4;
    const msgCount = readU32(bytes, offset, 'Current sending-chain message count'); offset += 4;
    if (offset !== bytes.length) throw new SyntaxError('PQDR plaintext header contains trailing bytes.');
    return Object.freeze({
      maxVersion, dhPublicKey, kem,
      kemEncapsulationKey, kemCiphertext,
      prevMsgCount, msgCount
    });
  }

  function headerField(header, name, optional) {
    const descriptor = Object.getOwnPropertyDescriptor(header, name);
    if (!descriptor && optional) return undefined;
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('PQDR header ' + name + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function snapshotHeader(header) {
    if (!header || typeof header !== 'object' || Array.isArray(header)) {
      throw new TypeError('PQDR header fields are required.');
    }
    return Object.freeze({
      maxVersion: headerField(header, 'maxVersion'),
      dhPublicKey: headerField(header, 'dhPublicKey'),
      kem: headerField(header, 'kem'),
      kemEncapsulationKey: headerField(header, 'kemEncapsulationKey', true),
      kemCiphertext: headerField(header, 'kemCiphertext', true),
      prevMsgCount: headerField(header, 'prevMsgCount'),
      msgCount: headerField(header, 'msgCount')
    });
  }

  function encode(header) {
    const value = snapshotHeader(header);
    const dh = validateX448Spki(value.dhPublicKey, 'X448 DH public key');
    const parts = [writeU16(value.maxVersion, 'Maximum E2E version'), new Uint8Array([dh.length]), dh];
    if (value.kem === KEM.NONE) {
      if (value.kemEncapsulationKey != null || value.kemCiphertext != null) throw new TypeError('No-KEM state must not contain KEM key material.');
      parts.push(new Uint8Array([0x30]));
    } else if (value.kem === KEM.PROPOSED) {
      if (value.kemCiphertext != null) throw new TypeError('Proposed KEM state must not contain a ciphertext.');
      parts.push(new Uint8Array([0x31, 0x50]), encodeLargeBytes(value.kemEncapsulationKey, SNTRUP761_PUBLIC_KEY_BYTES, 'SNTRUP761 encapsulation key'));
    } else if (value.kem === KEM.ACCEPTED) {
      parts.push(new Uint8Array([0x31, 0x41]),
        encodeLargeBytes(value.kemCiphertext, SNTRUP761_CIPHERTEXT_BYTES, 'SNTRUP761 ciphertext'),
        encodeLargeBytes(value.kemEncapsulationKey, SNTRUP761_PUBLIC_KEY_BYTES, 'SNTRUP761 encapsulation key'));
    } else {
      throw new TypeError('Unsupported PQDR KEM state.');
    }
    parts.push(writeU32(value.prevMsgCount, 'Previous sending-chain message count'));
    parts.push(writeU32(value.msgCount, 'Current sending-chain message count'));
    const result = concat(parts);
    parse(result);
    return result;
  }

  function parsePadded(input, mode) {
    if (mode !== 'pq' && mode !== 'legacy') throw new TypeError('Padded header mode must be pq or legacy.');
    const source = bytesOf(input, 'Padded PQDR header');
    const expectedSize = PADDED_HEADER_BYTES[mode];
    // Check the fixed wire size before allocating a defensive copy. An attacker
    // must not be able to force an unbounded copy with an oversized input.
    if (source.length !== expectedSize) throw new RangeError('Padded PQDR header must be exactly ' + expectedSize + ' bytes.');
    const bytes = source.slice();
    const length = readU16(bytes, 0, 'Padded header content length');
    if (length < 1 || length > bytes.length - 2) throw new RangeError('Padded PQDR header content length is invalid.');
    for (let i = 2 + length; i < bytes.length; i += 1) {
      if (bytes[i] !== 0x23) throw new SyntaxError('PQDR header padding must use # fill bytes.');
    }
    const header = parse(bytes.slice(2, 2 + length));
    if (mode === 'legacy' && header.kem !== KEM.NONE) throw new SyntaxError('Legacy padded header must not contain PQ KEM parameters.');
    return header;
  }

  function encodePadded(header, mode) {
    if (mode !== 'pq' && mode !== 'legacy') throw new TypeError('Padded header mode must be pq or legacy.');
    const size = PADDED_HEADER_BYTES[mode];
    const value = snapshotHeader(header);
    const encoded = encode(value);
    if (mode === 'legacy' && value.kem !== KEM.NONE) throw new TypeError('Legacy padded header must not contain PQ KEM parameters.');
    if (encoded.length > size - 2) throw new RangeError('PQDR plaintext header exceeds its fixed padding block.');
    const out = new Uint8Array(size);
    out.set(writeU16(encoded.length, 'Padded header content length'), 0);
    out.set(encoded, 2);
    out.fill(0x23, 2 + encoded.length);
    return out;
  }

  return Object.freeze({
    parse, encode, parsePadded, encodePadded,
    X448_SPKI_BYTES, KEM, SNTRUP761_PUBLIC_KEY_BYTES, SNTRUP761_CIPHERTEXT_BYTES,
    PADDED_HEADER_BYTES, MAX_PLAINTEXT_HEADER_BYTES
  });
});
