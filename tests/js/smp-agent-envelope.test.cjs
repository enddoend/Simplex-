const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-agent-envelope.js');

const prefix = (type, payload = []) => new Uint8Array([0, 7, type.charCodeAt(0), ...payload]);

test('round-trips the versioned M envelope around opaque ratchet ciphertext', () => {
  const encrypted = new Uint8Array([1, 2, 3, 255]);
  const encoded = codec.encodeMessageEnvelope(encrypted);
  assert.deepEqual(Array.from(encoded.slice(0, 3)), [0, 7, 77]);
  const parsed = codec.parse(encoded);
  assert.equal(parsed.version, 7);
  assert.equal(parsed.type, 'message');
  assert.deepEqual(parsed.encryptedRatchetMessage, encrypted);
});

test('parses invitation length as network-order Word16 and preserves opaque connection info', () => {
  const link = new TextEncoder().encode('simplex://connect/example');
  const payload = [0, link.length, ...link, 9, 8, 7];
  const parsed = codec.parse(prefix('I', payload));
  assert.equal(parsed.connectionLink, 'simplex://connect/example');
  assert.deepEqual(Array.from(parsed.connectionInfo), [9, 8, 7]);
});

test('rejects truncated and malformed invitation links', () => {
  assert.throws(() => codec.parse(prefix('I', [0, 8, 65])), /length is invalid/);
  const invalid = new TextEncoder().encode('javascript:alert(1)');
  assert.throws(() => codec.parse(prefix('I', [0, invalid.length, ...invalid])), /unsupported scheme/);
  assert.throws(() => codec.parse(prefix('I', [0, 1, 255])), /UTF-8/);
});

test('parses confirmation envelope flags without decrypting ratchet data', () => {
  const noPq = codec.parse(prefix('C', [0x30, 44]));
  assert.equal(noPq.pqEnabled, false);
  assert.deepEqual(Array.from(noPq.encryptedConnectionInfo), [44]);
  const pq = codec.parse(prefix('C', [0x31, 10, 11, 12, 99]));
  assert.equal(pq.pqEnabled, true);
  assert.deepEqual(Array.from(pq.ratchetParameters), [10, 11, 12]);
  assert.deepEqual(Array.from(pq.encryptedConnectionInfo), [99]);
});

test('parses ratchet-key payload as opaque binary and rejects empty payload', () => {
  assert.deepEqual(Array.from(codec.parse(prefix('R', [4, 5])).ratchetParametersAndInfo), [4, 5]);
  assert.throws(() => codec.parse(prefix('R')), /missing ratchet parameters/);
});

test('rejects unsupported versions, types and oversized frames', () => {
  assert.throws(() => codec.parse(new Uint8Array([0, 8, 77, 1])), /Unsupported/);
  assert.throws(() => codec.parse(prefix('Z', [1])), /Unknown/);
  assert.throws(() => codec.parse(prefix('M'), { maxBytes: 2 }), /size/);
});
