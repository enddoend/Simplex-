const test = require('node:test');
const assert = require('node:assert/strict');
const chain = require('../../assets/js/protocol/smp-agent-message-chain.js');

test('accepts the expected sequential ID and exact previous hash', () => {
  const result = chain.validate(
    { messageId: 8n, previousHash: new Uint8Array([1, 2, 3]) },
    { nextMessageId: 8n, previousHash: new Uint8Array([1, 2, 3]) }
  );
  assert.equal(result.accepted, true);
  assert.equal(result.nextMessageId, 9n);
});

test('rejects a skipped, replayed or out-of-order agent message ID', () => {
  const expected = { nextMessageId: 8n, previousHash: new Uint8Array([1]) };
  assert.throws(() => chain.validate({ messageId: 7n, previousHash: new Uint8Array([1]) }, expected), /sequence mismatch/);
  assert.throws(() => chain.validate({ messageId: 9n, previousHash: new Uint8Array([1]) }, expected), /sequence mismatch/);
});

test('rejects a mismatched previous-message hash, including length mismatch', () => {
  const expected = { nextMessageId: 8n, previousHash: new Uint8Array([1, 2]) };
  assert.throws(() => chain.validate({ messageId: 8n, previousHash: new Uint8Array([1, 3]) }, expected), /hash mismatch/);
  assert.throws(() => chain.validate({ messageId: 8n, previousHash: new Uint8Array([1]) }, expected), /hash mismatch/);
});

test('does not mutate the supplied chain state and rejects exhausted IDs', () => {
  const expected = { nextMessageId: 8n, previousHash: new Uint8Array(0) };
  chain.validate({ messageId: 8n, previousHash: new Uint8Array(0) }, expected);
  assert.equal(expected.nextMessageId, 8n);
  assert.throws(() => chain.validate(
    { messageId: 0xffffffffffffffffn, previousHash: new Uint8Array(0) },
    { nextMessageId: 0xffffffffffffffffn, previousHash: new Uint8Array(0) }
  ), /exhausted/);
});
