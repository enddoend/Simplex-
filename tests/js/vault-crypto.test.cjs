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

test('derives scoped non-exportable-session SQLCipher keys and wipes callback bytes', async () => {
  const envelope = await vault.sealRecord('vault/check', { purpose: 'pfcc-vault-check', version: 1 }, passphrase, webcrypto);
  const session = await vault.createSession('vault/check', envelope, passphrase, webcrypto);
  const salt = new Uint8Array(32).fill(7);
  let first;
  const value = await session.withDerivedKey(salt, 'pfcc-simplex/sqlcipher/database-key/v1/creator_a', async (key) => {
    assert.equal(key.byteLength, 32);
    first = key;
    return Array.from(key);
  });
  assert.ok(value.some((byte) => byte !== 0));
  assert.equal(first.every((byte) => byte === 0), true);
  let second;
  await session.withDerivedKey(salt, 'pfcc-simplex/sqlcipher/database-key/v1/creator_b', async (key) => {
    second = Array.from(key);
  });
  assert.notDeepEqual(value, second);
  session.close();
  await assert.rejects(session.withDerivedKey(salt, 'pfcc-simplex/sqlcipher/database-key/v1/creator_a', async () => true), /locked/);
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

test('round-trips binary protocol keys, ArrayBuffers and 64-bit BigInt values', async () => {
  const value = {
    key: new Uint8Array([0, 1, 127, 255]),
    buffer: new Uint8Array([9, 8, 7]).buffer,
    messageId: 0x0102030405060708n,
    nested: { previousHash: new Uint8Array(32).fill(4) }
  };
  const envelope = await vault.sealRecord('simplex/ratchet/typed', value, passphrase, webcrypto);
  const restored = await vault.openRecord('simplex/ratchet/typed', envelope, passphrase, webcrypto);
  assert.deepEqual(restored.key, value.key);
  assert.ok(restored.key instanceof Uint8Array);
  assert.ok(restored.buffer instanceof ArrayBuffer);
  assert.deepEqual(new Uint8Array(restored.buffer), new Uint8Array(value.buffer));
  assert.equal(restored.messageId, value.messageId);
  assert.ok(restored.nested.previousHash instanceof Uint8Array);
  assert.deepEqual(restored.nested.previousHash, value.nested.previousHash);
});


test('best-effort clears transient plaintext buffers after seal and open operations', async () => {
  const sealedInputs = [];
  const decryptedOutputs = [];
  const subtle = {
    importKey: (...args) => webcrypto.subtle.importKey(...args),
    deriveKey: (...args) => webcrypto.subtle.deriveKey(...args),
    deriveBits: (...args) => webcrypto.subtle.deriveBits(...args),
    async encrypt(...args) {
      sealedInputs.push(args[2]);
      return webcrypto.subtle.encrypt(...args);
    },
    async decrypt(...args) {
      const plaintext = await webcrypto.subtle.decrypt(...args);
      decryptedOutputs.push(new Uint8Array(plaintext));
      return plaintext;
    }
  };
  const provider = {
    subtle,
    getRandomValues: (target) => webcrypto.getRandomValues(target)
  };

  const envelope = await vault.sealRecord('vault/check', { secret: 'temporary plaintext' }, passphrase, provider);
  assert.equal(sealedInputs.length, 1);
  assert.equal(sealedInputs[0].every((byte) => byte === 0), true);

  const opened = await vault.openRecord('vault/check', envelope, passphrase, provider);
  assert.deepEqual(opened, { secret: 'temporary plaintext' });
  assert.equal(decryptedOutputs.length, 1);
  assert.equal(decryptedOutputs[0].every((byte) => byte === 0), true);

  const session = await vault.createSession('vault/check', envelope, passphrase, provider);
  assert.equal(decryptedOutputs[1].every((byte) => byte === 0), true);
  const record = await session.seal('simplex/pending/one', { payload: 'session plaintext' });
  assert.equal(sealedInputs[1].every((byte) => byte === 0), true);
  assert.deepEqual(await session.open('simplex/pending/one', record), { payload: 'session plaintext' });
  assert.equal(decryptedOutputs[2].every((byte) => byte === 0), true);
  session.close();
});
