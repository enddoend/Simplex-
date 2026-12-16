'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const processor = require('../../assets/js/protocol/smp-inbound-message-processor.js');
const chain = require('../../assets/js/protocol/smp-agent-message-chain.js');
const eReadyValidator = require('../../assets/js/protocol/smp-eready-validator.js');
const codec = require('../../assets/js/protocol/smp-agent-message-codec.js');
const { webcrypto } = require('node:crypto');
const chainState = { nextMessageId: 0n, previousHash: new Uint8Array(0), hashAlgorithm: 'SHA-256' };
const agentMessage = codec.parse(new Uint8Array([0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x48]));
const agentMessageChain = { validateAndHash: (message, state) => chain.validateAndHash(message, state, webcrypto) };

test('requires reviewed decrypt and validation implementation', () => {
  assert.throws(() => processor.create({}), /repository/);
  assert.throws(() => processor.create({
    repository: { commitInboundRatchetStep() {} },
    lockManager: { run() {} },
    agentMessageChain,
    eReadyValidator
  }), /decryptor/);
});


test('blocks inbound decrypt and ratchet commit when membership is revoked', async () => {
  let committed = false;
  let decrypted = false;
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep() { committed = true; }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => ({ allowed: false }),
    decryptAndValidate: async () => { decrypted = true; }
  });
  await assert.rejects(instance.process({
    contactId: 'creator-12',
    messageId: new Uint8Array(24).fill(1)
  }), /membership is not authorized/);
  assert.equal(committed, false);
  assert.equal(decrypted, false);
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
      }, chainState);
      captured = step;
      return { status: 'processed', step };
    }
  };
  const lockManager = { run: async (_key, callback) => callback() };
  const instance = processor.create({
    repository,
    lockManager,
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async (input) => {
      assert.equal(input.contactId, 'creator-12');
      assert.equal(input.ratchetState.counter, 4);
      assert.deepEqual(Array.from(input.encryptedRouterBody), [1, 2, 3]);
      assert.equal(input.queueId, '11'.repeat(16));
      return { nextState: { counter: 5 }, message: { type: 'text', body: 'decrypted only in test stub' }, agentMessage };
    }
  });
  const result = await instance.process({ contactId: 'creator-12', messageId });
  assert.equal(result.status, 'processed');
  assert.deepEqual(captured.nextState, { counter: 5 });
  assert.equal(captured.message.type, 'text');
  assert.equal(captured.chainState.nextMessageId, 1n);
  assert.equal(captured.chainState.hashAlgorithm, 'SHA-256');
  assert.equal(captured.chainState.previousHash.byteLength, 32);
});

test('rejects invalid router message ID and missing contact', async () => {
  const instance = processor.create({
    repository: { commitInboundRatchetStep() {} },
    lockManager: { run() {} },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({ nextState: {}, message: {} })
  });
  await assert.rejects(instance.process({ contactId: 'x', messageId: new Uint8Array(23) }), /24-byte/);
  await assert.rejects(instance.process({ messageId: new Uint8Array(24) }), /contact ID/);
});


test('validates EREADY against pending sync state while retaining normal agent chain validation', async () => {
  const messageId = new Uint8Array(24).fill(8);
  const ready = codec.parse(codec.encodeHeader(0n, new Uint8Array(0), new Uint8Array([0x45, 0, 0, 0, 0, 0, 0, 0, 19])));
  let captured;
  const repository = {
    async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
      const step = await createStep({ ratchet: true }, {
        messageId: '08'.repeat(24), queueId: '22'.repeat(16), ciphertext: new Uint8Array([4, 5])
      }, chainState, {
        version: 1, ratchetSyncPending: true, lastDecryptedExternalMessageId: 19n
      });
      captured = step;
      return { status: 'processed' };
    }
  };
  const instance = processor.create({
    repository,
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({
      nextState: { ratchet: 'next' },
      message: { type: 'control', body: 'ratchet_ready' },
      agentMessage: ready
    })
  });
  const result = await instance.process({ contactId: 'contact-eready', messageId });
  assert.equal(result.status, 'processed');
  assert.equal(captured.ereadyCompletion.accepted, true);
  assert.equal(captured.ereadyCompletion.lastDecryptedExternalMessageId, 19n);
  assert.equal(captured.chainState.nextMessageId, 1n);
});

test('rejects EREADY when no pending synchronization exists', async () => {
  const messageId = new Uint8Array(24).fill(9);
  const ready = codec.parse(codec.encodeHeader(0n, new Uint8Array(0), new Uint8Array([0x45, 0, 0, 0, 0, 0, 0, 0, 19])));
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
        return createStep({}, {
          messageId: '09'.repeat(24), queueId: '33'.repeat(16), ciphertext: new Uint8Array([1])
        }, chainState, null);
      }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({
      nextState: {}, message: { type: 'control' }, agentMessage: ready
    })
  });
  await assert.rejects(instance.process({ contactId: 'contact-no-sync', messageId }), /only valid while/);
});


