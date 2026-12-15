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
  for (const payload of [bytes(), bytes(1, 1), bytes(1, 0, 1, 1), bytes(1, 1, 0x10)]) {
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

test('rejects unsupported command grammars rather than guessing', () => {
  assert.throws(() => codec.decode(decoded('NEW', bytes())), /not implemented/);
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
