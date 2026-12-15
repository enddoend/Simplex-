(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCommandArgumentCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NO_ARGUMENTS = Object.freeze(['PING', 'SUB', 'GET', 'OFF', 'DEL', 'QUE', 'LDEL']);

  function plain(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Decoded SMP command must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Decoded SMP command must be a plain object.');
    }
  }

  function own(value, key) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Decoded SMP command must contain own data fields only.');
    }
    return descriptor.value;
  }

  function decode(decoded) {
    plain(decoded);
    const tag = own(decoded, 'tag');
    const payload = own(decoded, 'payload');
    if (typeof tag !== 'string' || !(payload instanceof Uint8Array)) {
      throw new TypeError('Decoded SMP command tag and payload are required.');
    }

    if (NO_ARGUMENTS.includes(tag)) {
      if (payload.byteLength !== 0) {
        throw new TypeError('SMP ' + tag + ' does not accept command arguments.');
      }
      return Object.freeze({ tag, arguments: Object.freeze({}) });
    }

    if (tag === 'ACK') {
      if (payload.byteLength < 2) {
        throw new RangeError('SMP ACK requires a length-prefixed message ID.');
      }
      const length = payload[0];
      if (length === 0 || payload.byteLength !== length + 1) {
        throw new RangeError('SMP ACK message ID length is invalid or truncated.');
      }
      return Object.freeze({
        tag,
        arguments: Object.freeze({ messageId: payload.slice(1) })
      });
    }

    throw new TypeError('SMP argument decoder is not implemented for command ' + tag + '.');
  }

  return Object.freeze({ decode, noArgumentTags: NO_ARGUMENTS });
});
