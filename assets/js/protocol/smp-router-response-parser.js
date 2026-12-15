(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpRouterResponseParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Response/event tokens from the current SMP specification. Commands such
  // as PRXY are deliberately not accepted here.
  const ROUTER_MESSAGES = new Set([
    'IDS','LNK','SOK','SOKS','ALLS','MSG','NMSG','END','ENDS','DELD',
    'NID','PKEY','PRES','RRES','INFO','OK','PONG','RNAME'
  ]);
  const NOTIFICATIONS = new Set(['MSG','NMSG','END','ENDS','DELD','ALLS']);
  const decoder = typeof TextDecoder === 'function'
    ? new TextDecoder('utf-8', { fatal: true }) : null;

  function bytesOf(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('SMP command must be binary data.');
  }

  function parse(commandBytes, errorParser) {
    const bytes = bytesOf(commandBytes).slice();
    if (!bytes.length) throw new RangeError('SMP command must not be empty.');

    // SMP v23 MSG is not UTF-8 text after the command token. It contains a
    // one-byte-length-prefixed 24-byte router message ID followed by binary
    // router-encrypted delivery data. Parse it before any text decoding.
    if (bytes.byteLength >= 4 && bytes[0] === 0x4d && bytes[1] === 0x53 &&
        bytes[2] === 0x47 && bytes[3] === 0x20) {
      if (bytes.byteLength < 4 + 1 + 24 + 16) {
        throw new RangeError('SMP MSG notification is truncated.');
      }
      const idLength = bytes[4];
      if (idLength !== 24) throw new RangeError('SMP MSG router message ID must be exactly 24 bytes.');
      const messageId = bytes.slice(5, 5 + idLength);
      const encryptedBody = bytes.slice(5 + idLength);
      if (encryptedBody.byteLength > 16082) {
        throw new RangeError('SMP MSG encrypted delivery body exceeds the v23 maximum.');
      }
      return Object.freeze({
        type: 'MSG',
        category: 'notification',
        messageId,
        encryptedBody,
        raw: bytes
      });
    }

    if (!decoder) throw new Error('TextDecoder with fatal UTF-8 support is required.');
    let command;
    try { command = decoder.decode(bytes); } catch (error) { throw new SyntaxError('SMP command is not valid UTF-8.'); }
    if (/[\r\n\0]/.test(command)) throw new SyntaxError('SMP command contains forbidden control characters.');
    const space = command.indexOf(' ');
    const type = space === -1 ? command : command.slice(0, space);
    const payload = space === -1 ? '' : command.slice(space + 1);
    if (type === 'MSG') throw new SyntaxError('SMP MSG must use binary framing.');
    if (type === 'ERR') {
      if (!errorParser || typeof errorParser.parse !== 'function') throw new TypeError('SMP error parser is required for ERR responses.');
      return Object.freeze({ type: 'ERR', category: 'error', error: errorParser.parse(command), raw: bytes });
    }
    if (!ROUTER_MESSAGES.has(type)) throw new SyntaxError('Unknown or unsupported SMP router response.');
    if (['PONG','OK','END','DELD','ALLS'].includes(type) && payload !== '') {
      throw new SyntaxError('Unexpected payload for SMP router response ' + type + '.');
    }
    if (['IDS','LNK','SOK','SOKS','NMSG','ENDS','NID','PKEY','PRES','RRES','INFO','RNAME'].includes(type) && payload === '') {
      throw new SyntaxError('Missing payload for SMP router response ' + type + '.');
    }
    return Object.freeze({
      type,
      category: NOTIFICATIONS.has(type) ? 'notification' : 'response',
      payload,
      raw: bytes
    });
  }

  return Object.freeze({ parse, supportedTypes: Object.freeze(Array.from(ROUTER_MESSAGES).concat(['ERR'])) });
});
