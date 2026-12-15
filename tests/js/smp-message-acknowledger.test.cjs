const test = require('node:test');
const assert = require('node:assert/strict');
const builder = require('../../assets/js/protocol/smp-command-builder.js');
const factory = require('../../assets/js/protocol/smp-message-acknowledger.js');

function setup(overrides = {}) {
  const calls = [];
  const ack = factory.create({
    commandBuilder: builder,
    persistMessage: async (message) => { calls.push(['persist', message]); },
    sendCommand: async (command) => { calls.push(['send', command]); },
    ...overrides
  });
  return { ack, calls };
}
const message = () => ({ messageId: new Uint8Array(24).fill(3), ciphertext: new Uint8Array([1, 2]) });

test('persists a message before sending its ACK', async () => {
  const { ack, calls } = setup();
  assert.deepEqual(await ack.acknowledge(message()), { status: 'acknowledged' });
  assert.deepEqual(calls.map((x) => x[0]), ['persist', 'send']);
  assert.equal(ack.acknowledgedCount, 1);
});
test('deduplicates concurrent acknowledgements for the same message', async () => {
  let release;
  const { ack, calls } = setup({ persistMessage: () => new Promise((resolve) => { release = resolve; }) });
  const first = ack.acknowledge(message());
  const second = ack.acknowledge(message());
  assert.equal(first, second);
  release();
  await first;
  assert.equal(calls.filter((x) => x[0] === 'send').length, 1);
});
test('does not send ACK if durable persistence fails', async () => {
  const { ack, calls } = setup({ persistMessage: async () => { throw new Error('disk full'); } });
  await assert.rejects(ack.acknowledge(message()), /disk full/);
  assert.equal(calls.some((x) => x[0] === 'send'), false);
  assert.equal(ack.acknowledgedCount, 0);
});
test('allows retry if sending ACK fails and suppresses repeats after success', async () => {
  let fail = true;
  const { ack, calls } = setup({ sendCommand: async () => { calls.push(['send-attempt']); if (fail) { fail = false; throw new Error('offline'); } } });
  await assert.rejects(ack.acknowledge(message()), /offline/);
  assert.deepEqual(await ack.acknowledge(message()), { status: 'acknowledged' });
  assert.deepEqual(await ack.acknowledge(message()), { status: 'already-acknowledged' });
});
test('validates message records and required dependencies', async () => {
  const { ack } = setup();
  await assert.rejects(ack.acknowledge({ messageId: new Uint8Array(12) }), /24-byte/);
  assert.throws(() => factory.create({}), /persistMessage/);
});
