'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const coordinator = require('../../assets/js/protocol/smp-eready-sync-coordinator.js');

test('requires repository, cross-tab lock and validator', () => {
  assert.throws(() => coordinator.create({}), /repository/);
  assert.throws(() => coordinator.create({
    repository: { completeAgentRatchetResync() {} }
  }), /lock manager/);
  assert.throws(() => coordinator.create({
    repository: { completeAgentRatchetResync() {} },
    lockManager: { run() {} }
  }), /validator/);
});

test('delegates EREADY completion to the atomic repository boundary', async () => {
  const expected = { contactId: 'creator-4', parsed: { type: 'ratchet_ready' } };
  let received;
  const repository = {
    async completeAgentRatchetResync(contactId, lockManager, parsedMessage, validator) {
      received = { contactId, lockManager, parsedMessage, validator };
      return { status: 'completed', contactId };
    }
  };
  const lockManager = { run() {} };
  const validator = { validate() {} };
  const instance = coordinator.create({ repository, lockManager, validator });
  const result = await instance.process(expected.contactId, expected.parsed);
  assert.equal(result.status, 'completed');
  assert.equal(received.contactId, expected.contactId);
  assert.equal(received.lockManager, lockManager);
  assert.equal(received.parsedMessage, expected.parsed);
  assert.equal(received.validator, validator);
});

test('rejects an invalid contact ID before repository access', async () => {
  let called = false;
  const instance = coordinator.create({
    repository: { async completeAgentRatchetResync() { called = true; } },
    lockManager: { run() {} },
    validator: { validate() {} }
  });
  await assert.rejects(instance.process('', {}), /contact ID/);
  assert.equal(called, false);
});
