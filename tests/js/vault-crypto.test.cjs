const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const vault = require('../../assets/js/storage/vault-crypto.js');

const passphrase = 'correct horse battery staple';

test('seals and opens a JSON vault record', async () => {
  const value = { profile: 'creator', secret: 'local-only', nested: [1, true, null] };
  const envelope = await vault.sealRecord('identity/main', value, passphrase, webcrypto);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.kdf.iterations, 600000);
  assert.deepEqual(await vault.openRecord('identity/main', envelope, passphrase, webcrypto), value);
});

test('uses a fresh salt and IV for every sealed record', async () => {
  const first = await vault.sealRecord('identity/main', { x: 1 }, passphrase, webcrypto);
  const second = await vault.sealRecord('identity/main', { x: 1 }, passphrase, webcrypto);
  assert.notEqual(first.kdf.salt, second.kdf.salt);
  assert.notEqual(first.cipher.iv, second.cipher.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test('does not unlock with a different passphrase', async () => {
  const envelope = await vault.sealRecord('identity/main', { x: 1 }, passphrase, webcrypto);
  await assert.rejects(
    vault.openRecord('identity/main', envelope, 'a completely different passphrase', webcrypto),
    /incorrect passphrase or damaged data/
  );
});

test('binds ciphertext to its record ID using authenticated additional data', async () => {
  const envelope = await vault.sealRecord('identity/main', { x: 1 }, passphrase, webcrypto);
  await assert.rejects(
    vault.openRecord('identity/other', envelope, passphrase, webcrypto),
    /incorrect passphrase or damaged data/
  );
});

test('rejects modified ciphertext', async () => {
  const envelope = await vault.sealRecord('identity/main', { x: 1 }, passphrase, webcrypto);
  envelope.ciphertext = envelope.ciphertext.slice(0, -1) + (envelope.ciphertext.endsWith('A') ? 'B' : 'A');
  await assert.rejects(
    vault.openRecord('identity/main', envelope, passphrase, webcrypto),
    /incorrect passphrase or damaged data/
  );
});

test('rejects weak passphrases and unsupported envelope parameters', async () => {
  await assert.rejects(vault.sealRecord('identity/main', {}, 'short', webcrypto), /at least 12/);
  const envelope = await vault.sealRecord('identity/main', {}, passphrase, webcrypto);
  envelope.kdf.iterations = 1;
  await assert.rejects(vault.openRecord('identity/main', envelope, passphrase, webcrypto), /malformed/);
});
