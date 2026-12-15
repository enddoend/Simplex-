const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-authenticated-command-gate.js');

test('blocks all commands before router authentication', () => {
  let sent = 0;
  const gate = create({
    session: { assertAuthenticated() { throw new Error('not authenticated'); } },
    pipeline: { sendRequest() { sent += 1; }, close() {} }
  });
  assert.throws(() => gate.sendRequest(new Uint8Array([1])), /not authenticated/);
  assert.equal(sent, 0);
});

test('forwards commands only after session supervisor authorizes them', () => {
  const calls = [];
  const gate = create({
    session: { assertAuthenticated() { calls.push('authenticated'); } },
    pipeline: { sendRequest(command) { calls.push(command[0]); return 'request'; }, close() {} }
  });
  assert.equal(gate.sendRequest(new Uint8Array([7])), 'request');
  assert.deepEqual(calls, ['authenticated', 7]);
});

test('closes pipeline once and blocks subsequent sends', () => {
  let closes = 0;
  const gate = create({
    session: { assertAuthenticated() {} },
    pipeline: { sendRequest() {}, close() { closes += 1; } }
  });
  assert.equal(gate.close(), true);
  assert.equal(gate.close(), false);
  assert.equal(closes, 1);
  assert.throws(() => gate.sendRequest(new Uint8Array([1])), /closed/);
});
