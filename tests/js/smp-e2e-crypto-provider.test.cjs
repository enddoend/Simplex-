const test = require('node:test');
const assert = require('node:assert/strict');
const factory = require('../../assets/js/protocol/smp-e2e-crypto-provider.js');

function makeBackend(overrides = {}) {
  const calls = [];
  const backend = {
    algorithm: 'SimpleX-E2E-PQDR',
    curve: 'X448',
    kem: 'sntrup761',
    version: 'test-wasm-1',
    async selfTest() { calls.push('selfTest'); return { passed: true, algorithm: 'SimpleX-E2E-PQDR' }; },
    async randomBytes(n) { calls.push('randomBytes'); return new Uint8Array(n).fill(7); },
    async x448GenerateKeyPair() { calls.push('x448GenerateKeyPair'); return { publicKey: new Uint8Array(56), privateKey: new Uint8Array(56) }; },
    async x448DiffieHellman() { calls.push('x448DiffieHellman'); return new Uint8Array(56).fill(1); },
    async sntrup761GenerateKeyPair() { calls.push('sntrup761GenerateKeyPair'); return { publicKey: new Uint8Array(1158), privateKey: new Uint8Array(1763) }; },
    async sntrup761Encapsulate() { calls.push('sntrup761Encapsulate'); return { ciphertext: new Uint8Array(1039), sharedSecret: new Uint8Array(32).fill(2) }; },
    async sntrup761Decapsulate() { calls.push('sntrup761Decapsulate'); return new Uint8Array(32).fill(2); },
    async hkdfSha512(_ikm, _salt, _info, n) { calls.push('hkdfSha512'); return new Uint8Array(n).fill(3); },
    async aes256GcmEncrypt() { calls.push('aes256GcmEncrypt'); return { ciphertext: new Uint8Array([1]), tag: new Uint8Array(16) }; },
    async aes256GcmDecrypt() { calls.push('aes256GcmDecrypt'); return new Uint8Array([9]); },
    async destroy() { calls.push('destroy'); },
    ...overrides
  };
  return { backend, calls };
}

test('refuses missing or non-SimpleX cryptographic backends', () => {
  assert.throws(() => factory.create(null), /reviewed SimpleX/);
  const { backend } = makeBackend();
  backend.kem = 'ML-KEM';
  assert.throws(() => factory.create(backend), /do not match/);
});

test('requires a successful explicit backend self-test before crypto calls', async () => {
  const { backend, calls } = makeBackend();
  const crypto = factory.create(backend);
  await assert.rejects(crypto.randomBytes(32), /self-test has not passed/);
  await crypto.initialize();
  assert.equal(crypto.isReady(), true);
  assert.deepEqual(calls, ['selfTest']);
});

test('rejects failed or mismatched backend self-tests', async () => {
  for (const result of [{ passed: false, algorithm: 'SimpleX-E2E-PQDR' }, { passed: true, algorithm: 'other' }]) {
    const { backend } = makeBackend({ async selfTest() { return result; } });
    const crypto = factory.create(backend);
    await assert.rejects(crypto.initialize(), /self-test/);
    assert.equal(crypto.isReady(), false);
  }
});

test('validates X448 and SNTRUP761 key and shared-secret sizes', async () => {
  const { backend } = makeBackend();
  const crypto = factory.create(backend);
  await crypto.initialize();
  assert.equal((await crypto.x448GenerateKeyPair()).publicKey.length, 56);
  assert.equal((await crypto.x448DiffieHellman(new Uint8Array(56), new Uint8Array(56))).length, 56);
  assert.equal((await crypto.sntrup761GenerateKeyPair()).privateKey.length, 1763);
  assert.equal((await crypto.sntrup761Encapsulate(new Uint8Array(1158))).ciphertext.length, 1039);
  assert.equal((await crypto.sntrup761Decapsulate(new Uint8Array(1763), new Uint8Array(1039))).length, 32);
});

