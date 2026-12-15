const test = require('node:test');
const assert = require('node:assert/strict');
const Outbox = require('../../assets/js/protocol/smp-outbox-state.js');

const record = (status = 'pending') => ({ id: 'msg_1', status, attempts: 0 });

test('permits transmission only from pending state', () => {
  assert.equal(Outbox.mayTransmit(record()), true);
  assert.equal(Outbox.mayTransmit(record('sending')), false);
  assert.equal(Outbox.mayTransmit(record('unknown')), false);
  assert.equal(Outbox.mayTransmit(record('acknowledged')), false);
});

test('tracks accepted delivery until a matching acknowledgement', () => {
  const sending = Outbox.transition(record(), 'sending');
  assert.equal(sending.attempts, 1);
  const waiting = Outbox.deliveryOutcome(sending, 'accepted');
  assert.equal(waiting.status, 'awaiting_ack');
  const acked = Outbox.transition(waiting, 'acknowledged', 'SMP ACK confirmed');
  assert.equal(acked.status, 'acknowledged');
  assert.equal(Outbox.mayTransmit(acked), false);
});

test('does not retry an ambiguous send outcome automatically', () => {
  const sending = Outbox.transition(record(), 'sending');
  const unknown = Outbox.deliveryOutcome(sending, 'ambiguous', 'connection closed after write');
  assert.equal(unknown.status, 'unknown');
  assert.equal(Outbox.mayTransmit(unknown), false);
  assert.throws(() => Outbox.transition(unknown, 'sending'), /Invalid outbox transition/);
});

test('returns to pending only when transport proves packet was not sent', () => {
  const sending = Outbox.transition(record(), 'sending');
  const pending = Outbox.deliveryOutcome(sending, 'definitely_not_sent', 'socket rejected before write');
  assert.equal(pending.status, 'pending');
  assert.equal(Outbox.mayTransmit(pending), true);
});

test('rejects invalid identifiers, statuses and state jumps', () => {
  assert.throws(() => Outbox.mayTransmit({ id: '../bad', status: 'pending' }), /Invalid outbox/);
  assert.throws(() => Outbox.mayTransmit({ id: 'ok', status: 'other' }), /status/);
  assert.throws(() => Outbox.transition(record(), 'acknowledged'), /Invalid outbox transition/);
  assert.throws(() => Outbox.deliveryOutcome(record(), 'maybe'), /Unsupported delivery outcome/);
});
