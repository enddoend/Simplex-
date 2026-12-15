'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Processor = require('../../assets/js/protocol/smp-delivery-receipt-processor.js');
const Outbox = require('../../assets/js/protocol/smp-outbox-state.js');

function setup(rows) {
  const records = new Map(rows.map((row) => [row.id, { ...row.value }]));
  const calls = [];
  const repository = {
    async scan(type) {
      assert.equal(type, 'pending');
      return Array.from(records, ([id, value]) => ({ id, value }));
    },
    async putMany(batch) {
      const next = new Map(records);
      for (const item of batch) {
        assert.equal(item.type, 'pending');
        next.set(item.id, item.value);
      }
      records.clear();
      next.forEach((value, id) => records.set(id, value));
      calls.push(...batch.map((item) => ({ id: item.id, value: item.value })));
    }
  };
  const lockManager = {
    async run(contactId, callback) {
      assert.equal(contactId, 'contact-a');
      return callback();
    }
  };
  return { records, calls, processor: Processor.create({ repository, lockManager, outboxState: Outbox }) };
}
const hash = new Uint8Array(32).fill(0x5a);
const receipt = (id, value = hash) => ({
  agentMessageId: BigInt(id), messageHash: value, receiptInfo: new Uint8Array([7, 8])
});

test('acknowledges only the matching contact, agent message ID and exact hash', async () => {
  const env = setup([
    { id: 'out-1', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash } },
    { id: 'out-2', value: { contactId: 'contact-b', status: 'awaiting_ack', agentMessageId: 12n, agentMessageHash: hash } }
  ]);
  const result = await env.processor.process('contact-a', [receipt(11)]);
  assert.deepEqual(result.acknowledged, [11n]);
  assert.equal(env.records.get('out-1').status, 'acknowledged');
  assert.equal(env.records.get('out-1').receiptVerified, true);
  assert.deepEqual(env.records.get('out-1').receiptInfo, new Uint8Array([7, 8]));
  assert.equal(env.records.get('out-2').status, 'awaiting_ack');
});

test('does not acknowledge when the message hash differs', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const result = await env.processor.process('contact-a', [receipt(11, new Uint8Array(32).fill(0x33))]);
  assert.deepEqual(result.hashMismatch, [11n]);
  assert.equal(env.records.get('out-1').status, 'awaiting_ack');
  assert.equal(env.calls.length, 0);
});

test('handles a receipt that arrives while the SEND response is still pending', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'sending', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const result = await env.processor.process('contact-a', [receipt(11)]);
  assert.deepEqual(result.acknowledged, [11n]);
  assert.equal(env.records.get('out-1').status, 'acknowledged');
});

test('does not re-acknowledge an already acknowledged record', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'acknowledged', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const result = await env.processor.process('contact-a', [receipt(11)]);
  assert.deepEqual(result.alreadyAcknowledged, [11n]);
  assert.equal(env.calls.length, 0);
});

test('does not match receipts for another contact or unknown IDs', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-b', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const result = await env.processor.process('contact-a', [receipt(11), receipt(12)]);
  assert.deepEqual(result.unmatched, [11n, 12n]);
  assert.equal(env.calls.length, 0);
});

test('rejects duplicate IDs, malformed receipts and ambiguous outbox claims', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  await assert.rejects(env.processor.process('contact-a', [receipt(11), receipt(11)]), /Duplicate/);
  await assert.rejects(env.processor.process('contact-a', [{ agentMessageId: -1n, messageHash: hash, receiptInfo: new Uint8Array(0) }]), /unsigned 64-bit/);
  await assert.rejects(env.processor.process('contact-a', [{ agentMessageId: 11n, messageHash: new Uint8Array(31), receiptInfo: new Uint8Array(0) }]), /exactly 32 bytes/);
  const ambiguous = setup([
    { id: 'out-1', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash } },
    { id: 'out-2', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash } }
  ]);
  await assert.rejects(ambiguous.processor.process('contact-a', [receipt(11)]), /Multiple outbox records/);
});

test('requires authenticated receipt input dependencies and a valid contact', async () => {
  assert.throws(() => Processor.create({}), /repository/);
  const env = setup([]);
  await assert.rejects(env.processor.prepare('../bad', [receipt(1)]), /contact ID/);
  await assert.rejects(env.processor.process('contact-a', []), /non-empty/);
});


