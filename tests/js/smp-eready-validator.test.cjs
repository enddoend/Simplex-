const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-agent-message-codec.js');
const validator = require('../../assets/js/protocol/smp-eready-validator.js');

const bytes = (s) => new TextEncoder().encode(s);
const ready = (id) => codec.parse(codec.encodeHeader(12n, new Uint8Array(0), new Uint8Array([
  0x45,
  Number((id >> 56n) & 255n), Number((id >> 48n) & 255n),
  Number((id >> 40n) & 255n), Number((id >> 32n) & 255n),
  Number((id >> 24n) & 255n), Number((id >> 16n) & 255n),
  Number((id >> 8n) & 255n), Number(id & 255n)
])));

test('accepts EREADY only when its last-decrypted ID matches pending ratchet sync', () => {
  const result = validator.validate(ready(77n), {
    ratchetSyncPending: true,
    lastDecryptedExternalMessageId: 77n
  });
  assert.equal(result.accepted, true);
  assert.equal(result.lastDecryptedExternalMessageId, 77n);
  assert.equal(result.ratchetSyncPending, false);
});

test('rejects EREADY outside a pending ratchet synchronization', () => {
  assert.throws(() => validator.validate(ready(77n), {
    ratchetSyncPending: false,
    lastDecryptedExternalMessageId: 77n
  }), /only valid while/);
});

test('rejects an EREADY ID that differs from the authenticated synchronization state', () => {
  assert.throws(() => validator.validate(ready(78n), {
    ratchetSyncPending: true,
    lastDecryptedExternalMessageId: 77n
  }), /does not match/);
});

test('rejects a non-EREADY agent message', () => {
  const message = codec.parse(codec.encodeHeader(12n, new Uint8Array(0), bytes('H')));
  assert.throws(() => validator.validate(message, {
    ratchetSyncPending: true,
    lastDecryptedExternalMessageId: 12n
  }), /EREADY/);
});
