const test = require('node:test');
const assert = require('node:assert/strict');
const gateApi = require('../../assets/js/protocol/smp-queue-send-gate.js');

const queueId = new Uint8Array(16).fill(0x2a);
const key = Array.from(queueId, b => b.toString(16).padStart(2, '0')).join('');

function fixture(state) {
  const calls = [];
  const repository = {
    async get(namespace, id) {
      calls.push(['get', namespace, id]);
      return {
        schemaVersion: 1,
        queueId: queueId.slice(),
        state,
        sequence: 2
      };
    }
  };
  const lockManager = {
    async run(name, callback) {
      calls.push(['lock', name]);
      return callback();
    }
  };
  return { calls, repository, lockManager, gate: gateApi.create({ repository, lockManager }) };
}

test('reads authoritative encrypted queue state inside the shared cross-tab lifecycle lock', async () => {
  const f = fixture('unsecured');
  let sent = false;
  await f.gate.run(queueId, false, () => { sent = true; });
  assert.equal(sent, true);
  assert.deepEqual(f.calls, [
    ['lock', 'smp-queue-' + key],
    ['get', 'queue', 'smp-sender-state-' + key]
  ]);
});

test('blocks unsigned and signed SEND when queue security state and authorization disagree', async () => {
  const unsecured = fixture('unsecured');
  await assert.rejects(unsecured.gate.run(queueId, true, () => {}), /must be unsigned/);
  const secured = fixture('secured');
  await assert.rejects(secured.gate.run(queueId, false, () => {}), /requires authorization/);
});

test('fails closed for absent, deleted, malformed and mismatched queue records', async () => {
  for (const record of [
    null,
    { schemaVersion: 1, queueId, state: 'deleted', sequence: 2 },
    { schemaVersion: 1, queueId, state: 'unknown', sequence: 2 },
    { schemaVersion: 1, queueId: new Uint8Array(16).fill(1), state: 'secured', sequence: 2 },
    { schemaVersion: 1, queueId, state: 'secured', sequence: 0 }
  ]) {
    const f = fixture('secured');
    f.repository.get = async () => record;
    let sent = false;
    await assert.rejects(f.gate.run(queueId, true, () => { sent = true; }));
    assert.equal(sent, false);
  }
});

test('rejects invalid inputs before entering the cross-tab lock', async () => {
  const f = fixture('secured');
  await assert.rejects(f.gate.run(new Uint8Array(4), true, () => {}), /16–24 bytes/);
  await assert.rejects(f.gate.run(queueId, 'yes', () => {}), /explicit/);
  await assert.rejects(f.gate.run(queueId, true, null), /callback/);
  assert.equal(f.calls.length, 0);
});
