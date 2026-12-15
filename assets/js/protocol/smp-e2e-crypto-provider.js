(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSimpleXE2ECryptoProvider = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIZES = Object.freeze({
    X448_PUBLIC: 56, X448_PRIVATE: 56, X448_SHARED: 56,
    SNTRUP761_PUBLIC: 1158, SNTRUP761_PRIVATE: 1763,
    SNTRUP761_CIPHERTEXT: 1039, KEM_SHARED: 32,
    AES256_KEY: 32, AES_GCM_IV: 16, AES_GCM_TAG: 16,
    MAX_MESSAGE_BYTES: 1048576, MAX_AAD_BYTES: 65536, MAX_KDF_CONTEXT_BYTES: 65536
  });
  const REQUIRED_METHODS = Object.freeze([
    'selfTest', 'randomBytes', 'x448GenerateKeyPair', 'x448DiffieHellman',
    'sntrup761GenerateKeyPair', 'sntrup761Encapsulate', 'sntrup761Decapsulate',
    'hkdfSha512', 'aes256GcmEncrypt', 'aes256GcmDecrypt'
  ]);

  function bytes(value, label, exactLength, maximumLength) {
    let result;
    if (value instanceof Uint8Array) result = value;
    else if (value instanceof ArrayBuffer) result = new Uint8Array(value);
    else if (ArrayBuffer.isView(value)) result = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else throw new TypeError(label + ' must be binary data.');
    if (maximumLength !== undefined && result.byteLength > maximumLength) {
      throw new RangeError(label + ' must not exceed ' + maximumLength + ' bytes.');
    }
    if (exactLength !== undefined && result.byteLength !== exactLength) {
      throw new RangeError(label + ' must contain exactly ' + exactLength + ' bytes.');
    }
    return new Uint8Array(result);
  }

  function binaryLength(value, label) {
    if (value instanceof Uint8Array) return value.byteLength;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    throw new TypeError(label + ' must be binary data.');
  }

  function outputField(value, name, label) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(label + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function backendField(value, name, label, optional) {
    const descriptor = Object.getOwnPropertyDescriptor(value, name);
    if (!descriptor && optional) return undefined;
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError(label + ' must be an own data property.');
    }
    return descriptor.value;
  }

  function providerError(message) {
    return new Error('SimpleX E2EE crypto provider: ' + message);
  }

  function create(provider) {
    if (!provider || typeof provider !== 'object') throw new TypeError('A reviewed SimpleX cryptographic backend is required.');
    // Capture backend metadata and methods once. Accessor-backed properties are
    // rejected so merely validating an injected backend cannot execute code.
    const metadata = Object.freeze({
      algorithm: backendField(provider, 'algorithm', 'Crypto backend algorithm'),
      curve: backendField(provider, 'curve', 'Crypto backend curve'),
      kem: backendField(provider, 'kem', 'Crypto backend KEM'),
      version: backendField(provider, 'version', 'Crypto backend version')
    });
    if (metadata.algorithm !== 'SimpleX-E2E-PQDR' || metadata.curve !== 'X448' || metadata.kem !== 'sntrup761') {
      throw new TypeError('Crypto backend algorithms do not match the SimpleX E2E profile.');
    }
    if (typeof metadata.version !== 'string' || metadata.version.length < 1 || metadata.version.length > 64) {
      throw new TypeError('Crypto backend version metadata is required.');
    }
    const methods = Object.create(null);
    for (const method of REQUIRED_METHODS) {
      methods[method] = backendField(provider, method, 'Crypto backend method ' + method);
      if (typeof methods[method] !== 'function') throw new TypeError('Crypto backend is missing required method: ' + method + '.');
    }
    const destroyBackend = backendField(provider, 'destroy', 'Crypto backend destroy method', true);
    if (destroyBackend !== undefined && typeof destroyBackend !== 'function') {
      throw new TypeError('Crypto backend destroy method must be a function.');
    }

    let initialized = false;
    let initializing = null;
    let destroyed = false;
    let destroying = null;
    const activeOperations = new Set();

    function assertReady() {
      if (destroyed) throw providerError('backend has been destroyed.');
      if (!initialized) throw providerError('backend self-test has not passed.');
    }

    async function initialize() {
      if (destroyed) throw providerError('backend has been destroyed.');
      if (initialized) return Object.freeze({ ready: true, version: metadata.version });
      if (initializing) return initializing;
      initializing = (async function () {
        let result;
        try { result = await methods.selfTest.call(provider); }
        catch (error) { throw providerError('self-test failed.'); }
        // Destruction may race an asynchronous self-test. Never allow a late
        // self-test result to resurrect a backend after its owner has closed it.
        if (destroyed) throw providerError('backend has been destroyed.');
        if (!result || typeof result !== 'object' || Array.isArray(result)) {
          throw providerError('self-test did not return a valid result.');
        }
        // Treat self-test metadata as untrusted backend output too: reading
        // accessor properties could execute backend-controlled code here.
        let passed;
        let algorithm;
        try {
          passed = outputField(result, 'passed', 'Self-test passed flag');
          algorithm = outputField(result, 'algorithm', 'Self-test algorithm');
        } catch (error) {
          throw providerError('self-test result must contain own data properties.');
        }
        if (passed !== true || algorithm !== 'SimpleX-E2E-PQDR') {
          throw providerError('self-test did not confirm the required algorithm profile.');
        }
        initialized = true;
        return Object.freeze({ ready: true, version: provider.version });
      })();
      try { return await initializing; }
      finally { initializing = null; }
    }

    function wipeLateOutput(value, seen) {
      if (!value || (typeof value !== 'object' && typeof value !== 'function')) return;
      const visited = seen || new WeakSet();
      if (visited.has(value)) return;
      visited.add(value);
      try {
        if (value instanceof ArrayBuffer) {
          new Uint8Array(value).fill(0);
          return;
        }
        if (ArrayBuffer.isView(value)) {
          new Uint8Array(value.buffer, value.byteOffset, value.byteLength).fill(0);
          return;
        }
        const descriptors = Object.getOwnPropertyDescriptors(value);
        for (const descriptor of Object.values(descriptors)) {
          if (Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
            wipeLateOutput(descriptor.value, visited);
          }
        }
      } catch (error) {
        // Best effort: never expose a late result after destruction, even if
        // a backend returns an exotic object that cannot be zeroized.
      }
    }

    async function call(method, args) {
      let finishOperation;
      let trackedOperation = null;
      let operationStarted = false;
      let result;
      try {
        // Validate readiness before registering work, but still enter finally
        // so wrapper-owned input copies are erased when the provider is locked.
        assertReady();
        trackedOperation = new Promise((resolve) => { finishOperation = resolve; });
        activeOperations.add(trackedOperation);
        operationStarted = true;
        result = await methods[method].apply(provider, args);
        // A primitive may finish after destroy() has locked the backend. Reject
        // its result and erase any returned key material before it can escape.
        if (destroyed) {
          wipeLateOutput(result);
          throw providerError('backend has been destroyed.');
        }
        return result;
      } catch (error) {
        if (!operationStarted) throw error;
        // Destruction takes precedence over backend errors from an operation
        // that was still pending when the owner locked the provider.
        if (destroyed) throw providerError('backend has been destroyed.');
        throw providerError(method + ' operation failed.');
      } finally {
        // args contains wrapper-owned copies, never the caller's buffers.
        // Clear those copies even if readiness validation rejected the call.
        for (const argument of args) wipeLateOutput(argument);
        if (trackedOperation) {
          activeOperations.delete(trackedOperation);
          finishOperation();
        }
      }
    }


    async function callBytes(method, specifications, trailingArguments) {
      const copied = [];
      try {
        for (const specification of specifications) {
          copied.push(bytes(specification.value, specification.label, specification.exactLength, specification.maximumLength));
        }
        if (Array.isArray(trailingArguments)) copied.push(...trailingArguments);
      } catch (error) {
        // A later argument may fail validation after earlier secrets were copied.
        // Erase every copy already allocated before propagating the validation error.
        for (const value of copied) wipeLateOutput(value);
        throw error;
      }
      return call(method, copied);
    }

    async function x448GenerateKeyPair() {
      const pair = await call('x448GenerateKeyPair', []);
      if (!pair || typeof pair !== 'object') throw providerError('X448 key-pair output is invalid.');
      try {
        return Object.freeze({
          publicKey: bytes(outputField(pair, 'publicKey', 'X448 public key'), 'X448 public key', SIZES.X448_PUBLIC),
          privateKey: bytes(outputField(pair, 'privateKey', 'X448 private key'), 'X448 private key', SIZES.X448_PRIVATE)
        });
      } finally {
        // Backend-owned output buffers are copied for the caller, then erased.
        wipeLateOutput(pair);
      }
    }

    async function x448DiffieHellman(privateKey, publicKey) {
      const secret = await callBytes('x448DiffieHellman', [
        { value: privateKey, label: 'X448 private key', exactLength: SIZES.X448_PRIVATE },
        { value: publicKey, label: 'X448 public key', exactLength: SIZES.X448_PUBLIC }
      ]);
      try { return bytes(secret, 'X448 shared secret', SIZES.X448_SHARED); }
      finally { wipeLateOutput(secret); }
    }

    async function sntrup761GenerateKeyPair() {
      const pair = await call('sntrup761GenerateKeyPair', []);
      if (!pair || typeof pair !== 'object') throw providerError('SNTRUP761 key-pair output is invalid.');
      try {
        return Object.freeze({
          publicKey: bytes(outputField(pair, 'publicKey', 'SNTRUP761 public key'), 'SNTRUP761 public key', SIZES.SNTRUP761_PUBLIC),
          privateKey: bytes(outputField(pair, 'privateKey', 'SNTRUP761 private key'), 'SNTRUP761 private key', SIZES.SNTRUP761_PRIVATE)
        });
      } finally {
        wipeLateOutput(pair);
      }
    }

    async function sntrup761Encapsulate(publicKey) {
      const result = await callBytes('sntrup761Encapsulate', [
        { value: publicKey, label: 'SNTRUP761 public key', exactLength: SIZES.SNTRUP761_PUBLIC }
      ]);
      if (!result || typeof result !== 'object') throw providerError('SNTRUP761 encapsulation output is invalid.');
      try {
        return Object.freeze({
          ciphertext: bytes(outputField(result, 'ciphertext', 'SNTRUP761 ciphertext'), 'SNTRUP761 ciphertext', SIZES.SNTRUP761_CIPHERTEXT),
          sharedSecret: bytes(outputField(result, 'sharedSecret', 'SNTRUP761 shared secret'), 'SNTRUP761 shared secret', SIZES.KEM_SHARED)
        });
      } finally {
        wipeLateOutput(result);
      }
    }

    async function sntrup761Decapsulate(privateKey, ciphertext) {
      const secret = await callBytes('sntrup761Decapsulate', [
        { value: privateKey, label: 'SNTRUP761 private key', exactLength: SIZES.SNTRUP761_PRIVATE },
        { value: ciphertext, label: 'SNTRUP761 ciphertext', exactLength: SIZES.SNTRUP761_CIPHERTEXT }
      ]);
      try { return bytes(secret, 'SNTRUP761 shared secret', SIZES.KEM_SHARED); }
      finally { wipeLateOutput(secret); }
    }

    async function hkdfSha512(ikm, salt, info, outputLength) {
      if (!Number.isInteger(outputLength) || outputLength < 1 || outputLength > 16320) {
        throw new RangeError('HKDF-SHA512 output length must be between 1 and 16320 bytes.');
      }
      const result = await callBytes('hkdfSha512', [
        { value: ikm, label: 'HKDF input key material', maximumLength: SIZES.MAX_MESSAGE_BYTES },
        { value: salt, label: 'HKDF salt', maximumLength: SIZES.MAX_KDF_CONTEXT_BYTES },
        { value: info, label: 'HKDF info', maximumLength: SIZES.MAX_KDF_CONTEXT_BYTES }
      ], [outputLength]);
      try { return bytes(result, 'HKDF-SHA512 output', outputLength); }
      finally { wipeLateOutput(result); }
    }

    async function aes256GcmEncrypt(key, iv, plaintext, associatedData) {
      const plaintextLength = binaryLength(plaintext, 'AES-GCM plaintext');
      if (plaintextLength > SIZES.MAX_MESSAGE_BYTES) {
        throw new RangeError('AES-GCM plaintext must not exceed ' + SIZES.MAX_MESSAGE_BYTES + ' bytes.');
      }
      const result = await callBytes('aes256GcmEncrypt', [
        { value: key, label: 'AES-256 key', exactLength: SIZES.AES256_KEY },
        { value: iv, label: 'AES-GCM IV', exactLength: SIZES.AES_GCM_IV },
        { value: plaintext, label: 'AES-GCM plaintext', maximumLength: SIZES.MAX_MESSAGE_BYTES },
        { value: associatedData, label: 'AES-GCM associated data', maximumLength: SIZES.MAX_AAD_BYTES }
      ]);
      if (!result || typeof result !== 'object') throw providerError('AES-GCM encryption output is invalid.');
      try {
        return Object.freeze({
          ciphertext: bytes(outputField(result, 'ciphertext', 'AES-GCM ciphertext'), 'AES-GCM ciphertext', plaintextLength, SIZES.MAX_MESSAGE_BYTES),
          tag: bytes(outputField(result, 'tag', 'AES-GCM authentication tag'), 'AES-GCM authentication tag', SIZES.AES_GCM_TAG)
        });
      } finally {
        wipeLateOutput(result);
      }
    }

    async function aes256GcmDecrypt(key, iv, ciphertext, tag, associatedData) {
      const ciphertextLength = binaryLength(ciphertext, 'AES-GCM ciphertext');
      if (ciphertextLength > SIZES.MAX_MESSAGE_BYTES) {
        throw new RangeError('AES-GCM ciphertext must not exceed ' + SIZES.MAX_MESSAGE_BYTES + ' bytes.');
      }
      const plaintext = await callBytes('aes256GcmDecrypt', [
        { value: key, label: 'AES-256 key', exactLength: SIZES.AES256_KEY },
        { value: iv, label: 'AES-GCM IV', exactLength: SIZES.AES_GCM_IV },
        { value: ciphertext, label: 'AES-GCM ciphertext', maximumLength: SIZES.MAX_MESSAGE_BYTES },
        { value: tag, label: 'AES-GCM authentication tag', exactLength: SIZES.AES_GCM_TAG },
        { value: associatedData, label: 'AES-GCM associated data', maximumLength: SIZES.MAX_AAD_BYTES }
      ]);
      try { return bytes(plaintext, 'AES-GCM plaintext', ciphertextLength, SIZES.MAX_MESSAGE_BYTES); }
      finally { wipeLateOutput(plaintext); }
    }

    async function randomBytes(length) {
      if (!Number.isInteger(length) || length < 1 || length > 65536) {
        throw new RangeError('Random byte count must be between 1 and 65536.');
      }
      const result = await call('randomBytes', [length]);
      try { return bytes(result, 'Cryptographic random output', length); }
      finally { wipeLateOutput(result); }
    }

    async function destroy() {
      if (destroying) return destroying;
      if (destroyed) return;
      destroyed = true;
      initialized = false;
      const pending = Array.from(activeOperations);
      // Self-test completion is guarded by the destroyed flag. Do not wait for
      // it here: a self-test may be externally gated and teardown must remain
      // non-blocking while preventing the provider from becoming ready again.
      destroying = (async function () {
        // Keep the backend alive until in-flight operations have completed
        // and their wrapper-owned input copies have been zeroized.
        await Promise.allSettled(pending);
        if (destroyBackend) {
          try { await destroyBackend.call(provider); } catch (error) { /* best-effort backend teardown */ }
        }
      })();
      return destroying;
    }

    return Object.freeze({
      initialize,
      isReady: () => initialized && !destroyed,
      version: metadata.version,
      sizes: SIZES,
      x448GenerateKeyPair,
      x448DiffieHellman,
      sntrup761GenerateKeyPair,
      sntrup761Encapsulate,
      sntrup761Decapsulate,
      hkdfSha512,
      aes256GcmEncrypt,
      aes256GcmDecrypt,
      randomBytes,
      destroy
    });
  }

  return Object.freeze({ create, sizes: SIZES, requiredMethods: REQUIRED_METHODS });
});
