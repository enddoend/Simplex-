const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-pqdr-header-codec.js');

const dh = new Uint8Array([0x30, 0x42, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6f, 0x03, 0x39, 0x00, ...new Uint8Array(56).fill(0x44)]);
const kemKey = new Uint8Array(codec.SNTRUP761_PUBLIC_KEY_BYTES).fill(0x51);
const kemCiphertext = new Uint8Array(codec.SNTRUP761_CIPHERTEXT_BYTES).fill(0x62);

test('round-trips the no-KEM PQDR header with unsigned counters', () => {
  const input = { maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 7 };
  const parsed = codec.parse(codec.encode(input));
  assert.equal(parsed.maxVersion, 3);
  assert.deepEqual(parsed.dhPublicKey, dh);
  assert.equal(parsed.kem, 'none');
  assert.equal(parsed.prevMsgCount, 0);
  assert.equal(parsed.msgCount, 7);
});

test('round-trips proposed and accepted SNTRUP761 KEM states', () => {
  const proposed = codec.parse(codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.PROPOSED,
    kemEncapsulationKey: kemKey, prevMsgCount: 2, msgCount: 9
  }));
  assert.equal(proposed.kem, 'proposed');
  assert.equal(proposed.kemEncapsulationKey.length, 1158);
  const accepted = codec.parse(codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.ACCEPTED,
    kemCiphertext, kemEncapsulationKey: kemKey, prevMsgCount: 9, msgCount: 1
  }));
  assert.equal(accepted.kem, 'accepted');
  assert.equal(accepted.kemCiphertext.length, 1039);
  assert.equal(accepted.kemEncapsulationKey.length, 1158);
});

test('round-trips fixed-size 88-byte legacy and 2310-byte PQ padded headers', () => {
  const legacy = codec.encodePadded({
    maxVersion: 2, dhPublicKey: dh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 1
  }, 'legacy');
  assert.equal(legacy.length, 88);
  assert.equal(codec.parsePadded(legacy, 'legacy').msgCount, 1);
  const pq = codec.encodePadded({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.PROPOSED,
    kemEncapsulationKey: kemKey, prevMsgCount: 1, msgCount: 2
  }, 'pq');
  assert.equal(pq.length, 2310);
  assert.equal(codec.parsePadded(pq, 'pq').kem, 'proposed');
});

test('rejects wrong SNTRUP761 key and ciphertext lengths', () => {
  assert.throws(() => codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.PROPOSED,
    kemEncapsulationKey: new Uint8Array(1157), prevMsgCount: 0, msgCount: 0
  }), /exactly 1158 bytes/);
  assert.throws(() => codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.ACCEPTED,
    kemCiphertext: new Uint8Array(1038), kemEncapsulationKey: kemKey,
    prevMsgCount: 0, msgCount: 0
  }), /exactly 1039 bytes/);
});

test('rejects truncated, unknown, trailing and malformed header fields', () => {
  assert.throws(() => codec.parse(new Uint8Array([0, 3, 56])), /too short|truncated/);
  assert.throws(() => codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: 'unknown', prevMsgCount: 0, msgCount: 0
  }), /Unsupported PQDR KEM/);
  const valid = codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 0
  });
  assert.throws(() => codec.parse(Buffer.concat([Buffer.from(valid), Buffer.from([0])])), /trailing bytes/);
  const invalidPadding = codec.encodePadded({
    maxVersion: 2, dhPublicKey: dh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 0
  }, 'legacy');
  invalidPadding[invalidPadding.length - 1] = 0;
  assert.throws(() => codec.parsePadded(invalidPadding, 'legacy'), /padding/);
});

test('rejects raw or malformed X448 keys instead of accepting non-X.509 bytes', () => {
  const rawDh = new Uint8Array(56).fill(0x44);
  assert.throws(() => codec.encode({ maxVersion: 3, dhPublicKey: rawDh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 0 }), /68-byte X448 X.509/);
  const malformed = new Uint8Array(dh); malformed[0] = 0x31;
  assert.throws(() => codec.encode({ maxVersion: 3, dhPublicKey: malformed, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 0 }), /68-byte X448 X.509/);
});


