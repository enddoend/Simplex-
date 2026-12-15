const test = require('node:test');
const assert = require('node:assert/strict');
const chain = require('../../assets/js/protocol/smp-agent-message-chain.js');
const codec = require('../../assets/js/protocol/smp-agent-message-codec.js');

test('accepts the expected sequential ID and exact previous hash', () => {
  const result = chain.validate(
    { messageId: 8n, previousHash: new Uint8Array(32).fill(1) },
    { nextMessageId: 8n, previousHash: new Uint8Array(32).fill(1) }
  );
  assert.equal(result.accepted, true);
  assert.equal(result.nextMessageId, 9n);
});

test('rejects a skipped, replayed or out-of-order agent message ID', () => {
  const expected = { nextMessageId: 8n, previousHash: new Uint8Array(32).fill(1) };
  assert.throws(() => chain.validate({ messageId: 7n, previousHash: new Uint8Array(32).fill(1) }, expected), /sequence mismatch/);
  assert.throws(() => chain.validate({ messageId: 9n, previousHash: new Uint8Array(32).fill(1) }, expected), /sequence mismatch/);
});

test('rejects a mismatched previous-message hash, including length mismatch', () => {
  const expected = { nextMessageId: 8n, previousHash: new Uint8Array(32).fill(1) };
  assert.throws(() => chain.validate({ messageId: 8n, previousHash: new Uint8Array(32).fill(2) }, expected), /hash mismatch/);
  assert.throws(() => chain.validate({ messageId: 8n, previousHash: new Uint8Array(0) }, expected), /hash mismatch/);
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

test('computes SHA-256 over the exact serialized agent message bytes', async () => {
  const { webcrypto } = require('node:crypto');
  const digest = await chain.hashSerializedMessage(new TextEncoder().encode('abc'), webcrypto);
  assert.equal(Buffer.from(digest).toString('hex'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('validates the chain and returns the hash for the next previousHash field', async () => {
  const { webcrypto } = require('node:crypto');
  const previousHash = new Uint8Array(32).fill(9);
  const serializedMessage = codec.encodeHeader(8n, previousHash, new Uint8Array([0x48]));
  const currentHash = await chain.hashSerializedMessage(serializedMessage, webcrypto);
  const result = await chain.validateAndHash(
    { messageId: 8n, previousHash, serializedMessage },
    { nextMessageId: 8n, previousHash },
    webcrypto
  );
  assert.equal(result.nextMessageId, 9n);
  assert.deepEqual(result.previousHash, currentHash);
  assert.equal(result.hashAlgorithm, 'SHA-256');
});

test('fails closed when Web Crypto SHA-256 is unavailable', async () => {
  await assert.rejects(
    chain.hashSerializedMessage(new Uint8Array([1]), {}),
    /Web Crypto SHA-256 is required/
  );
});

test('rejects malformed hash lengths outside the protocol SHA-256 size', () => {
  assert.throws(() => chain.validate(
    { messageId: 8n, previousHash: new Uint8Array([1, 2]) },
    { nextMessageId: 8n, previousHash: new Uint8Array([1, 2]) }
  ), /32 bytes/);
});

test('validateAndHash rejects serialized bytes that do not match the parsed header', async () => {
  const { webcrypto } = require('node:crypto');
  await assert.rejects(chain.validateAndHash(
    { messageId: 8n, previousHash: new Uint8Array(32).fill(9), serializedMessage: codec.encodeHeader(8n, new Uint8Array(32).fill(7), new Uint8Array([0x48])) },
    { nextMessageId: 8n, previousHash: new Uint8Array(32).fill(9) },
    webcrypto
  ), /does not match its parsed header/);
});
