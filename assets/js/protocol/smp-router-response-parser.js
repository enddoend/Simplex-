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
    if (!decoder) throw new Error('TextDecoder with fatal UTF-8 support is required.');
    const bytes = bytesOf(commandBytes).slice();
    if (!bytes.length) throw new RangeError('SMP command must not be empty.');
    let command;
    try { command = decoder.decode(bytes); } catch (error) { throw new SyntaxError('SMP command is not valid UTF-8.'); }
    if (/[\r\n\0]/.test(command)) throw new SyntaxError('SMP command contains forbidden control characters.');
    const space = command.indexOf(' ');
    const type = space === -1 ? command : command.slice(0, space);
    const payload = space === -1 ? '' : command.slice(space + 1);
    if (type === 'ERR') {
      if (!errorParser || typeof errorParser.parse !== 'function') throw new TypeError('SMP error parser is required for ERR responses.');
      return Object.freeze({ type: 'ERR', category: 'error', error: errorParser.parse(command), raw: bytes });
    }
    if (!ROUTER_MESSAGES.has(type)) throw new SyntaxError('Unknown or unsupported SMP router response.');
    if (['PONG','OK','END','DELD','ALLS'].includes(type) && payload !== '') {
      throw new SyntaxError('Unexpected payload for SMP router response ' + type + '.');
    }
    if (['IDS','LNK','SOK','SOKS','MSG','NMSG','ENDS','NID','PKEY','PRES','RRES','INFO','RNAME'].includes(type) && payload === '') {
      throw new SyntaxError('Missing payload for SMP router response ' + type + '.');
    }
    return Object.freeze({
      type,
      category: type === 'ERR' ? 'error' : (NOTIFICATIONS.has(type) ? 'notification' : 'response'),
      payload,
      raw: bytes
    });
  }

  return Object.freeze({ parse, supportedTypes: Object.freeze(Array.from(ROUTER_MESSAGES).concat(['ERR'])) });
});
