(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCAgentMessageCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MESSAGE_TYPES = Object.freeze({
    H: 'hello', M: 'user_message', V: 'delivery_receipts',
    E: 'ratchet_ready', QC: 'queue_continue',
    QA: 'queue_add', QK: 'queue_keys', QU: 'queue_use', QT: 'queue_test'
  });

  function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('Decrypted agent message must be binary data.');
  }

  function readShortString(bytes, offset, label) {
    if (offset >= bytes.length) throw new RangeError(label + ' length is missing.');
    const length = bytes[offset];
    const start = offset + 1;
    const end = start + length;
    if (end > bytes.length) throw new RangeError(label + ' is truncated.');
    return { value: bytes.slice(start, end), nextOffset: end };
  }

  function parse(input) {
    const bytes = bytesOf(input).slice();
    // "M" + uint64 agent message ID + length-prefixed previous-message hash + aMessage.
    if (bytes.length < 11 || bytes[0] !== 0x4d) {
      throw new SyntaxError('Decrypted agent payload is not an agentMessage envelope.');
    }
    let id = 0n;
    for (let i = 1; i <= 8; i += 1) id = (id << 8n) | BigInt(bytes[i]);
    const previousHash = readShortString(bytes, 9, 'Previous-message hash');
    const body = bytes.slice(previousHash.nextOffset);
    if (body.length < 1) throw new RangeError('Agent message command is missing.');
    let tag;
    let type;
    if (body[0] === 0x51 && body.length >= 2) tag = String.fromCharCode(body[0], body[1]);
    else tag = String.fromCharCode(body[0]);
    type = MESSAGE_TYPES[tag];
    if (!type) throw new SyntaxError('Unsupported SimpleX agent message command.');
    if (tag === 'H' && body.length !== 1) throw new SyntaxError('HELLO command must not contain trailing data.');
    if (tag === 'E' && body.length !== 9) throw new RangeError('EREADY must contain exactly one 8-byte agent message ID.');
    if (tag === 'E') {
      let readyId = 0n;
      for (let i = 1; i < 9; i += 1) readyId = (readyId << 8n) | BigInt(body[i]);
      return Object.freeze({ messageId: id, previousHash: previousHash.value, serializedMessage: bytes.slice(), type, readyMessageId: readyId });
    }
    return Object.freeze({
      messageId: id,
      previousHash: previousHash.value,
      serializedMessage: bytes.slice(),
      type,
      command: tag,
      payload: body.slice(tag.length)
    });
  }

  function encodeHeader(messageId, previousHash, commandPayload) {
    if (typeof messageId !== 'bigint' || messageId < 0n || messageId > 0xffffffffffffffffn) {
      throw new RangeError('Agent message ID must be an unsigned 64-bit integer.');
    }
    const hash = bytesOf(previousHash);
    const payload = bytesOf(commandPayload);
    if (hash.length > 255) throw new RangeError('Previous-message hash exceeds shortString limit.');
    if (payload.length < 1) throw new TypeError('Agent command payload is required.');
    const out = new Uint8Array(1 + 8 + 1 + hash.length + payload.length);
    out[0] = 0x4d;
    let n = messageId;
    for (let i = 8; i >= 1; i -= 1) {
      out[i] = Number(n & 0xffn);
      n >>= 8n;
    }
    out[9] = hash.length;
    out.set(hash, 10);
    out.set(payload, 10 + hash.length);
    return out;
  }

  return Object.freeze({ parse, encodeHeader, messageTypes: MESSAGE_TYPES });
});