test('rejects malformed primitive output instead of passing it into the ratchet', async () => {
  const { backend } = makeBackend({
    async x448GenerateKeyPair() { return { publicKey: new Uint8Array(55), privateKey: new Uint8Array(56) }; }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(crypto.x448GenerateKeyPair(), /exactly 56 bytes/);
});

test('validates HKDF output, AES-GCM IV, key, and authentication tag sizes', async () => {
  const { backend } = makeBackend();
  const crypto = factory.create(backend);
  await crypto.initialize();
  assert.equal((await crypto.hkdfSha512(new Uint8Array([1]), new Uint8Array(0), new Uint8Array([2]), 96)).length, 96);
  const encrypted = await crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array([1]), new Uint8Array([2]));
  assert.equal(encrypted.tag.length, 16);
  assert.deepEqual(await crypto.aes256GcmDecrypt(new Uint8Array(32), new Uint8Array(16), encrypted.ciphertext, encrypted.tag, new Uint8Array([2])), new Uint8Array([9]));
  await assert.rejects(crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(12), new Uint8Array(1), new Uint8Array(0)), /exactly 16 bytes/);
  await assert.rejects(crypto.hkdfSha512(new Uint8Array(1), new Uint8Array(0), new Uint8Array(0), 16321), /between 1 and 16320/);
});


test('rejects later invalid inputs before invoking a backend operation', async () => {
  const { backend, calls } = makeBackend();
  const crypto = factory.create(backend);
  await crypto.initialize();
  const privateKey = new Uint8Array(56).fill(7);
  await assert.rejects(
    crypto.x448DiffieHellman(privateKey, new Uint8Array(55)),
    /X448 public key must contain exactly 56 bytes/
  );
  await assert.rejects(
    crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array([1]), null),
    /AES-GCM associated data must be binary/
  );
  assert.equal(calls.includes('x448DiffieHellman'), false);
  assert.equal(calls.includes('aes256GcmEncrypt'), false);
  assert.equal(privateKey.every((byte) => byte === 7), true);
});


test('bounds message and cryptographic context buffers before backend invocation', async () => {
  const { backend, calls } = makeBackend();
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(
    crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array(1048577), new Uint8Array(0)),
    /must not exceed 1048576 bytes/
  );
  await assert.rejects(
    crypto.aes256GcmDecrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array(1), new Uint8Array(16), new Uint8Array(65537)),
    /must not exceed 65536 bytes/
  );
  await assert.rejects(
    crypto.hkdfSha512(new Uint8Array(1), new Uint8Array(65537), new Uint8Array(0), 32),
    /must not exceed 65536 bytes/
  );
  assert.equal(calls.includes('aes256GcmEncrypt'), false);
  assert.equal(calls.includes('aes256GcmDecrypt'), false);
  assert.equal(calls.includes('hkdfSha512'), false);
});


