const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-command-argument-codec.js');

const bytes = (...values) => new Uint8Array(values);
const decoded = (tag, payload = bytes()) => ({ tag, payload });

test('accepts exact empty argument forms for currently implemented SMP commands', () => {
  for (const tag of ['PING', 'SUB', 'GET', 'OFF', 'DEL', 'QUE', 'LDEL', 'NDEL']) {
    const result = codec.decode(decoded(tag));
    assert.equal(result.tag, tag);
    assert.deepEqual(result.arguments, {});
    assert.equal(Object.isFrozen(result.arguments), true);
  }
});

test('rejects unexpected argument bytes on no-argument commands', () => {
  for (const tag of ['PING', 'SUB', 'GET', 'OFF', 'DEL', 'QUE', 'LDEL', 'NDEL']) {
    assert.throws(() => codec.decode(decoded(tag, bytes(0x41))), /does not accept command arguments/);
  }
});

test('decodes ACK message ID using SMP shortString length prefix', () => {
  const result = codec.decode(decoded('ACK', bytes(3, 0x10, 0x20, 0x30)));
  assert.deepEqual(result.arguments.messageId, bytes(0x10, 0x20, 0x30));
  assert.equal(Object.isFrozen(result.arguments), true);
});

test('rejects empty, truncated and trailing ACK message IDs', () => {
  assert.throws(() => codec.decode(decoded('ACK', bytes(0))), /requires a length-prefixed/);
  assert.throws(() => codec.decode(decoded('ACK', bytes(3, 1, 2))), /truncated/);
  assert.throws(() => codec.decode(decoded('ACK', bytes(1, 1, 2))), /truncated/);
  assert.throws(() => codec.decode(decoded('ACK', bytes())), /requires a length-prefixed/);
});

test('decodes RKEY as a counted non-empty list of public-key shortStrings', () => {
  const result = codec.decode(decoded('RKEY', bytes(2, 2, 0x10, 0x20, 1, 0x30)));
  assert.deepEqual(result.arguments.publicKeys, [bytes(0x10, 0x20), bytes(0x30)]);
  assert.equal(Object.isFrozen(result.arguments.publicKeys), true);
  for (const payload of [bytes(), bytes(0), bytes(1), bytes(1, 0), bytes(1, 2, 0x10), bytes(1, 1, 0x10, 0xff)]) {
    assert.throws(() => codec.decode(decoded('RKEY', payload)));
  }
});

test('decodes NKEY as exactly two non-empty public-key shortStrings', () => {
  const result = codec.decode(decoded('NKEY', bytes(2, 0x10, 0x20, 1, 0x30)));
  assert.deepEqual(result.arguments.notifierPublicKey, bytes(0x10, 0x20));
  assert.deepEqual(result.arguments.recipientDhPublicKey, bytes(0x30));
  for (const payload of [bytes(), bytes(1, 1), bytes(0, 1, 1), bytes(1, 1, 0x10)]) {
    assert.throws(() => codec.decode(decoded('NKEY', payload)));
  }
});

test('decodes KEY and SKEY public keys as one non-empty shortString', () => {
  for (const tag of ['KEY', 'SKEY']) {
    const result = codec.decode(decoded(tag, bytes(3, 0x10, 0x20, 0x30)));
    assert.deepEqual(result.arguments.publicKey, bytes(0x10, 0x20, 0x30));
    assert.throws(() => codec.decode(decoded(tag, bytes(0))), /length-prefixed public key/);
    assert.throws(() => codec.decode(decoded(tag, bytes(2, 1))), /invalid or truncated/);
    assert.throws(() => codec.decode(decoded(tag, bytes(1, 1, 2))), /invalid or truncated/);
  }
});

test('decodes SMP SEND notification flag and encrypted message bytes', () => {
  const encrypted = bytes(0x01, 0x02, 0x03, 0x04);
  const result = codec.decode(decoded('SEND', bytes(0x54, 0x20, ...encrypted)));
  assert.equal(result.arguments.notification, true);
  assert.deepEqual(result.arguments.encryptedMessage, encrypted);
  const noNotification = codec.decode(decoded('SEND', bytes(0x46, 0x20, 0xaa)));
  assert.equal(noNotification.arguments.notification, false);
  assert.deepEqual(noNotification.arguments.encryptedMessage, bytes(0xaa));
});

test('rejects malformed SMP SEND flag, separator, empty body and oversized body', () => {
  assert.throws(() => codec.decode(decoded('SEND', bytes())), /notification flag/);
  assert.throws(() => codec.decode(decoded('SEND', bytes(0x58, 0x20, 1))), /must be T or F/);
  assert.throws(() => codec.decode(decoded('SEND', bytes(0x54, 0x09, 1))), /ASCII space/);
  assert.throws(() => codec.decode(decoded('SEND', bytes(0x54, 0x20))), /notification flag/);
  assert.throws(() => codec.decode(decoded('SEND', new Uint8Array(16051).fill(0x01))), /must be T or F/);
  const tooLarge = new Uint8Array(16051);
  tooLarge[0] = 0x54; tooLarge[1] = 0x20;
  assert.throws(() => codec.decode(decoded('SEND', tooLarge)), /16,048-byte protocol limit/);
});

