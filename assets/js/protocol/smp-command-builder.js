(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCommandBuilder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MESSAGE_ID_BYTES = 24;
  const MAX_ENCRYPTED_MESSAGE_BYTES = 16048;
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

  function bytesOf(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError((label || 'Value') + ' must be binary data.');
  }
  function copyMessageId(value) {
    const id = bytesOf(value, 'SMP message ID').slice();
    if (id.byteLength !== MESSAGE_ID_BYTES) throw new RangeError('SMP message ID must be exactly 24 bytes.');
    return id;
  }
  function text(value) {
    if (!encoder) throw new Error('TextEncoder is required.');
    return encoder.encode(value);
  }
  function ping() { return text('PING'); }
  function subscribe() { return text('SUB'); }
  function get() { return text('GET'); }
  function acknowledge(messageId) {
    const id = copyMessageId(messageId);
    const prefix = text('ACK ');
    const command = new Uint8Array(prefix.byteLength + 1 + id.byteLength);
    command.set(prefix, 0);
    command[prefix.byteLength] = id.byteLength;
    command.set(id, prefix.byteLength + 1);
    return command;
  }
  function send(encryptedMessage, notification = false) {
    const body = bytesOf(encryptedMessage, 'Encrypted SMP message').slice();
    if (body.byteLength < 1 || body.byteLength > MAX_ENCRYPTED_MESSAGE_BYTES) {
      throw new RangeError('Encrypted SMP message must contain 1 to 16048 bytes.');
    }
    const prefix = text(notification ? 'SEND T ' : 'SEND F ');
    const command = new Uint8Array(prefix.byteLength + body.byteLength);
    command.set(prefix, 0);
    command.set(body, prefix.byteLength);
    return command;
  }

  return Object.freeze({
    ping, subscribe, get, acknowledge, send,
    messageIdBytes: MESSAGE_ID_BYTES,
    maxEncryptedMessageBytes: MAX_ENCRYPTED_MESSAGE_BYTES
  });
});
