(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpTransmissionCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_SHORT_STRING = 255;
  const MAX_TRANSMISSION_BYTES = 0xffff;
  const CORRELATION_BYTES = 24;

  function ownValue(object, name, fallback) {
    if (object === undefined || object === null) return fallback;
    if (typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('SMP codec fields must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('SMP codec fields must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('SMP codec fields must not use accessor properties.');
    }
    return descriptor.value;
  }

  function bytesOf(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError((label || 'Value') + ' must be binary data.');
  }

  function shortString(value, label, allowEmpty) {
    const bytes = value === undefined || value === null ? new Uint8Array(0) : bytesOf(value, label);
    if ((!allowEmpty && bytes.byteLength === 0) || bytes.byteLength > MAX_SHORT_STRING) {
      throw new RangeError((label || 'SMP shortString') + ' must contain ' +
        (allowEmpty ? '0' : '1') + ' to 255 bytes.');
    }
    return bytes;
  }

  function validateCorrelation(value) {
    const bytes = shortString(value, 'Correlation ID', true);
    if (bytes.byteLength !== 0 && bytes.byteLength !== CORRELATION_BYTES) {
      throw new RangeError('SMP correlation ID must be empty or exactly 24 bytes.');
    }
    return bytes;
  }

  function encode(fields) {
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      throw new TypeError('SMP transmission fields are required.');
    }
    const authorization = shortString(ownValue(fields, 'authorization'), 'Authorization', true);
    const serviceSigValue = ownValue(fields, 'serviceSig', null);
    const serviceAuth = ownValue(fields, 'serviceAuth', false);
    if (typeof serviceAuth !== 'boolean') throw new TypeError('serviceAuth field must be a boolean.');
    const hasServiceSig = serviceAuth && authorization.byteLength > 0;
    const serviceSig = hasServiceSig
      ? shortString(serviceSigValue, 'Service signature', true)
      : null;
    if (serviceSigValue !== undefined && serviceSigValue !== null && !hasServiceSig) {
      throw new TypeError('A service signature is only valid with non-empty authorization.');
    }
    const correlationId = validateCorrelation(ownValue(fields, 'correlationId'));
    const entityId = shortString(ownValue(fields, 'entityId'), 'Entity ID', true);
    const command = shortString(ownValue(fields, 'command'), 'SMP command', false);

    // SMP v7+ omits the session identifier from the wire body; it remains empty here.
    let length = 1 + authorization.byteLength + (hasServiceSig ? 1 + serviceSig.byteLength : 0) +
      1 + correlationId.byteLength + 1 + entityId.byteLength + command.byteLength;
    if (length > MAX_TRANSMISSION_BYTES) {
      throw new RangeError('SMP transmission exceeds the 65535-byte length field.');
    }

    const output = new Uint8Array(length);
    let offset = 0;
    function writeShortString(bytes) {
      output[offset++] = bytes.byteLength;
      output.set(bytes, offset);
      offset += bytes.byteLength;
    }
    writeShortString(authorization);
    if (hasServiceSig) writeShortString(serviceSig);
    writeShortString(correlationId);
    writeShortString(entityId);
    output.set(command, offset);
    return output;
  }

  function decode(input, options) {
    const bytes = bytesOf(input, 'SMP transmission');
    if (bytes.byteLength < 4 || bytes.byteLength > MAX_TRANSMISSION_BYTES) {
      throw new RangeError('SMP transmission length is outside the valid range.');
    }
    const hasServiceSig = ownValue(options, 'serviceSig', false);
    if (typeof hasServiceSig !== 'boolean') {
      throw new TypeError('serviceSig option must be a boolean.');
    }
    let offset = 0;

    function readShortString(label, allowEmpty) {
      if (offset >= bytes.byteLength) throw new RangeError(label + ' length is truncated.');
      const length = bytes[offset++];
      if (!allowEmpty && length === 0) throw new TypeError(label + ' must not be empty.');
      if (offset + length > bytes.byteLength) throw new RangeError(label + ' value is truncated.');
      const value = bytes.slice(offset, offset + length);
      offset += length;
      return value;
    }

    const authorization = readShortString('Authorization', true);
    let serviceSig = null;
    if (hasServiceSig) {
      if (authorization.byteLength === 0) {
        throw new TypeError('A service signature is only valid with non-empty authorization.');
      }
      serviceSig = readShortString('Service signature', true);
    }
    const correlationId = readShortString('Correlation ID', true);
    if (correlationId.byteLength !== 0 && correlationId.byteLength !== CORRELATION_BYTES) {
      throw new RangeError('SMP correlation ID must be empty or exactly 24 bytes.');
    }
    const entityId = readShortString('Entity ID', true);
    if (offset >= bytes.byteLength) throw new RangeError('SMP command is missing.');
    const command = bytes.slice(offset);
    if (command.byteLength === 0) throw new TypeError('SMP command must not be empty.');

    return Object.freeze({
      authorization,
      serviceSig: serviceSig && serviceSig.byteLength ? serviceSig : null,
      correlationId,
      entityId,
      command
    });
  }

  return Object.freeze({
    encode,
    decode,
    maxShortStringBytes: MAX_SHORT_STRING,
    maxTransmissionBytes: MAX_TRANSMISSION_BYTES,
    correlationIdBytes: CORRELATION_BYTES
  });
});
