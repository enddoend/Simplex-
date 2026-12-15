(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCommandTagCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const COMMANDS = Object.freeze({
    NEW: 'creator',
    SUB: 'recipient',
    SUBS: 'recipient-service',
    KEY: 'recipient',
    RKEY: 'recipient',
    LSET: 'recipient',
    LDEL: 'recipient',
    NKEY: 'recipient',
    NDEL: 'recipient',
    GET: 'recipient',
    ACK: 'recipient',
    OFF: 'recipient',
    DEL: 'recipient',
    QUE: 'recipient',
    SKEY: 'sender',
    SEND: 'sender',
    PING: 'idle',
    LKEY: 'link-client',
    LGET: 'link-client',
    PRXY: 'proxied-client',
    PFWD: 'proxied-client',
    RFWD: 'proxy-service',
    NSUB: 'notifier',
    NSUBS: 'notifier-service',
    RSLV: 'resolver'
  });

  const RESPONSES = Object.freeze([
    'IDS', 'LNK', 'SOK', 'SOKS', 'MSG', 'ALLS', 'NID', 'NMSG',
    'PKEY', 'RRES', 'PRES', 'END', 'ENDS', 'DELD', 'INFO',
    'OK', 'ERR', 'PONG', 'RNAME'
  ]);

  function inputBytes(value) {
    if (!(value instanceof Uint8Array)) {
      throw new TypeError('SMP command data must be a Uint8Array.');
    }
    return value;
  }

  function parseTag(input, registry, kind) {
    const bytes = inputBytes(input);
    if (bytes.byteLength === 0) throw new RangeError('SMP ' + kind + ' is empty.');
    let delimiter = bytes.indexOf(0x20);
    if (delimiter < 0) delimiter = bytes.byteLength;
    if (delimiter === 0) throw new TypeError('SMP ' + kind + ' tag is empty.');
    for (let i = 0; i < delimiter; i += 1) {
      const code = bytes[i];
      if (code < 0x41 || code > 0x5a) {
        throw new TypeError('SMP ' + kind + ' tag must use uppercase ASCII letters.');
      }
    }
    const tag = String.fromCharCode.apply(null, bytes.subarray(0, delimiter));
    if (!Object.prototype.hasOwnProperty.call(registry, tag)) {
      throw new TypeError('Unknown SMP ' + kind + ' tag: ' + tag);
    }
    if (delimiter < bytes.byteLength && delimiter + 1 === bytes.byteLength) {
      throw new TypeError('SMP ' + kind + ' has a trailing command separator without payload.');
    }
    return Object.freeze({
      tag,
      party: registry[tag],
      payload: bytes.slice(delimiter < bytes.byteLength ? delimiter + 1 : delimiter)
    });
  }

  function decodeCommand(input) {
    return parseTag(input, COMMANDS, 'command');
  }

  function decodeResponse(input) {
    const registry = Object.create(null);
    RESPONSES.forEach((tag) => { registry[tag] = 'router'; });
    return parseTag(input, registry, 'response');
  }

  return Object.freeze({
    commandTags: Object.freeze(Object.keys(COMMANDS)),
    responseTags: RESPONSES,
    decodeCommand,
    decodeResponse
  });
});
