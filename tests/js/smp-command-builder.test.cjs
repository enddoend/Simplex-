const test = require('node:test');
const assert = require('node:assert/strict');
const builder = require('../../assets/js/protocol/smp-command-builder.js');

test('builds the exact unsigned PING command bytes', () => {
  assert.deepEqual(builder.ping(), new TextEncoder().encode('PING'));
});
test('builds ACK with a length-prefixed 24-byte message ID', () => {
  const id = Uint8Array.from({ length: 24 }, (_, i) => i);
  const result = builder.acknowledge(id);
  assert.deepEqual(result.slice(0, 4), new TextEncoder().encode('ACK '));
  assert.equal(result[4], 24);
  assert.deepEqual(result.slice(5), id);
});
test('copies message ID and validates its length and type', () => {
  const id = new Uint8Array(24).fill(7);
  const result = builder.acknowledge(id);
  id.fill(0);
  assert.equal(result[5], 7);
  assert.throws(() => builder.acknowledge(new Uint8Array(23)), /24 bytes/);
  assert.throws(() => builder.acknowledge('bad'), /binary data/);
});