test('rejects and zeroizes oversized AES-GCM backend outputs', async () => {
  let encryptedOutput;
  let decryptedOutput;
  const { backend } = makeBackend({
    async aes256GcmEncrypt() {
      encryptedOutput = { ciphertext: new Uint8Array(1048577).fill(4), tag: new Uint8Array(16).fill(5) };
      return encryptedOutput;
    },
    async aes256GcmDecrypt() {
      decryptedOutput = new Uint8Array(1048577).fill(6);
      return decryptedOutput;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(
    crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array(1), new Uint8Array(0)),
    /must not exceed 1048576 bytes/
  );
  await assert.rejects(
    crypto.aes256GcmDecrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array(1), new Uint8Array(16), new Uint8Array(0)),
    /must not exceed 1048576 bytes/
  );
  assert.equal(encryptedOutput.ciphertext.every((byte) => byte === 0), true);
  assert.equal(encryptedOutput.tag.every((byte) => byte === 0), true);
  assert.equal(decryptedOutput.every((byte) => byte === 0), true);
});

test('copies byte inputs and prevents use after backend destruction', async () => {
  const { backend, calls } = makeBackend();
  const crypto = factory.create(backend);
  await crypto.initialize();
  const privateKey = new Uint8Array(56).fill(4);
  await crypto.x448DiffieHellman(privateKey, new Uint8Array(56));
  privateKey.fill(0);
  await crypto.destroy();
  assert.equal(calls.at(-1), 'destroy');
  await assert.rejects(crypto.randomBytes(8), /destroyed/);
});


test('does not become ready when backend destruction races its asynchronous self-test', async () => {
  let releaseSelfTest;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const gate = new Promise((resolve) => { releaseSelfTest = resolve; });
  const { backend } = makeBackend({
    async selfTest() {
      notifyStarted();
      await gate;
      return { passed: true, algorithm: 'SimpleX-E2E-PQDR' };
    }
  });
  const crypto = factory.create(backend);
  const initialization = crypto.initialize();
  await started;
  await crypto.destroy();
  releaseSelfTest();
  await assert.rejects(initialization, /destroyed/);
  assert.equal(crypto.isReady(), false);
  await assert.rejects(crypto.randomBytes(8), /destroyed/);
});


test('rejects and zeroizes key material returned after backend destruction', async () => {
  let releaseOperation;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const gate = new Promise((resolve) => { releaseOperation = resolve; });
  const latePair = {
    publicKey: new Uint8Array(56).fill(4),
    privateKey: new Uint8Array(56).fill(9)
  };
  const { backend } = makeBackend({
    async x448GenerateKeyPair() {
      notifyStarted();
      await gate;
      return latePair;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const operation = crypto.x448GenerateKeyPair();
  await started;
  const teardown = crypto.destroy();
  assert.equal(crypto.isReady(), false);
  releaseOperation();
  await assert.rejects(operation, /destroyed/);
  await teardown;
  assert.equal(latePair.publicKey.every((byte) => byte === 0), true);
  assert.equal(latePair.privateKey.every((byte) => byte === 0), true);
});


test('zeroizes wrapper-owned input copies after crypto operations', async () => {
  let backendPrivateKey;
  const { backend } = makeBackend({
    async x448DiffieHellman(privateKey) {
      backendPrivateKey = privateKey;
      return new Uint8Array(56).fill(5);
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const callerPrivateKey = new Uint8Array(56).fill(8);
  await crypto.x448DiffieHellman(callerPrivateKey, new Uint8Array(56).fill(3));
  assert.ok(backendPrivateKey instanceof Uint8Array);
  assert.equal(backendPrivateKey.every((byte) => byte === 0), true);
  assert.equal(callerPrivateKey.every((byte) => byte === 8), true);
});


test('zeroizes temporary crypto inputs when a backend operation throws', async () => {
  let backendPrivateKey;
  const { backend } = makeBackend({
    async x448DiffieHellman(privateKey) {
      backendPrivateKey = privateKey;
      throw new Error('backend internal detail must not escape');
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const callerPrivateKey = new Uint8Array(56).fill(6);
  await assert.rejects(
    crypto.x448DiffieHellman(callerPrivateKey, new Uint8Array(56).fill(2)),
    /operation failed/
  );
  assert.ok(backendPrivateKey instanceof Uint8Array);
  assert.equal(backendPrivateKey.every((byte) => byte === 0), true);
  assert.equal(callerPrivateKey.every((byte) => byte === 6), true);
});


test('copies and zeroizes backend-owned private key output buffers', async () => {
  let backendPair;
  const { backend } = makeBackend({
    async x448GenerateKeyPair() {
      backendPair = {
        publicKey: new Uint8Array(56).fill(1),
        privateKey: new Uint8Array(56).fill(7)
      };
      return backendPair;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const pair = await crypto.x448GenerateKeyPair();
  assert.equal(pair.privateKey.every((byte) => byte === 7), true);
  assert.equal(pair.publicKey.every((byte) => byte === 1), true);
  assert.equal(backendPair.privateKey.every((byte) => byte === 0), true);
  assert.equal(backendPair.publicKey.every((byte) => byte === 0), true);
});

test('copies and zeroizes backend-owned shared secret output buffers', async () => {
  let backendSecret;
  const { backend } = makeBackend({
    async x448DiffieHellman() {
      backendSecret = new Uint8Array(56).fill(4);
      return backendSecret;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const secret = await crypto.x448DiffieHellman(new Uint8Array(56), new Uint8Array(56));
  assert.equal(secret.every((byte) => byte === 4), true);
  assert.equal(backendSecret.every((byte) => byte === 0), true);
});


test('copies and zeroizes backend output buffers across KEM, HKDF, AES-GCM and RNG', async () => {
  const captured = {};
  const { backend } = makeBackend({
    async sntrup761GenerateKeyPair() {
      captured.kemPair = {
        publicKey: new Uint8Array(1158).fill(11),
        privateKey: new Uint8Array(1763).fill(12)
      };
      return captured.kemPair;
    },
    async sntrup761Encapsulate() {
      captured.encapsulation = {
        ciphertext: new Uint8Array(1039).fill(13),
        sharedSecret: new Uint8Array(32).fill(14)
      };
      return captured.encapsulation;
    },
    async sntrup761Decapsulate() {
      captured.decapsulated = new Uint8Array(32).fill(15);
      return captured.decapsulated;
    },
    async hkdfSha512(_ikm, _salt, _info, length) {
      captured.hkdf = new Uint8Array(length).fill(16);
      return captured.hkdf;
    },
    async aes256GcmEncrypt() {
      captured.encrypted = {
        ciphertext: new Uint8Array([17]),
        tag: new Uint8Array(16).fill(19)
      };
      return captured.encrypted;
    },
    async aes256GcmDecrypt() {
      captured.plaintext = new Uint8Array([20]);
      return captured.plaintext;
    },
    async randomBytes(length) {
      captured.random = new Uint8Array(length).fill(23);
      return captured.random;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();

  const kemPair = await crypto.sntrup761GenerateKeyPair();
  assert.equal(kemPair.privateKey[0], 12);
  assert.equal(captured.kemPair.privateKey.every((byte) => byte === 0), true);
  assert.equal(captured.kemPair.publicKey.every((byte) => byte === 0), true);

  const encapsulated = await crypto.sntrup761Encapsulate(new Uint8Array(1158));
  assert.equal(encapsulated.sharedSecret[0], 14);
  assert.equal(captured.encapsulation.sharedSecret.every((byte) => byte === 0), true);
  assert.equal(captured.encapsulation.ciphertext.every((byte) => byte === 0), true);

  const decapsulated = await crypto.sntrup761Decapsulate(new Uint8Array(1763), new Uint8Array(1039));
  assert.equal(decapsulated[0], 15);
  assert.equal(captured.decapsulated.every((byte) => byte === 0), true);

  const derived = await crypto.hkdfSha512(new Uint8Array([1]), new Uint8Array(0), new Uint8Array(0), 32);
  assert.equal(derived[0], 16);
  assert.equal(captured.hkdf.every((byte) => byte === 0), true);

  const encrypted = await crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array([1]), new Uint8Array(0));
  assert.equal(encrypted.tag[0], 19);
  assert.equal(captured.encrypted.tag.every((byte) => byte === 0), true);
  assert.equal(captured.encrypted.ciphertext.every((byte) => byte === 0), true);

  const plaintext = await crypto.aes256GcmDecrypt(new Uint8Array(32), new Uint8Array(16), encrypted.ciphertext, encrypted.tag, new Uint8Array(0));
  assert.equal(plaintext[0], 20);
  assert.equal(captured.plaintext.every((byte) => byte === 0), true);

  const random = await crypto.randomBytes(8);
  assert.equal(random[0], 23);
  assert.equal(captured.random.every((byte) => byte === 0), true);
});


test('waits for active crypto calls and input zeroization before backend teardown', async () => {
  let releaseOperation;
  let notifyStarted;
  let backendDestroyed = false;
  let backendPrivateKey;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const gate = new Promise((resolve) => { releaseOperation = resolve; });
  const { backend, calls } = makeBackend({
    async x448DiffieHellman(privateKey) {
      backendPrivateKey = privateKey;
      notifyStarted();
      await gate;
      return new Uint8Array(56).fill(31);
    },
    async destroy() {
      assert.equal(backendPrivateKey.every((byte) => byte === 0), true);
      backendDestroyed = true;
      calls.push('destroy');
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const operation = crypto.x448DiffieHellman(new Uint8Array(56).fill(5), new Uint8Array(56).fill(6));
  await started;
  const teardown = crypto.destroy();
  assert.equal(crypto.isReady(), false);
  assert.equal(backendDestroyed, false);
  releaseOperation();
  await assert.rejects(operation, /destroyed/);
  await teardown;
  assert.equal(backendDestroyed, true);
  assert.equal(calls.at(-1), 'destroy');
});


test('rejects crypto calls after destruction without invoking the backend', async () => {
  let dhCalls = 0;
  const { backend } = makeBackend({
    async x448DiffieHellman() {
      dhCalls += 1;
      return new Uint8Array(56).fill(9);
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await crypto.destroy();
  await assert.rejects(
    crypto.x448DiffieHellman(new Uint8Array(56).fill(3), new Uint8Array(56).fill(4)),
    /destroyed/
  );
  assert.equal(dhCalls, 0);
  assert.equal(crypto.isReady(), false);
});

test('rejects AES-GCM ciphertext whose length differs from plaintext and wipes backend output', async () => {
  let backendOutput;
  const { backend } = makeBackend({
    async aes256GcmEncrypt() {
      backendOutput = {
        ciphertext: new Uint8Array([1]),
        tag: new Uint8Array(16).fill(9)
      };
      return backendOutput;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(
    crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array([4, 5]), new Uint8Array(0)),
    /exactly 2 bytes/
  );
  assert.equal(backendOutput.ciphertext.every((byte) => byte === 0), true);
  assert.equal(backendOutput.tag.every((byte) => byte === 0), true);
});

test('rejects AES-GCM plaintext whose length differs from ciphertext and wipes backend output', async () => {
  let backendPlaintext;
  const { backend } = makeBackend({
    async aes256GcmDecrypt() {
      backendPlaintext = new Uint8Array([7]);
      return backendPlaintext;
    }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(
    crypto.aes256GcmDecrypt(
      new Uint8Array(32), new Uint8Array(16), new Uint8Array([1, 2]), new Uint8Array(16), new Uint8Array(0)
    ),
    /exactly 2 bytes/
  );
  assert.equal(backendPlaintext.every((byte) => byte === 0), true);
});

test('allows AES-GCM to authenticate and decrypt an empty ciphertext', async () => {
  const { backend } = makeBackend({
    async aes256GcmDecrypt() { return new Uint8Array(0); }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  const plaintext = await crypto.aes256GcmDecrypt(
    new Uint8Array(32), new Uint8Array(16), new Uint8Array(0), new Uint8Array(16), new Uint8Array(0)
  );
  assert.equal(plaintext.byteLength, 0);
});


test('rejects accessor-backed key output without invoking getters and wipes data fields', async () => {
  let getterCalls = 0;
  const privateKey = new Uint8Array(56).fill(7);
  const backendPair = { privateKey };
  Object.defineProperty(backendPair, 'publicKey', { enumerable: true, get() { getterCalls += 1; return new Uint8Array(56); } });
  const { backend } = makeBackend({ async x448GenerateKeyPair() { return backendPair; } });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(crypto.x448GenerateKeyPair(), /own data property/);
  assert.equal(getterCalls, 0);
  assert.equal(privateKey.every((byte) => byte === 0), true);
});

test('rejects accessor-backed AES-GCM outputs without invoking getters', async () => {
  let getterCalls = 0;
  const ciphertext = new Uint8Array([1]);
  const backendOutput = { ciphertext };
  Object.defineProperty(backendOutput, 'tag', { enumerable: true, get() { getterCalls += 1; return new Uint8Array(16); } });
  const { backend } = makeBackend({ async aes256GcmEncrypt() { return backendOutput; } });
  const crypto = factory.create(backend);
  await crypto.initialize();
  await assert.rejects(crypto.aes256GcmEncrypt(new Uint8Array(32), new Uint8Array(16), new Uint8Array([4]), new Uint8Array(0)), /own data property/);
  assert.equal(getterCalls, 0);
  assert.equal(ciphertext.every((byte) => byte === 0), true);
});


test('rejects accessor-backed self-test metadata without executing getters', async () => {
  let getterCalls = 0;
  const selfTestResult = { algorithm: 'SimpleX-E2E-PQDR' };
  Object.defineProperty(selfTestResult, 'passed', { enumerable: true, get() { getterCalls += 1; return true; } });
  const { backend } = makeBackend({ async selfTest() { return selfTestResult; } });
  const crypto = factory.create(backend);
  await assert.rejects(crypto.initialize(), /own data properties/);
  assert.equal(getterCalls, 0);
  assert.equal(crypto.isReady(), false);
});


test('rejects accessor-backed backend metadata without executing getters', () => {
  let getterCalls = 0;
  const backend = makeBackend().backend;
  Object.defineProperty(backend, 'algorithm', { enumerable: true, get() { getterCalls += 1; return 'SimpleX-E2E-PQDR'; } });
  assert.throws(() => factory.create(backend), /own data property/);
  assert.equal(getterCalls, 0);
});

test('rejects accessor-backed backend methods without executing getters', () => {
  let getterCalls = 0;
  const backend = makeBackend().backend;
  Object.defineProperty(backend, 'x448GenerateKeyPair', { enumerable: true, get() { getterCalls += 1; return async () => ({ publicKey: new Uint8Array(56), privateKey: new Uint8Array(56) }); } });
  assert.throws(() => factory.create(backend), /own data property/);
  assert.equal(getterCalls, 0);
});

test('uses captured backend methods even if backend properties are later replaced', async () => {
  let originalCalls = 0;
  let replacementCalls = 0;
  const { backend } = makeBackend({
    async randomBytes(length) { originalCalls += 1; return new Uint8Array(length).fill(41); }
  });
  const crypto = factory.create(backend);
  await crypto.initialize();
  backend.randomBytes = async (length) => { replacementCalls += 1; return new Uint8Array(length).fill(42); };
  const result = await crypto.randomBytes(4);
  assert.deepEqual(Array.from(result), [41, 41, 41, 41]);
  assert.equal(originalCalls, 1);
  assert.equal(replacementCalls, 0);
});