test('unsupported command grammars remain rejected rather than guessed', () => {
  assert.throws(() => codec.decode(decoded('LET', bytes())), /not implemented/);
});

test('rejects malformed decoded records and accessor-backed fields', () => {
  assert.throws(() => codec.decode({ tag: 'PING' }), /own data fields/);
  let invoked = false;
  const input = { payload: bytes() };
  Object.defineProperty(input, 'tag', {
    get() { invoked = true; throw new Error('must not run'); }
  });
  assert.throws(() => codec.decode(input), /own data fields/);
  assert.equal(invoked, false);
  assert.throws(() => codec.decode(new Date()), /plain object/);
});

const concat = (...parts) => {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
const short = (...value) => bytes(value.length, ...value);
const large = (...value) => bytes((value.length >>> 8) & 255, value.length & 255, ...value);

test('decodes minimal SMP NEW with explicit absent optional fields', () => {
  const payload = concat(short(0x11, 0x12), short(0x21, 0x22), bytes(0x30, 0x53, 0x30, 0x30));
  const result = codec.decode(decoded('NEW', payload));
  assert.deepEqual(result.arguments.recipientAuthPublicKey, bytes(0x11, 0x12));
  assert.deepEqual(result.arguments.recipientDhPublicKey, bytes(0x21, 0x22));
  assert.equal(result.arguments.basicAuth, null);
  assert.equal(result.arguments.subscribeMode, 'subscribe');
  assert.equal(result.arguments.queueRequest, null);
  assert.equal(result.arguments.notificationCredentials, null);
});

test('decodes SMP NEW optional password, contact link data and notification keys', () => {
  const payload = concat(
    short(1), short(2), bytes(0x31), short(0x70), bytes(0x43),
    bytes(0x31, 0x43, 0x31), short(0x71), short(0x72),
    large(0xaa, 0xbb), large(0xcc),
    bytes(0x31), short(0x81), short(0x82)
  );
  const result = codec.decode(decoded('NEW', payload));
  assert.deepEqual(result.arguments.basicAuth, bytes(0x70));
  assert.equal(result.arguments.subscribeMode, 'create-only');
  assert.equal(result.arguments.queueRequest.mode, 'contact');
  assert.deepEqual(result.arguments.queueRequest.linkId, bytes(0x71));
  assert.deepEqual(result.arguments.queueRequest.senderId, bytes(0x72));
  assert.deepEqual(result.arguments.queueRequest.encryptedFixedData, bytes(0xaa, 0xbb));
  assert.deepEqual(result.arguments.queueRequest.encryptedUserData, bytes(0xcc));
  assert.deepEqual(result.arguments.notificationCredentials.notifierPublicKey, bytes(0x81));
  assert.deepEqual(result.arguments.notificationCredentials.recipientDhPublicKey, bytes(0x82));
});

test('decodes SMP NEW messaging link data without a contact link ID', () => {
  const payload = concat(
    short(1), short(2), bytes(0x30, 0x53, 0x31, 0x4d, 0x31),
    short(0x44), large(0x55), large(0x66), bytes(0x30)
  );
  const result = codec.decode(decoded('NEW', payload));
  assert.equal(result.arguments.queueRequest.mode, 'messaging');
  assert.equal(result.arguments.queueRequest.linkId, null);
  assert.deepEqual(result.arguments.queueRequest.senderId, bytes(0x44));
});

test('rejects malformed or truncated SMP NEW option flags and payloads', () => {
  const valid = concat(short(1), short(2), bytes(0x30, 0x53, 0x30, 0x30));
  for (const payload of [
    bytes(), valid.slice(0, 3), concat(short(1), short(2), bytes(0x32, 0x53, 0x30, 0x30)),
    concat(short(1), short(2), bytes(0x30, 0x58, 0x30, 0x30)),
    concat(short(1), short(2), bytes(0x30, 0x53, 0x32, 0x30)),
    concat(short(1), short(2), bytes(0x30, 0x53, 0x30, 0x32)),
    concat(valid, bytes(0xff))
  ]) assert.throws(() => codec.decode(decoded('NEW', payload)));
});

test('decodes SMP LSET link ID and two Word16-length encrypted data fields', () => {
  const payload = concat(short(0x10, 0x11), large(0xaa, 0xbb), large(0xcc));
  const result = codec.decode(decoded('LSET', payload));
  assert.deepEqual(result.arguments.linkId, bytes(0x10, 0x11));
  assert.deepEqual(result.arguments.encryptedFixedData, bytes(0xaa, 0xbb));
  assert.deepEqual(result.arguments.encryptedUserData, bytes(0xcc));
});

test('rejects truncated and trailing SMP LSET data', () => {
  assert.throws(() => codec.decode(decoded('LSET', bytes(1, 0x10, 0, 2, 0xaa))), /truncated/);
  assert.throws(() => codec.decode(decoded('LSET', concat(short(1), large(2), large(3), bytes(0xff)))), /trailing bytes/);
});