test('commits multiple matching delivery receipts in one atomic repository batch', async () => {
  const env = setup([
    { id: 'out-1', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash } },
    { id: 'out-2', value: { contactId: 'contact-a', status: 'sending', agentMessageId: 12n, agentMessageHash: hash } }
  ]);
  const result = await env.processor.process('contact-a', [receipt(11), receipt(12)]);
  assert.deepEqual(result.acknowledged, [11n, 12n]);
  assert.equal(env.calls.length, 2);
  assert.equal(env.records.get('out-1').status, 'acknowledged');
  assert.equal(env.records.get('out-2').status, 'acknowledged');
});

test('does not partially acknowledge receipts when the atomic repository batch fails', async () => {
  const env = setup([
    { id: 'out-1', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash } },
    { id: 'out-2', value: { contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 12n, agentMessageHash: hash } }
  ]);
  env.processor = Processor.create({
    repository: {
      async scan() {
        return Array.from(env.records, ([id, value]) => ({ id, value }));
      },
      async putMany() { throw new Error('simulated transaction abort'); }
    },
    lockManager: { run: async (_id, callback) => callback() },
    outboxState: Outbox
  });
  await assert.rejects(env.processor.process('contact-a', [receipt(11), receipt(12)]), /transaction abort/);
  assert.equal(env.records.get('out-1').status, 'awaiting_ack');
  assert.equal(env.records.get('out-2').status, 'awaiting_ack');
});

test('prepare stages verified receipt updates without writing before the caller commits atomically', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const prepared = await env.processor.prepare('contact-a', [receipt(11)]);
  assert.equal(prepared.writes.length, 1);
  assert.equal(prepared.writes[0].value.status, 'acknowledged');
  assert.equal(prepared.writes[0].value.receiptVerified, true);
  assert.equal(env.calls.length, 0);
  assert.equal(env.records.get('out-1').status, 'awaiting_ack');
});

test('bounds receipt metadata and aggregate decoded batch allocation', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  await assert.rejects(env.processor.prepare('contact-a', [{
    agentMessageId: 11n, messageHash: hash, receiptInfo: new Uint8Array(4097)
  }]), /4 KiB safety limit/);
  const oversizedBatch = Array.from({ length: 17 }, (_, index) => ({
    agentMessageId: BigInt(100 + index),
    messageHash: hash,
    receiptInfo: new Uint8Array(4096)
  }));
  await assert.rejects(env.processor.prepare('contact-a', oversizedBatch), /64 KiB safety limit/);
  assert.equal(env.calls.length, 0);
});

test('copies caller-owned receipt byte arrays before staging the atomic update', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const messageHash = new Uint8Array(hash);
  const receiptInfo = new Uint8Array([1, 2, 3]);
  const prepared = await env.processor.prepare('contact-a', [{
    agentMessageId: 11n, messageHash, receiptInfo
  }]);
  messageHash.fill(0);
  receiptInfo.fill(0);
  assert.deepEqual(prepared.writes[0].value.agentMessageHash, hash);
  assert.deepEqual(prepared.writes[0].value.receiptInfo, new Uint8Array([1, 2, 3]));
});


test('staged writes cannot be mutated through a previously returned typed-array reference', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n, agentMessageHash: hash
  } }]);
  const prepared = await env.processor.prepare('contact-a', [receipt(11)]);
  const exposed = prepared.writes;
  exposed[0].value.agentMessageHash.fill(0);
  exposed[0].value.receiptInfo.fill(0);
  assert.throws(() => { exposed[0].value.status = 'failed'; }, TypeError);
  const fresh = prepared.writes;
  assert.deepEqual(fresh[0].value.agentMessageHash, hash);
  assert.deepEqual(fresh[0].value.receiptInfo, new Uint8Array([7, 8]));
  assert.equal(fresh[0].value.status, 'acknowledged');
});


test('staged receipt snapshots deep-copy nested outbox packet metadata', async () => {
  const env = setup([{ id: 'out-1', value: {
    contactId: 'contact-a', status: 'awaiting_ack', agentMessageId: 11n,
    agentMessageHash: hash, packet: { headers: { route: new Uint8Array([4, 5]) } }
  } }]);
  const prepared = await env.processor.prepare('contact-a', [receipt(11)]);
  const exposed = prepared.writes;
  exposed[0].value.packet.headers.route[0] = 99;
  const fresh = prepared.writes;
  assert.deepEqual(fresh[0].value.packet.headers.route, new Uint8Array([4, 5]));
});
