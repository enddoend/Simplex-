const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-block-codec.js');

test('encodes a single transmission into a fixed-size padded SMP block', () => {
  const block = codec.encode([new Uint8Array([80, 73, 78, 71])]);
  assert.equal(block.byteLength, 16384);
  const view = new DataView(block.buffer);
  assert.equal(view.getUint16(0, false), 7);
  assert.deepEqual(Array.from(block.slice(2, 9)), [1, 0, 4, 80, 73, 78, 71]);
  assert.equal(block[9], 0x23);
});

test('round-trips multiple transmissions without changing bytes', () => {
  const frames = [new Uint8Array([1, 2]), new Uint8Array([3, 4, 5]), new Uint8Array([255])];
  const decoded = codec.decode(codec.encode(frames));
  assert.equal(decoded.length, 3);
  decoded.forEach((frame, index) => assert.deepEqual(frame, frames[index]));
});

test('copies source bytes during encoding and returns independent decoded frames', () => {
  const source = new Uint8Array([7, 8]);
  const block = codec.encode([source]);
  source[0] = 0;
  const decoded = codec.decode(block);
  block[5] = 99;
  assert.deepEqual(Array.from(decoded[0]), [7, 8]);
});

test('rejects an invalid number of transmissions and invalid frame values', () => {
  assert.throws(() => codec.encode([]), RangeError);
  assert.throws(() => codec.encode(new Array(256).fill(new Uint8Array([1]))), RangeError);
  assert.throws(() => codec.encode(['plaintext']), TypeError);
  assert.throws(() => codec.encode([new Uint8Array(0)]), RangeError);
});

test('rejects blocks with an incorrect fixed size or padded length', () => {
  assert.throws(() => codec.decode(new Uint8Array(10)), /exactly 16384/);
  const invalidLength = new Uint8Array(16384);
  new DataView(invalidLength.buffer).setUint16(0, 0, false);
  assert.throws(() => codec.decode(invalidLength), /invalid padded length/);
});

test('rejects invalid padding and trailing unparsed bytes', () => {
  const badPadding = codec.encode([new Uint8Array([1])]);
  badPadding[10] = 0;
  assert.throws(() => codec.decode(badPadding), /invalid padding/);

  const trailing = new Uint8Array(16384);
  const view = new DataView(trailing.buffer);
  view.setUint16(0, 6, false);
  trailing.set([1, 0, 1, 65, 66, 67], 2);
  trailing.fill(0x23, 8);
  assert.throws(() => codec.decode(trailing), /trailing unparsed/);
});

test('rejects truncated and empty transmission entries', () => {
  const truncated = new Uint8Array(16384);
  new DataView(truncated.buffer).setUint16(0, 3, false);
  truncated.set([1, 0, 5], 2);
  truncated.fill(0x23, 5);
  assert.throws(() => codec.decode(truncated), /empty, truncated/);

  const empty = new Uint8Array(16384);
  new DataView(empty.buffer).setUint16(0, 3, false);
  empty.set([1, 0, 0], 2);
  empty.fill(0x23, 5);
  assert.throws(() => codec.decode(empty), /empty, truncated/);
});

test('rejects a declared transmission count that cannot fit in the block body', () => {
  const block = new Uint8Array(16384);
  new DataView(block.buffer).setUint16(0, 1, false);
  block[2] = 2;
  block.fill(0x23, 3);
  assert.throws(() => codec.decode(block), /length is truncated/);
});
