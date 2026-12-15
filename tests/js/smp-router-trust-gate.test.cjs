const test = require('node:test');
const assert = require('node:assert/strict');
const Gate = require('../../assets/js/protocol/smp-router-trust-gate.js');

const fingerprint = 'ab'.repeat(32);
const input = {
  routerHello: new Uint8Array([1]),
  handshakeResponse: new Uint8Array([2]),
  transcript: new Uint8Array([3, 4]),
  serviceSignature: new Uint8Array([5])
};

test('issues opaque evidence only after identity fingerprint and service signature verify', async () => {
  const gate = Gate.create({
    expectedFingerprint: fingerprint,
    verifyRouterIdentity: async ({ expectedFingerprint }) => ({ valid: true, fingerprint: expectedFingerprint }),
    verifyServiceSignature: async ({ transcript, serviceSignature }) => transcript.length === 2 && serviceSignature.length === 1
  });
  const evidence = await gate.verify(input);
  assert.equal(gate.isEvidence(evidence), true);
  assert.equal(evidence.fingerprint, fingerprint);
  assert.equal(Object.isFrozen(evidence), true);
});

test('rejects wrong fingerprints and failed signatures without evidence', async () => {
  const wrongFingerprint = Gate.create({
    expectedFingerprint: fingerprint,
    verifyRouterIdentity: async () => ({ valid: true, fingerprint: 'cd'.repeat(32) }),
    verifyServiceSignature: async () => true
  });
  await assert.rejects(wrongFingerprint.verify(input), /identity verification/);

  const badSignature = Gate.create({
    expectedFingerprint: fingerprint,
    verifyRouterIdentity: async () => ({ valid: true, fingerprint }),
    verifyServiceSignature: async () => false
  });
  await assert.rejects(badSignature.verify(input), /signature verification/);
});

test('rejects missing cryptographic verifiers and malformed fingerprints', () => {
  assert.throws(() => Gate.create({ expectedFingerprint: fingerprint }), /verifiers/);
  assert.throws(() => Gate.create({
    expectedFingerprint: 'not-a-fingerprint',
    verifyRouterIdentity() {}, verifyServiceSignature() {}
  }), /fingerprint/);
});

test('does not accept a forged lookalike evidence object', async () => {
  const gate = Gate.create({
    expectedFingerprint: fingerprint,
    verifyRouterIdentity: async () => ({ valid: true, fingerprint }),
    verifyServiceSignature: async () => true
  });
  assert.equal(gate.isEvidence({ verified: true, fingerprint }), false);
  assert.equal(gate.isEvidence(await gate.verify(input)), true);
});
