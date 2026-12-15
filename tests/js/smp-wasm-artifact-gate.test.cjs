const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const gate = require('../../assets/js/protocol/smp-wasm-artifact-gate.js');

const revision = 'a'.repeat(40);
const artifact = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 0, 3, 1, 0x78, 0x01]);
const hex = (bytes) => Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');

async function manifestFor(bytes = artifact) {
  const digest = new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes));
  return {
    protocolFamily: 'simplex-agent',
    sourceRevision: revision,
    buildId: 'simplex-wasm-0001',
    format: 'wasm32-wasi',
    artifactSha256: hex(digest),
    signature: new Uint8Array([1, 2, 3, 4])
  };
}

function options(manifest, bytes = artifact, verifyManifestSignature = async () => true) {
  return {
    manifest,
    bytes,
    expectedSourceRevision: revision,
    verifyManifestSignature,
    crypto: webcrypto
  };
}

test('accepts a signed manifest only after signature, pinned revision and SHA-256 checks', async () => {
  const manifest = await manifestFor();
  let payload;
  const verified = await gate.verify(options(manifest, artifact, async (value, signature) => {
    payload = value;
    assert.deepEqual(Array.from(signature), [1, 2, 3, 4]);
    return true;
  }));
  assert.equal(payload.sourceRevision, revision);
  assert.equal(verified.buildId, manifest.buildId);
  assert.equal(verified.artifactSha256, manifest.artifactSha256);
  assert.deepEqual(Array.from(verified.bytes), Array.from(artifact));
  assert.notEqual(verified.bytes, artifact);
});

test('rejects a signature verifier that returns anything other than literal true', async () => {
  const manifest = await manifestFor();
  await assert.rejects(gate.verify(options(manifest, artifact, async () => 1)), /signature verification failed/);
});

test('rejects artifact bytes that differ from the signed SHA-256 digest', async () => {
  const manifest = await manifestFor();
  const altered = new Uint8Array(artifact);
  altered[12] ^= 0x01;
  await assert.rejects(gate.verify(options(manifest, altered)), /digest does not match/);
});

test('rejects a manifest pinned to another upstream source revision', async () => {
  const manifest = await manifestFor();
  manifest.sourceRevision = 'b'.repeat(40);
  await assert.rejects(gate.verify(options(manifest)), /manifest is invalid/);
});

test('rejects non-WASM payloads even when the manifest signature is valid', async () => {
  const invalid = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const manifest = await manifestFor(invalid);
  await assert.rejects(gate.verify(options(manifest, invalid)), /WebAssembly module header/);
});

test('rejects accessor-backed manifest fields without invoking getters', async () => {
  const manifest = await manifestFor();
  let invoked = false;
  Object.defineProperty(manifest, 'buildId', {
    enumerable: true,
    get() { invoked = true; throw new Error('untrusted getter executed'); }
  });
  await assert.rejects(gate.verify(options(manifest)), /own data properties/);
  assert.equal(invoked, false);
});

test('requires an explicit trusted verifier, Web Crypto and a pinned revision', async () => {
  const manifest = await manifestFor();
  await assert.rejects(gate.verify({ manifest, bytes: artifact }), /trusted signature verifier/);
});

test('does not call the signature verifier when manifest structure is invalid', async () => {
  const manifest = await manifestFor();
  manifest.format = 'native';
  let called = false;
  await assert.rejects(gate.verify(options(manifest, artifact, async () => { called = true; return true; })), /manifest is invalid/);
  assert.equal(called, false);
});
