const test = require('node:test');
const assert = require('node:assert/strict');
const builder = require('../../assets/js/protocol/smp-command-builder.js');

test('builds PING, SUB and GET command bytes', () => {
  for (const [actual, expected] of [[builder.ping(),'PING'],[builder.subscribe(),'SUB'],[builder.get(),'GET']]) {
    assert.deepEqual(actual, new TextEncoder().encode(expected));
  }
});
test('builds ACK with length-prefixed 24-byte message ID', () => {
  const id = Uint8Array.from({ length: 24 }, (_, i) => i);
  const result = builder.acknowledge(id);
  assert.deepEqual(result.slice(0, 4), new TextEncoder().encode('ACK '));
  assert.equal(result[4], 24);
  assert.deepEqual(result.slice(5), id);
});
test('builds SEND with explicit notification flag and opaque body', () => {
  const body = new Uint8Array([9, 8, 7]);
  assert.deepEqual(builder.send(body), new Uint8Array([...new TextEncoder().encode('SEND F '), 9, 8, 7]));
  assert.deepEqual(builder.send(body, true), new Uint8Array([...new TextEncoder().encode('SEND T '), 9, 8, 7]));
  body.fill(0);
  assert.equal(builder.send(new Uint8Array([9]))[7], 9);
});
test('validates message IDs and encrypted message bounds', () => {
  assert.throws(() => builder.acknowledge(new Uint8Array(23)), /24 bytes/);
  assert.throws(() => builder.send(new Uint8Array(0)), /1 to 16048/);
  assert.throws(() => builder.send(new Uint8Array(16049)), /1 to 16048/);
  assert.throws(() => builder.send('bad'), /binary data/);
});
