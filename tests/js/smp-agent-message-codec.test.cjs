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


function encodeReceiptList(receipts) {
  const parts = [new Uint8Array([receipts.length])];
  for (const receipt of receipts) {
    const id = new Uint8Array(8);
    let n = receipt.agentMessageId;
    for (let i = 7; i >= 0; i -= 1) { id[i] = Number(n & 255n); n >>= 8n; }
    const hash = receipt.messageHash;
    const info = receipt.receiptInfo;
    parts.push(id, new Uint8Array([hash.length]), hash,
      new Uint8Array([info.length >> 8, info.length & 255]), info);
  }
  return Buffer.concat(parts.map(part => Buffer.from(part)));
}

test('parses A_RCVD delivery receipts using the SimpleX Agent Protocol v4 wire layout', () => {
  const payload = encodeReceiptList([
    { agentMessageId: 7n, messageHash: new Uint8Array(32).fill(1), receiptInfo: new Uint8Array([9, 8]) },
    { agentMessageId: 0x0102030405060708n, messageHash: new Uint8Array(32).fill(2), receiptInfo: new Uint8Array(0) }
  ]);
  const parsed = codec.parse(codec.encodeHeader(99n, new Uint8Array([7]), Buffer.concat([Buffer.from('V'), payload])));
  assert.equal(parsed.type, 'delivery_receipts');
  assert.equal(parsed.receipts.length, 2);
  assert.equal(parsed.receipts[0].agentMessageId, 7n);
  assert.deepEqual(parsed.receipts[0].messageHash, new Uint8Array(32).fill(1));
  assert.deepEqual(parsed.receipts[0].receiptInfo, new Uint8Array([9, 8]));
  assert.equal(parsed.receipts[1].agentMessageId, 0x0102030405060708n);
});

test('rejects empty, truncated, duplicate and trailing A_RCVD receipt data', () => {
  assert.throws(() => codec.parseDeliveryReceipts(new Uint8Array([0])), /at least one/);
  assert.throws(() => codec.parseDeliveryReceipts(new Uint8Array([1, 0, 0])), /header is truncated/);
  const truncatedInfo = Buffer.concat([Buffer.from([1]), Buffer.alloc(8), Buffer.from([32]), Buffer.alloc(32), Buffer.from([0])]);
  assert.throws(() => codec.parseDeliveryReceipts(truncatedInfo), /receipt-info length is truncated/);
  const shortHash = encodeReceiptList([{ agentMessageId: 1n, messageHash: new Uint8Array([1]), receiptInfo: new Uint8Array(0) }]);
  assert.throws(() => codec.parseDeliveryReceipts(shortHash), /exactly 32 bytes/);
  const duplicate = encodeReceiptList([
    { agentMessageId: 5n, messageHash: new Uint8Array(32).fill(1), receiptInfo: new Uint8Array(0) },
    { agentMessageId: 5n, messageHash: new Uint8Array(32).fill(2), receiptInfo: new Uint8Array(0) }
  ]);
  assert.throws(() => codec.parseDeliveryReceipts(duplicate), /duplicate/);
  const valid = encodeReceiptList([{ agentMessageId: 1n, messageHash: new Uint8Array(32).fill(1), receiptInfo: new Uint8Array(0) }]);
  assert.throws(() => codec.parseDeliveryReceipts(Buffer.concat([Buffer.from(valid), Buffer.from([0])])), /trailing/);
});

test('rejects malformed A_RCVD nested inside a valid agent message', () => {
  assert.throws(() => codec.parse(codec.encodeHeader(2n, new Uint8Array(0), new Uint8Array([0x56, 0])), /at least one/));
});
