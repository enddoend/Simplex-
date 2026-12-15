const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-agent-message-codec.js');

const bytes = (s) => new TextEncoder().encode(s);

test('round-trips an agent message header and user-message command', () => {
  const encoded = codec.encodeHeader(42n, new Uint8Array([1, 2, 3]), bytes('Mhello'));
  const parsed = codec.parse(encoded);
  assert.equal(parsed.messageId, 42n);
  assert.deepEqual(parsed.previousHash, new Uint8Array([1, 2, 3]));
  assert.equal(parsed.type, 'user_message');
  assert.deepEqual(parsed.payload, bytes('hello'));
});

test('parses an empty previous-message hash for the first message', () => {
  const parsed = codec.parse(codec.encodeHeader(1n, new Uint8Array(0), bytes('H')));
  assert.equal(parsed.messageId, 1n);
  assert.equal(parsed.previousHash.length, 0);
  assert.equal(parsed.type, 'hello');
});

test('parses EREADY as an exact unsigned 64-bit message ID', () => {
  const parsed = codec.parse(codec.encodeHeader(9n, bytes('hash'), new Uint8Array([0x45, 0, 0, 0, 0, 0, 0, 0, 7])));
  assert.equal(parsed.type, 'ratchet_ready');
  assert.equal(parsed.readyMessageId, 7n);
});

test('rejects invalid headers, truncated hashes and unknown commands', () => {
  assert.throws(() => codec.parse(bytes('bad')), /not an agentMessage/);
  assert.throws(() => codec.parse(new Uint8Array([0x4d, 0, 0, 0, 0, 0, 0, 0, 1, 5, 1])), /truncated/);
  assert.throws(() => codec.parse(codec.encodeHeader(1n, new Uint8Array(0), bytes('Z'))), /Unsupported/);
  assert.throws(() => codec.parse(codec.encodeHeader(1n, new Uint8Array(0), bytes('Hextra'))), /trailing/);
});

test('rejects IDs outside unsigned 64-bit range and invalid command payloads', () => {
  assert.throws(() => codec.encodeHeader(-1n, new Uint8Array(0), bytes('H')), /unsigned 64-bit/);
  assert.throws(() => codec.encodeHeader(1n, new Uint8Array(0), new Uint8Array(0)), /required/);
});

test('preserves the exact serialized bytes used by the upstream message hash', () => {
  const encoded = codec.encodeHeader(77n, new Uint8Array([4, 5]), bytes('Mpayload'));
  const parsed = codec.parse(encoded);
  assert.deepEqual(parsed.serializedMessage, encoded);
  assert.notEqual(parsed.serializedMessage, encoded);
});
