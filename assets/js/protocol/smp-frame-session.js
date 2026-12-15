'use strict';

const codec = require('./smp-frame-codec.js');

const OUTBOUND = new Set(['PING', 'SUB', 'GET', 'NEW', 'KEY', 'SKEY', 'ACK', 'SEND']);
const INBOUND = new Set(['PONG', 'OK', 'ERR', 'MSG', 'END', 'IDS', 'NMSG', 'PKEY']);
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function ownDataObject(value, label) {
  if (!value || typeof value !== 'object' || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(label + ' must be a plain object');
  }
  for (const key of Reflect.ownKeys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (!d || !Object.prototype.hasOwnProperty.call(d, 'value')) throw new TypeError(label + ' must not contain accessor properties');
  }
}
function bytes(value, name, optional) {
  if (value === undefined && optional) return new Uint8Array(0);
  if (!(value instanceof Uint8Array)) throw new TypeError(name + ' must be Uint8Array');
  return value;
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function commandText(command) {
  let end = 0;
  while (end < command.length && command[end] !== 32) end++;
  if (end === 0) throw new Error('Empty SMP command tag');
  return decoder.decode(command.slice(0, end));
}
function validateCommand(record) {
  const command = bytes(record.command, 'command');
  const authorization = bytes(record.authorization, 'authorization', true);
  const entityId = bytes(record.entityId, 'entityId', true);
  const tag = commandText(command);
  if (!OUTBOUND.has(tag)) throw new Error('Unknown SMP command tag: ' + tag);
  if (tag === 'PING') {
    if (command.length !== 4 || authorization.length || entityId.length) throw new Error('PING must not contain arguments, authorization, or queue ID');
    return;
  }
  if (!authorization.length) throw new Error(tag + ' requires authorization');
  if (entityId.length < 8 || entityId.length > 128) throw new Error(tag + ' requires a bounded queue ID');
  const args = command.slice(tag.length);
  if (tag === 'SUB' || tag === 'GET' || tag === 'NEW') {
    if (args.length !== 0) throw new Error(tag + ' does not accept command arguments here');
  } else if (tag === 'ACK') {
    if (args.length !== 1 + 24 || args[0] !== 32 || args[1] !== 24) throw new Error('ACK requires one complete length-prefixed 24-byte message ID');
  } else if (tag === 'SEND') {
    if (args.length < 4 || args[0] !== 32 || (args[1] !== 84 && args[1] !== 70) || args[2] !== 32 || args.length <= 3) {
      throw new Error('SEND requires a valid notification flag and non-empty encrypted body');
    }
  } else if (tag === 'KEY' || tag === 'SKEY') {
    if (args.length < 2 || args[0] !== 32) throw new Error(tag + ' requires one public-key shortString');
    const length = args[1];
    if (length < 1 || args.length !== 1 + length) throw new Error(tag + ' public-key shortString is malformed');
  }
}
function parseResponse(command) {
  const tag = commandText(command);
  if (!INBOUND.has(tag)) throw new Error('Unknown router response tag: ' + tag);
  const split = command.indexOf(32);
  return { tag, payload: command.slice(split < 0 ? command.length : split + 1) };
}

function create(options) {
  ownDataObject(options, 'session options');
  const transport = options.transport;
  ownDataObject(transport, 'transport adapter');
  for (const method of ['sendBlock', 'setReceiver', 'close']) {
    const descriptor = Object.getOwnPropertyDescriptor(transport, method);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') || typeof descriptor.value !== 'function') {
      throw new TypeError('transport adapter requires own data method ' + method);
    }
  }
  if (options.serviceAuth !== undefined && typeof options.serviceAuth !== 'boolean') throw new TypeError('serviceAuth must be a boolean');
  const onResponses = options.onResponses;
  const onError = options.onError;
  if (onResponses !== undefined && typeof onResponses !== 'function') throw new TypeError('onResponses must be a function');
  if (onError !== undefined && typeof onError !== 'function') throw new TypeError('onError must be a function');

  let state = 'open';
  const pending = new Map();
  function fail(error) {
    if (state !== 'open') return;
    state = 'failed';
    try { unsubscribe(); } catch (_) {}
    try { transport.close(); } catch (_) {}
    if (onError) { try { onError(error); } catch (_) {} }
  }
  function receive(block) {
    if (state !== 'open') return;
    try {
      const decoded = codec.decodeBlock(block);
      const batch = decoded.map((record) => {
        const response = parseResponse(record.command);
        let correlation = Object.freeze({ kind: 'event', matched: false });
        if (record.correlationId.length) {
          const key = Array.from(record.correlationId).join(',');
          const request = pending.get(key);
          if (request) {
            if (request.entityId.length && !equal(request.entityId, record.entityId)) throw new Error('Response entity ID mismatch');
            if (!request.expectedTags.includes(response.tag)) throw new Error('Unexpected correlated response tag');
            pending.delete(key);
            correlation = Object.freeze({ kind: 'response', matched: true });
          }
        }
        return Object.freeze({
          tag: response.tag,
          payload: response.payload.slice(),
          authorization: record.authorization.slice(),
          correlationId: record.correlationId.slice(),
          entityId: record.entityId.slice(),
          correlation
        });
      });
      if (onResponses) onResponses(Object.freeze(batch));
    } catch (error) { fail(error); }
  }
  let unsubscribe = () => {};
  try {
    const cleanup = transport.setReceiver(receive);
    if (cleanup !== undefined && typeof cleanup !== 'function') throw new TypeError('setReceiver must return a cleanup function or undefined');
    unsubscribe = cleanup || unsubscribe;
  } catch (error) {
    state = 'failed';
    try { transport.close(); } catch (_) {}
    throw error;
  }
  return Object.freeze({
    send(records) {
      if (state !== 'open') throw new Error('session is not open');
      if (!Array.isArray(records) || !records.length) throw new TypeError('records must be a non-empty array');
      for (const record of records) { ownDataObject(record, 'transmission'); validateCommand(record); }
      const block = codec.encodeBlock(records);
      transport.sendBlock(block);
    },
    registerRequest(request) {
      if (state !== 'open') throw new Error('session is not open');
      ownDataObject(request, 'request');
      const id = bytes(request.correlationId, 'correlationId');
      if (id.length !== 24) throw new TypeError('correlationId must be 24 bytes');
      if (!Array.isArray(request.expectedTags) || !request.expectedTags.length || request.expectedTags.some((tag) => typeof tag !== 'string' || !INBOUND.has(tag))) {
        throw new TypeError('expectedTags must contain supported response tags');
      }
      const entityId = bytes(request.entityId, 'entityId', true);
      const key = Array.from(id).join(',');
      if (pending.has(key)) throw new Error('duplicate correlation ID');
      pending.set(key, { expectedTags: request.expectedTags.slice(), entityId: entityId.slice() });
    },
    getState() { return state; },
    close() {
      if (state === 'closed') return;
      state = 'closed';
      pending.clear();
      try { unsubscribe(); } finally { transport.close(); }
    }
  });
}
module.exports = Object.freeze({ create });
