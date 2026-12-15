(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCAgentMessageChain = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_ID = 0xffffffffffffffffn;

  function bytesOf(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError(label + ' must be binary data.');
  }

  function equalBytes(left, right) {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let i = 0; i < left.length; i += 1) difference |= left[i] ^ right[i];
    return difference === 0;
  }

  async function hashSerializedMessage(serializedMessage, cryptoProvider) {
    const bytes = bytesOf(serializedMessage, 'Serialized agent message');
    const provider = cryptoProvider || (typeof crypto !== 'undefined' ? crypto : null);
    if (!provider || !provider.subtle || typeof provider.subtle.digest !== 'function') {
      throw new Error('Web Crypto SHA-256 is required to calculate the SimpleX agent message hash.');
    }
    const digest = await provider.subtle.digest('SHA-256', bytes);
    return new Uint8Array(digest);
  }

  async function validateAndHash(message, expected, cryptoProvider) {
    const accepted = validate(message, expected);
    const serialized = bytesOf(message.serializedMessage, 'Serialized agent message');
    if (serialized.length < 11 || serialized[0] !== 0x4d) {
      throw new TypeError('Serialized agent message must contain the complete M envelope.');
    }
    let serializedId = 0n;
    for (let i = 1; i <= 8; i += 1) serializedId = (serializedId << 8n) | BigInt(serialized[i]);
    const hashLength = serialized[9];
    if (serializedId !== message.messageId || hashLength !== message.previousHash.length || serialized.length < 10 + hashLength) {
      throw new Error('Serialized agent message does not match its parsed header.');
    }
    if (!equalBytes(serialized.slice(10, 10 + hashLength), bytesOf(message.previousHash, 'Received previous-message hash'))) {
      throw new Error('Serialized agent message previous hash does not match its parsed header.');
    }
    const currentHash = await hashSerializedMessage(serialized, cryptoProvider);
    return Object.freeze({
      ...accepted,
      previousHash: currentHash,
      hashAlgorithm: 'SHA-256'
    });
  }

  function validate(message, expected) {
    if (!message || typeof message.messageId !== 'bigint' || message.messageId < 0n || message.messageId > MAX_ID) {
      throw new TypeError('Parsed agent message must contain an unsigned 64-bit messageId.');
    }
    if (!expected || typeof expected.nextMessageId !== 'bigint' || expected.nextMessageId < 0n || expected.nextMessageId > MAX_ID) {
      throw new TypeError('Expected chain state must contain a valid nextMessageId.');
    }
    const receivedHash = bytesOf(message.previousHash, 'Received previous-message hash');
    const expectedHash = bytesOf(expected.previousHash, 'Expected previous-message hash');
    if (expectedHash.length !== 0 && expectedHash.length !== 32) {
      throw new RangeError('Expected previous-message hash must be empty for the first message or 32 bytes for SHA-256.');
    }
    if (receivedHash.length !== 0 && receivedHash.length !== 32) {
      throw new RangeError('Received previous-message hash must be empty or a 32-byte SHA-256 digest.');
    }
    if (message.messageId !== expected.nextMessageId) {
      throw new Error('Agent message sequence mismatch; refusing to advance the chain.');
    }
    if (!equalBytes(receivedHash, expectedHash)) {
      throw new Error('Agent previous-message hash mismatch; refusing to advance the chain.');
    }
    if (message.messageId === MAX_ID) {
      throw new RangeError('Agent message ID exhausted the unsigned 64-bit sequence.');
    }
    return Object.freeze({
      accepted: true,
      messageId: message.messageId,
      nextMessageId: message.messageId + 1n
    });
  }

  return Object.freeze({ validate, hashSerializedMessage, validateAndHash });
});
