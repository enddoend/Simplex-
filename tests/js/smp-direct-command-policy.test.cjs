const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../../assets/js/protocol/smp-direct-command-policy.js');

const bytes = (length, value = 7) => new Uint8Array(length).fill(value);
const command = (tag) => ({ tag });

test('PING is unsigned and has no queue entity', () => {
  assert.deepEqual(policy.validate(command('PING'), {}), {
    tag: 'PING', party: 'idle', authorization: 'forbidden', entity: 'forbidden'
  });
  assert.throws(() => policy.validate(command('PING'), { authorization: bytes(1) }), /must be unsigned/);
  assert.throws(() => policy.validate(command('PING'), { entityId: bytes(16) }), /must not contain a queue ID/);
});

test('NEW requires a signed transmission without a queue ID', () => {
  assert.equal(policy.validate(command('NEW'), { authorization: bytes(64) }).party, 'creator');
  assert.throws(() => policy.validate(command('NEW'), {}), /requires authorization/);
  assert.throws(() => policy.validate(command('NEW'), {
    authorization: bytes(64), entityId: bytes(16)
  }), /must not contain a queue ID/);
});

test('recipient queue commands require authorization and a 16–24 byte queue ID', () => {
  for (const tag of ['SUB', 'KEY', 'RKEY', 'LSET', 'LDEL', 'NKEY', 'NDEL', 'GET', 'ACK', 'OFF', 'DEL', 'QUE']) {
    assert.equal(policy.validate(command(tag), {
      authorization: bytes(64), entityId: bytes(24)
    }).party, 'recipient');
    assert.throws(() => policy.validate(command(tag), { entityId: bytes(24) }), /requires command authorization/);
    assert.throws(() => policy.validate(command(tag), { authorization: bytes(64) }), /requires a queue ID/);
  }
});

test('SKEY is a signed sender-queue command', () => {
  assert.equal(policy.validate(command('SKEY'), {
    authorization: bytes(64), entityId: bytes(16)
  }).party, 'sender');
  assert.throws(() => policy.validate(command('SKEY'), { entityId: bytes(16) }), /requires command authorization/);
});

test('SEND authorization is bound to the trusted sender-queue security state', () => {
  assert.equal(policy.validate(command('SEND'), { entityId: bytes(24) }, 'unsecured').authorization,
    'forbidden');
  assert.equal(policy.validate(command('SEND'), {
    authorization: bytes(64), entityId: bytes(16)
  }, 'secured').authorization, 'required');
  assert.throws(() => policy.validate(command('SEND'), { entityId: bytes(16) }), /trusted sender-queue security state/);
  assert.throws(() => policy.validate(command('SEND'), {
    authorization: bytes(64), entityId: bytes(16)
  }, 'unsecured'), /must be unsigned/);
  assert.throws(() => policy.validate(command('SEND'), {
    entityId: bytes(16)
  }, 'secured'), /requires authorization/);
  assert.throws(() => policy.validate(command('SEND'), {}, 'unsecured'), /sender queue ID/);
});

test('rejects malformed queue ID sizes and non-byte envelope fields', () => {
  for (const size of [1, 15, 25]) {
    assert.throws(() => policy.validate(command('GET'), {
      authorization: bytes(64), entityId: bytes(size)
    }), /16–24 bytes/);
  }
  assert.throws(() => policy.validate(command('PING'), { authorization: 'signed' }), /Uint8Array/);
});

test('rejects unknown command policy rather than guessing its authorization rules', () => {
  assert.throws(() => policy.validate(command('PRXY'), {}), /not defined/);
});

test('rejects accessor-backed and exotic command envelopes without invoking getters', () => {
  let invoked = false;
  const envelope = {};
  Object.defineProperty(envelope, 'authorization', {
    get() { invoked = true; throw new Error('must not execute'); }
  });
  assert.throws(() => policy.validate(command('PING'), envelope), /accessor properties/);
  assert.equal(invoked, false);
  assert.throws(() => policy.validate(command('PING'), new Date()), /plain object/);
});
