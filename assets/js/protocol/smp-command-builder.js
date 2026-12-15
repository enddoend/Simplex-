(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCommandBuilder = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MESSAGE_ID_BYTES = 24;
  const encoder = typeof TextEncoder === 'function' ? new TextEncoder() : null;

  function copyMessageId(value) {
    if (value instanceof Uint8Array) return value.slice();
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
    throw new TypeError('SMP message ID must be binary data.');
  }

  function ping() {
    if (!encoder) throw new Error('TextEncoder is required.');
    return encoder.encode('PING');
  }

  function acknowledge(messageId) {
    const id = copyMessageId(messageId);
    if (id.byteLength !== MESSAGE_ID_BYTES) throw new RangeError('SMP message ID must be exactly 24 bytes.');
    const prefix = encoder ? encoder.encode('ACK ') : null;
    if (!prefix) throw new Error('TextEncoder is required.');
    const command = new Uint8Array(prefix.byteLength + 1 + id.byteLength);
    command.set(prefix, 0);
    command[prefix.byteLength] = MESSAGE_ID_BYTES;
    command.set(id, prefix.byteLength + 1);
    return command;
  }

  return Object.freeze({ ping, acknowledge, messageIdBytes: MESSAGE_ID_BYTES });
});