test('matches the documented SimpleX no-KEM wire layout independently of the parser', () => {
  const expected = new Uint8Array(80);
  expected.set([0x00, 0x03, 0x44], 0);
  expected.set(dh, 3);
  expected[71] = 0x30;
  expected.set([0x00, 0x00, 0x00, 0x02], 72);
  expected.set([0x01, 0x02, 0x03, 0x04], 76);
  const encoded = codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.NONE,
    prevMsgCount: 2, msgCount: 0x01020304
  });
  assert.deepEqual(encoded, expected);
  assert.equal(codec.parse(expected).msgCount, 0x01020304);
});

test('matches the documented proposed-KEM marker and Word16 key length', () => {
  const encoded = codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.PROPOSED,
    kemEncapsulationKey: kemKey, prevMsgCount: 0, msgCount: 1
  });
  assert.deepEqual([...encoded.slice(71, 75)], [0x31, 0x50, 0x04, 0x86]);
  assert.deepEqual([...encoded.slice(-8)], [0, 0, 0, 0, 0, 0, 0, 1]);
});

test('rejects counter overflow and invalid fixed block modes', () => {
  assert.throws(() => codec.encode({
    maxVersion: 3, dhPublicKey: dh, kem: codec.KEM.NONE,
    prevMsgCount: 0x100000000, msgCount: 0
  }), /unsigned 32-bit/);
  assert.throws(() => codec.encodePadded({
    maxVersion: 2, dhPublicKey: dh, kem: codec.KEM.NONE, prevMsgCount: 0, msgCount: 0
  }, 'other'), /mode/);
});

test('rejects oversized plaintext headers before parsing their contents', () => {
  const oversized = new Uint8Array(codec.MAX_PLAINTEXT_HEADER_BYTES + 1);
  assert.throws(() => codec.parse(oversized), /exceeds the maximum supported wire size/);
});

test('accepts the maximum-size valid accepted-KEM plaintext header', () => {
  const encoded = codec.encode({
    maxVersion: 3,
    dhPublicKey: dh,
    kem: codec.KEM.ACCEPTED,
    kemCiphertext: new Uint8Array(codec.SNTRUP761_CIPHERTEXT_BYTES),
    kemEncapsulationKey: kemKey,
    prevMsgCount: 0,
    msgCount: 1
  });
  assert.equal(encoded.length, codec.MAX_PLAINTEXT_HEADER_BYTES);
  assert.equal(codec.parse(encoded).kem, codec.KEM.ACCEPTED);
});

test('rejects oversized padded headers before making a defensive copy', () => {
  const oversized = new Uint8Array(codec.PADDED_HEADER_BYTES.pq + 1);
  Object.defineProperty(oversized, 'slice', { value() { throw new Error('unexpected defensive copy'); } });
  assert.throws(() => codec.parsePadded(oversized, 'pq'), /exactly 2310 bytes/);
});


test('rejects accessor-backed PQDR header fields without executing getters', () => {
  let getterCalls = 0;
  const header = {
    dhPublicKey: dh,
    kem: codec.KEM.NONE,
    prevMsgCount: 0,
    msgCount: 1
  };
  Object.defineProperty(header, 'maxVersion', {
    enumerable: true,
    get() { getterCalls += 1; return 3; }
  });
  assert.throws(() => codec.encode(header), /own data property/);
  assert.equal(getterCalls, 0);
});

test('snapshots PQDR header values before encoding and ignores later mutations', () => {
  const header = {
    maxVersion: 3,
    dhPublicKey: dh,
    kem: codec.KEM.NONE,
    prevMsgCount: 0,
    msgCount: 1
  };
  const originalDh = new Uint8Array(dh);
  const encoded = codec.encode(header);
  header.maxVersion = 9;
  header.msgCount = 99;
  header.dhPublicKey = new Uint8Array(68);
  assert.equal(codec.parse(encoded).maxVersion, 3);
  assert.equal(codec.parse(encoded).msgCount, 1);
  assert.deepEqual(codec.parse(encoded).dhPublicKey, originalDh);
});

test('rejects accessor-backed KEM fields in padded legacy headers without executing getters', () => {
  let getterCalls = 0;
  const header = {
    maxVersion: 2,
    dhPublicKey: dh,
    prevMsgCount: 0,
    msgCount: 1
  };
  Object.defineProperty(header, 'kem', {
    enumerable: true,
    get() { getterCalls += 1; return codec.KEM.NONE; }
  });
  assert.throws(() => codec.encodePadded(header, 'legacy'), /own data property/);
  assert.equal(getterCalls, 0);
});
