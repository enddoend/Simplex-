const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-transport-block-codec.js');

test('encodes and decodes a single SMP transmission in a fixed 16 KiB block', () => {
  const original = new Uint8Array([0x50, 0x49, 0x4e, 0x47]);
  const block = codec.encodeTransportBlock([original]);
  assert.equal(block.byteLength, 16384);
  assert.deepEqual(Array.from(codec.decodeTransportBlock(block)[0]), Array.from(original));
  assert.equal(block[9], 0x23);
});

test('round-trips multiple transmissions and preserves their order', () => {
  const frames = [
    new Uint8Array([1, 2]),
    new Uint8Array([3, 4, 5]),
    new Uint8Array([6])
  ];
  const decoded = codec.decodeTransportBlock(codec.encodeTransportBlock(frames));
  assert.equal(decoded.length, 3);
  decoded.forEach((frame, index) => assert.deepEqual(Array.from(frame), Array.from(frames[index])));
});

test('returns defensive copies of decoded transmission bytes', () => {
  const block = codec.encodeTransportBlock([new Uint8Array([7, 8])]);
  const decoded = codec.decodeTransportBlock(block);
  block.fill(0);
  assert.deepEqual(Array.from(decoded[0]), [7, 8]);
});

test('rejects blocks that do not have the exact protocol block size', () => {
  assert.throws(() => codec.decodeTransportBlock(new Uint8Array(16383)), /exactly 16384/);
  assert.throws(() => codec.decodeTransportBlock(new Uint8Array(16385)), /exactly 16384/);
});

test('rejects invalid declared payload lengths and missing transmissions', () => {
  const block = new Uint8Array(16384);
  block.fill(0x23);
  block[0] = 0;
  block[1] = 1;
  block[2] = 1;
  assert.throws(() => codec.decodeTransportBlock(block), /payload length is invalid/);

  block[1] = 2;
  block[2] = 0;
  assert.throws(() => codec.decodeTransportBlock(block), /at least one transmission/);
});

test('rejects truncated, empty, and overrun transmission records', () => {
  const block = codec.encodeTransportBlock([new Uint8Array([1])]);
  const malformed = block.slice();
  malformed[4] = 0;
  malformed[5] = 0;
  assert.throws(() => codec.decodeTransportBlock(malformed), /empty or exceeds/);

  const truncated = block.slice();
  truncated[1] = 2;
  truncated.fill(0x23, 4);
  assert.throws(() => codec.decodeTransportBlock(truncated), /length is truncated/);
});

test('rejects non-padding bytes after the declared transport payload', () => {
  const block = codec.encodeTransportBlock([new Uint8Array([1])]);
  block[16383] = 0;
  assert.throws(() => codec.decodeTransportBlock(block), /padding is invalid/);
});

test('rejects unparsed trailing bytes inside the declared payload', () => {
  const block = codec.encodeTransportBlock([new Uint8Array([1])]);
  block[1] += 1;
  block[16383] = 0x23;
  assert.throws(() => codec.decodeTransportBlock(block), /trailing unparsed/);
});

test('rejects empty lists, oversized transmission counts, and non-byte inputs', () => {
  assert.throws(() => codec.encodeTransportBlock([]), /1 to 255/);
  assert.throws(() => codec.encodeTransportBlock([new Uint8Array(0)]), /between 1 and 65535/);
  assert.throws(() => codec.encodeTransportBlock(['PING']), /Uint8Array/);
  assert.throws(() => codec.decodeTransportBlock(new ArrayBuffer(16384)), /Uint8Array/);
});

test('enforces the fixed transport block capacity', () => {
  const tooLarge = new Uint8Array(codec.MAX_PAYLOAD_BYTES - 2);
  assert.throws(() => codec.encodeTransportBlock([tooLarge]), /exceed the 16384-byte/);
});
