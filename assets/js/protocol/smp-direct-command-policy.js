(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpDirectCommandPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const QUEUE_COMMANDS = Object.freeze({
    SUB: 'recipient',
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
    SKEY: 'sender'
  });

  function ownData(object, name, fallback) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      throw new TypeError('SMP command envelope must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(object);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('SMP command envelope must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (!descriptor) return fallback;
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('SMP command envelope must not contain accessor properties.');
    }
    return descriptor.value;
  }

  function bytes(value, name) {
    if (!(value instanceof Uint8Array)) {
      throw new TypeError(name + ' must be a Uint8Array.');
    }
    return value;
  }

  function validate(command, envelope, queueSecurityState) {
    const tag = ownData(command, 'tag');
    if (typeof tag !== 'string') throw new TypeError('Decoded SMP command tag is required.');
    const authorization = bytes(ownData(envelope, 'authorization', new Uint8Array(0)), 'authorization');
    const entityId = bytes(ownData(envelope, 'entityId', new Uint8Array(0)), 'entityId');
    const hasAuthorization = authorization.byteLength > 0;
    const hasEntity = entityId.byteLength > 0;

    if (tag === 'PING') {
      if (hasAuthorization || hasEntity) {
        throw new TypeError('SMP PING must be unsigned and must not contain a queue ID.');
      }
      return Object.freeze({ tag, party: 'idle', authorization: 'forbidden', entity: 'forbidden' });
    }

    if (tag === 'NEW') {
      if (!hasAuthorization || hasEntity) {
        throw new TypeError('SMP NEW requires authorization and must not contain a queue ID.');
      }
      return Object.freeze({ tag, party: 'creator', authorization: 'required', entity: 'forbidden' });
    }

    if (tag === 'SEND') {
      if (!hasEntity || entityId.byteLength < 16 || entityId.byteLength > 24) {
        throw new TypeError('SMP SEND requires a sender queue ID of 16–24 bytes.');
      }
      if (queueSecurityState !== 'unsecured' && queueSecurityState !== 'secured') {
        throw new TypeError('SMP SEND requires a trusted sender-queue security state.');
      }
      const queueState = queueSecurityState;
      if (queueState === 'unsecured' && hasAuthorization) {
        throw new TypeError('SMP SEND must be unsigned while the sender queue is unsecured.');
      }
      if (queueState === 'secured' && !hasAuthorization) {
        throw new TypeError('SMP SEND requires authorization after the sender queue is secured.');
      }
      return Object.freeze({
        tag,
        party: 'sender',
        authorization: queueState === 'secured' ? 'required' : 'forbidden',
        entity: 'required',
        queueState
      });
    }

    if (Object.prototype.hasOwnProperty.call(QUEUE_COMMANDS, tag)) {
      if (!hasAuthorization) {
        throw new TypeError('SMP ' + tag + ' requires command authorization.');
      }
      if (!hasEntity || entityId.byteLength < 16 || entityId.byteLength > 24) {
        throw new TypeError('SMP ' + tag + ' requires a queue ID of 16–24 bytes.');
      }
      return Object.freeze({
        tag,
        party: QUEUE_COMMANDS[tag],
        authorization: 'required',
        entity: 'required'
      });
    }

    throw new TypeError('SMP command envelope policy is not defined for ' + tag + '.');
  }

  return Object.freeze({ validate });
});
