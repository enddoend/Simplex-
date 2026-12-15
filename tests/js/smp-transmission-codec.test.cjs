const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-transmission-codec.js');

const bytes = (text) => new TextEncoder().encode(text);

test('encodes the base SMP transmission envelope with empty authorization and entity ID', () => {
  const frame = codec.encode({
    authorization: new Uint8Array(0),
    correlationId: new Uint8Array(24).fill(7),
    entityId: new Uint8Array(0),
    command: bytes('PING')
  });
  assert.deepEqual(Array.from(frame.slice(0, 3)), [0, 24, 7]);
  assert.deepEqual(Array.from(frame.slice(-4)), [80, 73, 78, 71]);
  const decoded = codec.decode(frame);
  assert.equal(decoded.authorization.byteLength, 0);
  assert.equal(decoded.correlationId.byteLength, 24);
  assert.equal(decoded.entityId.byteLength, 0);
  assert.deepEqual(decoded.command, bytes('PING'));
});

test('round-trips authorization, correlation ID, entity ID and opaque command bytes', () => {
  const fields = {
    authorization: bytes('auth'),
    correlationId: new Uint8Array(24).map((_, i) => i),
    entityId: bytes('queue-id'),
    command: new Uint8Array([0, 255, 1, 2, 0, 128])
  };
  const decoded = codec.decode(codec.encode(fields));
  assert.deepEqual(decoded.authorization, fields.authorization);
  assert.deepEqual(decoded.correlationId, fields.correlationId);
  assert.deepEqual(decoded.entityId, fields.entityId);
  assert.deepEqual(decoded.command, fields.command);
  assert.equal(decoded.serviceSig, null);
});

test('supports the optional service signature only when explicitly selected', () => {
  const frame = codec.encode({
    authorization: bytes('authorization'),
    serviceSig: bytes('signature'),
    correlationId: new Uint8Array(24).fill(3),
    entityId: bytes('entity'),
    command: bytes('OK')
  }, { serviceAuth: true });
  assert.throws(() => codec.decode(frame));
  const decoded = codec.decode(frame, { serviceAuth: true });
  assert.deepEqual(decoded.serviceSig, bytes('signature'));
  assert.deepEqual(decoded.command, bytes('OK'));
});

test('accepts empty correlation ID for router notifications', () => {
  const frame = codec.encode({
    correlationId: new Uint8Array(0),
    command: bytes('MSG')
  });
  assert.equal(codec.decode(frame).correlationId.byteLength, 0);
});

test('rejects correlation IDs that are neither empty nor 24 bytes', () => {
  assert.throws(() => codec.encode({ correlationId: new Uint8Array(23), command: bytes('PING') }), /exactly 24/);
  const frame = codec.encode({ correlationId: new Uint8Array(24), command: bytes('PING') });
  frame[1] = 23;
  assert.throws(() => codec.decode(frame), /exactly 24/);
});

test('rejects empty commands and malformed field types', () => {
  assert.throws(() => codec.encode({ command: new Uint8Array(0) }), /must contain/);
  assert.throws(() => codec.encode({ command: 'PING' }), /binary data/);
  assert.throws(() => codec.decode(new Uint8Array([0, 0, 0])), /valid range/);
});

test('rejects truncated short strings and missing command bytes', () => {
  assert.throws(() => codec.decode(new Uint8Array([5, 65, 66, 0, 0])), /Authorization value is truncated/);
  assert.throws(() => codec.decode(new Uint8Array([0, 0, 0])), /valid range/);
});

test('rejects invalid service signature combinations', () => {
  assert.throws(() => codec.encode({
    authorization: new Uint8Array(0), serviceSig: bytes('sig'), command: bytes('OK')
  }), /only valid with non-empty authorization/);
  const frame = codec.encode({ command: bytes('OK') });
  assert.throws(() => codec.decode(frame, { serviceSig: true }), /only valid with non-empty authorization/);
});

test('rejects short strings longer than 255 bytes', () => {
  assert.throws(() => codec.encode({ authorization: new Uint8Array(256), command: bytes('OK') }), /255 bytes/);
});

test('copies all returned fields and preserves exact command tail bytes', () => {
  const source = bytes('queue');
  const frame = codec.encode({ entityId: source, correlationId: new Uint8Array(24), command: bytes('SEND ') });
  source[0] = 0;
  const decoded = codec.decode(frame);
  frame[2] = 0;
  assert.deepEqual(decoded.entityId, bytes('queue'));
  assert.deepEqual(decoded.command, bytes('SEND '));
});

test('rejects accessor-backed and inherited transmission fields without invoking getters', () => {
  let invoked = false;
  const fields = { command: bytes('PING') };
  Object.defineProperty(fields, 'authorization', {
    enumerable: true,
    get() { invoked = true; throw new Error('getter must not run'); }
  });
  assert.throws(() => codec.encode(fields), /accessor properties/);
  assert.equal(invoked, false);

  const inherited = Object.create({ command: bytes('PING') });
  assert.throws(() => codec.encode(inherited), /plain object/);
});

test('rejects accessor-backed service signature options without invoking getters', () => {
  let invoked = false;
  const options = {};
  Object.defineProperty(options, 'serviceSig', {
    get() { invoked = true; return true; }
  });
  assert.throws(() => codec.decode(codec.encode({ command: bytes('PING') }), options), /accessor properties/);
  assert.equal(invoked, false);
});

test('encodes the empty optional service-signature shortString for authenticated service sessions', () => {
  const frame = codec.encode({
    authorization: bytes('auth'),
    correlationId: new Uint8Array(24),
    entityId: bytes('service'),
    command: bytes('SUBS')
  }, { serviceAuth: true });
  const decoded = codec.decode(frame, { serviceAuth: true });
  assert.equal(decoded.serviceSig, null);
  assert.deepEqual(decoded.command, bytes('SUBS'));
});
