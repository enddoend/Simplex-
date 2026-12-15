const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-inbound-delivery-ledger.js');

function fixture() {
  const records = new Map();
  const calls = [];
  const repository = {
    records,
    async get(type, id) { return records.has(type + '/' + id) ? structuredClone(records.get(type + '/' + id)) : null; },
    async put(type, id, value) { records.set(type + '/' + id, structuredClone(value)); },
    async putMany(batch) {
      calls.push('persist-batch');
      const next = new Map(records);
      for (const row of batch) next.set(row.type + '/' + row.id, structuredClone(row.value));
      records.clear();
      for (const [key, value] of next) records.set(key, value);
    }
  };
  let lockCount = 0;
  const queues = new Map();
  const lockManager = {
    async run(key, operation) {
      lockCount += 1;
      calls.push('lock:' + key);
      const previous = queues.get(key) || Promise.resolve();
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      const tail = previous.then(() => gate);
      queues.set(key, tail);
      await previous;
      try {
        return await operation();
      } finally {
        release();
        if (queues.get(key) === tail) queues.delete(key);
      }
    }
  };
  let failAck = false;
  const sendAck = async (queueId, id) => {
    calls.push('ack');
    assert.equal(queueId.byteLength, 16);
    assert.equal(id.byteLength, 24);
    if (failAck) { failAck = false; throw new Error('ack transport uncertain'); }
  };
  return {
    processor: create({ repository, lockManager, sendAck }),
    repository, calls,
    setFailAck(value) { failAck = value; },
    get lockCount() { return lockCount; }
  };
}
const msg = (body = [4, 5, 6]) => ({
  queueId: new Uint8Array(16).fill(3),
  messageId: new Uint8Array(24).fill(9),
  ciphertext: new Uint8Array(body)
});

test('persists ciphertext and ACK intent atomically before sending SMP ACK', async () => {
  const f = fixture();
  const result = await f.processor.process(msg());
  assert.equal(result.status, 'acknowledged');
  assert.deepEqual(f.calls.filter((call) => call === 'persist-batch' || call === 'ack'), ['persist-batch', 'ack']);
  const key = f.processor.messageKey(msg().messageId);
  const saved = await f.repository.get('received', 'msg-' + key);
  const ledger = await f.repository.get('session', 'ack-' + key);
  assert.deepEqual(Array.from(saved.ciphertext), [4, 5, 6]);
  assert.equal(ledger.status, 'acknowledged');
});

test('retains durable ACK intent after uncertain send and retries ACK without duplicating message', async () => {
  const f = fixture();
  f.setFailAck(true);
  await assert.rejects(f.processor.process(msg()), /uncertain/);
  const key = f.processor.messageKey(msg().messageId);
  assert.equal((await f.repository.get('session', 'ack-' + key)).status, 'ack_pending');
  const result = await f.processor.process(msg());
  assert.equal(result.status, 'acknowledged');
  assert.equal(f.calls.filter((call) => call === 'persist-batch').length, 1);
  assert.equal(f.calls.filter((call) => call === 'ack').length, 2);
});

test('deduplicates already acknowledged messages without writing or ACKing again', async () => {
  const f = fixture();
  await f.processor.process(msg());
  f.calls.length = 0;
  const result = await f.processor.process(msg());
  assert.deepEqual(result, { status: 'duplicate', ackSent: true, messageId: f.processor.messageKey(msg().messageId) });
  assert.equal(f.calls.includes('persist-batch'), false);
  assert.equal(f.calls.includes('ack'), false);
});

test('rejects reused message IDs with conflicting ciphertext', async () => {
  const f = fixture();
  await f.processor.process(msg([1, 2]));
  await assert.rejects(f.processor.process(msg([1, 3])), /different ciphertext/);
});

test('rejects invalid IDs, plaintext-shaped values and missing cross-tab lock', async () => {
  const f = fixture();
  await assert.rejects(f.processor.process({ messageId: new Uint8Array(12), ciphertext: new Uint8Array([1]) }), /24 bytes/);
  await assert.rejects(f.processor.process({ messageId: new Uint8Array(24), queueId: new Uint8Array(16), ciphertext: 'not-bytes' }), /encrypted SMP message body/);
  assert.throws(() => create({ repository: f.repository, sendAck() {} }), /cross-tab/);
});


test('serializes concurrent delivery of the same SMP message ID', async () => {
  const f = fixture();
  const [first, second] = await Promise.all([f.processor.process(msg()), f.processor.process(msg())]);
  assert.equal(first.status, 'acknowledged');
  assert.equal(second.status, 'duplicate');
  assert.equal(f.calls.filter((call) => call === 'persist-batch').length, 1);
  assert.equal(f.calls.filter((call) => call === 'ack').length, 1);
});


test('rejects missing or invalid recipient queue IDs before storage or ACK', async () => {
  const f = fixture();
  const invalid = msg();
  delete invalid.queueId;
  await assert.rejects(f.processor.process(invalid), /recipient queue ID/);
  assert.equal(f.calls.includes('persist-batch'), false);
  assert.equal(f.calls.includes('ack'), false);
});

test('rejects duplicate router message IDs presented under another queue', async () => {
  const f = fixture();
  await f.processor.process(msg());
  const duplicate = msg();
  duplicate.queueId = new Uint8Array(16).fill(4);
  await assert.rejects(f.processor.process(duplicate), /different queue/);
  assert.equal(f.calls.filter((call) => call === 'ack').length, 1);
});
