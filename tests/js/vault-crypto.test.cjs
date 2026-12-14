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

test('creates a non-exportable key session from the vault check record', async () => {
  const check = { purpose: 'pfcc-vault-check', version: 1 };
  const envelope = await vault.sealRecord('vault/check', check, passphrase, webcrypto);
  const session = await vault.createSession('vault/check', envelope, passphrase, webcrypto);
  assert.deepEqual(session.checkRecord, check);
  const record = await session.seal('simplex/ratchet/contact-a', { counter: 9, chainKey: 'secret' });
  assert.deepEqual(await session.open('simplex/ratchet/contact-a', record), { counter: 9, chainKey: 'secret' });
  await assert.rejects(vault.createSession('vault/check', envelope, 'wrong passphrase value', webcrypto), /authentication failed/);
  session.close();
  await assert.rejects(session.open('simplex/ratchet/contact-a', record), /locked/);
});

test('session records are bound to their record ID and session salt', async () => {
  const envelope = await vault.sealRecord('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase, webcrypto);
  const session = await vault.createSession('vault/check', envelope, passphrase, webcrypto);
  const record = await session.seal('simplex/contact/a', { state: 'active' });
  await assert.rejects(session.open('simplex/contact/b', record), /authentication failed/);
  const other = await vault.sealRecord('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase, webcrypto);
  const otherSession = await vault.createSession('vault/check', other, passphrase, webcrypto);
  await assert.rejects(otherSession.open('simplex/contact/a', record), /not encrypted for this vault session/);
  session.close();
  otherSession.close();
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
  envelope.ciphertext = (envelope.ciphertext.startsWith('A') ? 'B' : 'A') + envelope.ciphertext.slice(1);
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
