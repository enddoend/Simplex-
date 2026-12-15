'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const processor = require('../../assets/js/protocol/smp-inbound-message-processor.js');

test('requires reviewed decrypt and validation implementation', () => {
  assert.throws(() => processor.create({}), /repository/);
  assert.throws(() => processor.create({
    repository: { commitInboundRatchetStep() {} },
    lockManager: { run() {} }
  }), /decryptor/);
});

test('passes persisted ciphertext to authenticated decryptor and commits result', async () => {
  const messageId = new Uint8Array(24).fill(7);
  let captured;
  const repository = {
    async commitInboundRatchetStep(contactId, lockManager, delivery, createStep) {
      assert.equal(contactId, 'creator-12');
      assert.equal(delivery.messageRecordId, 'msg-' + '07'.repeat(24));
      assert.equal(delivery.ledgerRecordId, 'ack-' + '07'.repeat(24));
      const step = await createStep({ counter: 4 }, {
        messageId: '07'.repeat(24),
        queueId: '11'.repeat(16),
        ciphertext: new Uint8Array([1, 2, 3])
      });
      captured = step;
      return { status: 'processed', step };
    }
  };
  const lockManager = { run: async (_key, callback) => callback() };
  const instance = processor.create({
    repository,
    lockManager,
    decryptAndValidate: async (input) => {
      assert.equal(input.contactId, 'creator-12');
      assert.equal(input.ratchetState.counter, 4);
      assert.deepEqual(Array.from(input.encryptedRouterBody), [1, 2, 3]);
      assert.equal(input.queueId, '11'.repeat(16));
      return { nextState: { counter: 5 }, message: { type: 'text', body: 'decrypted only in test stub' } };
    }
  });
  const result = await instance.process({ contactId: 'creator-12', messageId });
  assert.equal(result.status, 'processed');
  assert.deepEqual(captured.nextState, { counter: 5 });
  assert.equal(captured.message.type, 'text');
});

test('rejects invalid router message ID and missing contact', async () => {
  const instance = processor.create({
    repository: { commitInboundRatchetStep() {} },
    lockManager: { run() {} },
    decryptAndValidate: async () => ({ nextState: {}, message: {} })
  });
  await assert.rejects(instance.process({ contactId: 'x', messageId: new Uint8Array(23) }), /24-byte/);
  await assert.rejects(instance.process({ messageId: new Uint8Array(24) }), /contact ID/);
});
