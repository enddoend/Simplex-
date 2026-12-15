'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Bridge = require('../../assets/js/protocol/smp-inbound-thread-bridge.js');

function envelope(id, bytes) {
  return { messageId: id, ciphertext: new Uint8Array(bytes || [1, 2, 3]), transport: 'opaque' };
}
function setup(verifyInbound) {
  const writes = [];
  const threadStore = {
    async appendMany(contactId, messages) {
      writes.push({ contactId, messages });
      return { inserted: messages.length, duplicates: 0 };
    }
  };
  const bridge = Bridge.create({
    threadStore,
    verifyInbound: verifyInbound || (async ({ contactId, messageId, ciphertext }) => ({
      authenticated: true, contactId, messageId, ciphertext, createdAt: 1234
    }))
  });
  return { bridge, writes };
}

test('persists only authenticated inbound ciphertext through the atomic thread store', async () => {
  const { bridge, writes } = setup();
  const result = await bridge.process(7, [envelope('abcdefghijklmnop')]);
  assert.deepEqual(result, { inserted: 1, duplicates: 0 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].contactId, 7);
  assert.equal(writes[0].messages[0].direction, 'inbound');
  assert.deepEqual([...writes[0].messages[0].ciphertext], [1, 2, 3]);
  assert.equal(writes[0].messages[0].deliveryState, 'received');
  assert.equal(Object.hasOwn(writes[0].messages[0], 'plaintext'), false);
});

test('rejects an unauthenticated or misbound envelope without any write', async () => {
  const { bridge, writes } = setup(async ({ contactId, messageId, ciphertext }) => ({
    authenticated: false, contactId, messageId, ciphertext, createdAt: 1234
  }));
  await assert.rejects(bridge.process(7, [envelope('abcdefghijklmnop')]), /authentication/);
  assert.equal(writes.length, 0);
});

test('validates all envelopes before committing any part of the batch', async () => {
  let calls = 0;
  const { bridge, writes } = setup(async ({ contactId, messageId, ciphertext }) => {
    calls += 1;
    return { authenticated: calls === 1, contactId, messageId, ciphertext, createdAt: 1234 };
  });
  await assert.rejects(bridge.process(7, [
    envelope('abcdefghijklmnop'),
    envelope('qrstuvwxyzABCDEF')
  ]), /authentication/);
  assert.equal(calls, 2);
  assert.equal(writes.length, 0);
});

test('rejects ciphertext substitution by the verifier', async () => {
  const { bridge, writes } = setup(async ({ contactId, messageId }) => ({
    authenticated: true, contactId, messageId, ciphertext: new Uint8Array([9]), createdAt: 1234
  }));
  await assert.rejects(bridge.process(7, [envelope('abcdefghijklmnop')]), /does not match/);
  assert.equal(writes.length, 0);
});

test('rejects invalid metadata and duplicate message IDs before storage', async () => {
  const { bridge, writes } = setup();
  await assert.rejects(bridge.process(0, [envelope('abcdefghijklmnop')]), /contact ID/);
  await assert.rejects(bridge.process(7, []), /between 1 and 100/);
  await assert.rejects(bridge.process(7, [envelope('bad')]), /message ID/);
  await assert.rejects(bridge.process(7, [
    envelope('abcdefghijklmnop'), envelope('abcdefghijklmnop')
  ]), /duplicate message IDs/);
  assert.equal(writes.length, 0);
});

test('fails closed when the cryptographic verifier is missing or returns invalid timestamp', async () => {
  assert.throws(() => Bridge.create({ threadStore: { appendMany() {} } }), /verifier/);
  const { bridge, writes } = setup(async ({ contactId, messageId, ciphertext }) => ({
    authenticated: true, contactId, messageId, ciphertext, createdAt: -1
  }));
  await assert.rejects(bridge.process(7, [envelope('abcdefghijklmnop')]), /timestamp/);
  assert.equal(writes.length, 0);
});

test('verifier receives a detached envelope and cannot mutate the stored message identity', async () => {
  let verifierSawFrozenSnapshot = false;
  const { bridge, writes } = setup(async ({ contactId, messageId, ciphertext, envelope: snapshot }) => {
    verifierSawFrozenSnapshot = Object.isFrozen(snapshot) && snapshot.messageId === messageId;
    try { snapshot.messageId = 'tampered-message-id'; } catch (_) {}
    ciphertext[0] = 99;
    return { authenticated: true, contactId, messageId, ciphertext: new Uint8Array([1, 2, 3]), createdAt: 1234 };
  });
  const incoming = envelope('abcdefghijklmnop');
  await bridge.process(7, [incoming]);
  assert.equal(verifierSawFrozenSnapshot, true);
  assert.equal(incoming.messageId, 'abcdefghijklmnop');
  assert.equal(writes[0].messages[0].messageId, 'abcdefghijklmnop');
  assert.deepEqual([...writes[0].messages[0].ciphertext], [1, 2, 3]);
});