test('routes authenticated A_RCVD receipts through the receipt processor under the existing contact lock', async () => {
  const messageId = new Uint8Array(24).fill(6);
  const receipts = [{ agentMessageId: 4n, messageHash: new Uint8Array(32).fill(1), receiptInfo: new Uint8Array([1]) }];
  const deliveryReceipts = { type: 'delivery_receipts', messageId: 0n, previousHash: new Uint8Array(0), serializedMessage: new Uint8Array([1]), receipts };
  let captured = null;
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
        return createStep({}, {
          messageId: '06'.repeat(24), queueId: '44'.repeat(16), ciphertext: new Uint8Array([1])
        }, chainState, null);
      }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain: { validateAndHash: async () => ({ nextMessageId: 1n, previousHash: new Uint8Array(32), hashAlgorithm: 'SHA-256' }) },
    eReadyValidator,
    deliveryReceiptProcessor: {
      async prepare(contactId, inputReceipts) {
        captured = { contactId, inputReceipts };
        return { writes: [{ type: 'pending', id: 'out-4', value: {
          contactId, status: 'acknowledged', agentMessageId: 4n,
          agentMessageHash: new Uint8Array(32).fill(1), receiptInfo: new Uint8Array([1]), receiptVerified: true
        } }], result: { acknowledged: [4n] } };
      }
    },
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({
      nextState: {}, message: { type: 'control', body: 'delivery_receipts' }, agentMessage: deliveryReceipts
    })
  });
  const step = await instance.process({ contactId: 'contact-receipts', messageId });
  assert.equal(captured.contactId, 'contact-receipts');
  assert.equal(captured.inputReceipts, receipts);
  assert.deepEqual(captured, { contactId: 'contact-receipts', inputReceipts: receipts });
  assert.equal(step.additionalRecords.length, 1);
  assert.equal(step.additionalRecords[0].value.receiptVerified, true);
});

test('fails closed if authenticated A_RCVD is received without receipt processor', async () => {
  const messageId = new Uint8Array(24).fill(5);
  const deliveryReceipts = { type: 'delivery_receipts', messageId: 0n, previousHash: new Uint8Array(0), serializedMessage: codec.encodeHeader(0n, new Uint8Array(0), new Uint8Array([0x56, 0])), receipts: [] };
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
        return createStep({}, { messageId: '05'.repeat(24), queueId: '55'.repeat(16), ciphertext: new Uint8Array([1]) }, chainState, null);
      }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({ nextState: {}, message: { type: 'control' }, agentMessage: deliveryReceipts })
  });
  await assert.rejects(instance.process({ contactId: 'contact-receipts', messageId }), /Staged delivery receipt updates are required/);
});


test('passes authenticated E2EE ciphertext into the same inbound ratchet commit for the WordPress thread', async () => {
  const messageId = new Uint8Array(24).fill(3);
  let captured;
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
        captured = await createStep({ counter: 1 }, {
          messageId: '03'.repeat(24), queueId: '66'.repeat(16), ciphertext: new Uint8Array([1, 2, 3])
        }, chainState, null);
        return { status: 'processed' };
      }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({
      nextState: { counter: 2 },
      message: { type: 'text', body: 'test plaintext is not copied into thread storage' },
      agentMessage,
      threadCiphertext: new Uint8Array([8, 7, 6, 5]),
      createdAt: 1700000000000
    })
  });
  const result = await instance.process({ contactId: 'simplex-contact-creator-7', threadContactId: 42, messageId });
  assert.equal(result.status, 'processed');
  assert.equal(captured.threadRecord.contactId, 42);
  assert.deepEqual(Array.from(captured.threadRecord.ciphertext), [8, 7, 6, 5]);
  assert.equal(captured.threadRecord.createdAt, 1700000000000);
  assert.equal(Object.hasOwn(captured.threadRecord, 'body'), false);
});

test('refuses partial thread persistence configuration', async () => {
  const instance = processor.create({
    repository: {
      async commitInboundRatchetStep(_contactId, _lockManager, _delivery, createStep) {
        return createStep({}, {
          messageId: '04'.repeat(24), queueId: '77'.repeat(16), ciphertext: new Uint8Array([1])
        }, chainState, null);
      }
    },
    lockManager: { run: async (_id, operation) => operation() },
    agentMessageChain,
    eReadyValidator,
    authorizeContact: async () => true,
    decryptAndValidate: async () => ({
      nextState: {}, message: { type: 'text' }, agentMessage
    })
  });
  await assert.rejects(instance.process({
    contactId: 'simplex-contact-creator-7', threadContactId: 42,
    messageId: new Uint8Array(24).fill(4)
  }), /Thread persistence requires/);
});
