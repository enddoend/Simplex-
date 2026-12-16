(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCVaultCrypto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;
  const ITERATIONS = 600000;
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const MAX_RECORD_BYTES = 2 * 1024 * 1024;
  const CONTEXT = 'pfcc-browser-vault:v1';
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const SERIAL_TYPE = '__pfccVaultSerializedType';

  function serializeValue(value) {
    return JSON.stringify(value, function (_key, item) {
      if (typeof item === 'bigint') {
        return { [SERIAL_TYPE]: 'BigInt', value: item.toString(10) };
      }
      if (item instanceof Uint8Array) {
        return { [SERIAL_TYPE]: 'Uint8Array', value: bytesToBase64Url(item) };
      }
      if (item instanceof ArrayBuffer) {
        return { [SERIAL_TYPE]: 'ArrayBuffer', value: bytesToBase64Url(new Uint8Array(item)) };
      }
      return item;
    });
  }

  function deserializeValue(serialized) {
    return JSON.parse(serialized, function (_key, item) {
      if (!item || typeof item !== 'object' || !Object.prototype.hasOwnProperty.call(item, SERIAL_TYPE)) return item;
      if (item[SERIAL_TYPE] === 'BigInt' && typeof item.value === 'string' && /^-?\d+$/.test(item.value)) {
        return BigInt(item.value);
      }
      if (item[SERIAL_TYPE] === 'Uint8Array' && typeof item.value === 'string') {
        return base64UrlToBytes(item.value);
      }
      if (item[SERIAL_TYPE] === 'ArrayBuffer' && typeof item.value === 'string') {
        return base64UrlToBytes(item.value).buffer;
      }
      throw new TypeError('Unsupported or malformed typed value in vault record.');
    });
  }

  function bytesToBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(value) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new TypeError('Invalid vault encoding.');
    }
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  function assertCrypto(provider) {
    if (!provider || !provider.subtle || typeof provider.getRandomValues !== 'function') {
      throw new Error('Web Crypto is required for the local vault.');
    }
  }

  function assertRecordId(recordId) {
    if (typeof recordId !== 'string' || recordId.length < 1 || recordId.length > 128) {
      throw new TypeError('Record ID must contain between 1 and 128 characters.');
    }
  }

  function assertPassphrase(passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 12) {
      throw new TypeError('Use a passphrase with at least 12 characters.');
    }
  }

  async function deriveKey(passphrase, salt, provider) {
    const passwordBytes = encoder.encode(passphrase);
    try {
      const material = await provider.subtle.importKey(
        'raw',
        passwordBytes,
        'PBKDF2',
        false,
        ['deriveKey']
      );
      return await provider.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
        material,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    } finally {
      passwordBytes.fill(0);
    }
  }

  async function deriveHkdfRoot(passphrase, salt, provider) {
    const passwordBytes = encoder.encode(passphrase);
    let raw = null;
    try {
      const material = await provider.subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveBits']);
      raw = new Uint8Array(await provider.subtle.deriveBits(
        { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
        material,
        256
      ));
      return await provider.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits']);
    } finally {
      passwordBytes.fill(0);
      if (raw) raw.fill(0);
    }
  }

  function associatedData(recordId) {
    return encoder.encode(CONTEXT + ':' + recordId);
  }

  async function sealRecord(recordId, value, passphrase, provider) {
    assertRecordId(recordId);
    assertPassphrase(passphrase);
    assertCrypto(provider);

    const serialized = serializeValue(value);
    if (typeof serialized !== 'string') throw new TypeError('Vault value must be JSON-serializable.');
    const plaintext = encoder.encode(serialized);
    try {
      if (plaintext.byteLength > MAX_RECORD_BYTES) throw new RangeError('Vault record is too large.');
      const salt = provider.getRandomValues(new Uint8Array(SALT_BYTES));
      const iv = provider.getRandomValues(new Uint8Array(IV_BYTES));
      const key = await deriveKey(passphrase, salt, provider);
      const ciphertext = await provider.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(recordId), tagLength: 128 },
        key,
        plaintext
      );
      return {
        version: VERSION,
        kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: bytesToBase64Url(salt) },
        cipher: { name: 'AES-GCM', iv: bytesToBase64Url(iv), tagLength: 128 },
        ciphertext: bytesToBase64Url(new Uint8Array(ciphertext))
      };
    } finally {
      // Best-effort clearing; JavaScript strings and Web Crypto internal copies cannot be zeroized.
      plaintext.fill(0);
    }
  }

  async function openRecord(recordId, envelope, passphrase, provider) {
    assertRecordId(recordId);
    assertPassphrase(passphrase);
    assertCrypto(provider);

    if (!envelope || envelope.version !== VERSION ||
        !envelope.kdf || envelope.kdf.name !== 'PBKDF2' ||
        envelope.kdf.hash !== 'SHA-256' || envelope.kdf.iterations !== ITERATIONS ||
        !envelope.cipher || envelope.cipher.name !== 'AES-GCM' ||
        envelope.cipher.tagLength !== 128) {
      throw new TypeError('Unsupported or malformed vault envelope.');
    }

    const salt = base64UrlToBytes(envelope.kdf.salt);
    const iv = base64UrlToBytes(envelope.cipher.iv);
    const ciphertext = base64UrlToBytes(envelope.ciphertext);
    if (salt.byteLength !== SALT_BYTES || iv.byteLength !== IV_BYTES ||
        ciphertext.byteLength < 16 || ciphertext.byteLength > MAX_RECORD_BYTES + 16) {
      throw new TypeError('Malformed vault envelope data.');
    }

    const key = await deriveKey(passphrase, salt, provider);
    let plaintext;
    try {
      plaintext = await provider.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(recordId), tagLength: 128 },
        key,
        ciphertext
      );
    } catch (error) {
      throw new Error('Unable to unlock vault record: incorrect passphrase or damaged data.');
    }

    try {
      return deserializeValue(decoder.decode(plaintext));
    } catch (error) {
      throw new Error('Vault record is not valid UTF-8 JSON.');
    } finally {
      new Uint8Array(plaintext).fill(0);
    }
  }


  async function createSession(recordId, checkEnvelope, passphrase, provider) {
    assertRecordId(recordId);
    assertPassphrase(passphrase);
    assertCrypto(provider);
    if (!checkEnvelope || !checkEnvelope.kdf || typeof checkEnvelope.kdf.salt !== 'string') {
      throw new TypeError('A valid vault check envelope is required.');
    }
    const salt = base64UrlToBytes(checkEnvelope.kdf.salt);
    if (salt.byteLength !== SALT_BYTES) throw new TypeError('Malformed vault session salt.');
    const key = await deriveKey(passphrase, salt, provider);
    const hkdfRoot = await deriveHkdfRoot(passphrase, salt, provider);
    const check = await openRecordWithKey(recordId, checkEnvelope, key, salt, provider);
    return createKeySession(key, salt, provider, check, hkdfRoot);
  }

  async function openRecordWithKey(recordId, envelope, key, sessionSalt, provider) {
    assertRecordId(recordId);
    if (!envelope || envelope.version !== VERSION ||
        !envelope.kdf || envelope.kdf.name !== 'PBKDF2' ||
        envelope.kdf.hash !== 'SHA-256' || envelope.kdf.iterations !== ITERATIONS ||
        envelope.kdf.salt !== bytesToBase64Url(sessionSalt) ||
        !envelope.cipher || envelope.cipher.name !== 'AES-GCM' || envelope.cipher.tagLength !== 128) {
      throw new TypeError('Record is not encrypted for this vault session.');
    }
    const iv = base64UrlToBytes(envelope.cipher.iv);
    const ciphertext = base64UrlToBytes(envelope.ciphertext);
    if (iv.byteLength !== IV_BYTES || ciphertext.byteLength < 16 || ciphertext.byteLength > MAX_RECORD_BYTES + 16) {
      throw new TypeError('Malformed vault envelope data.');
    }
    let plaintext;
    try {
      plaintext = await provider.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(recordId), tagLength: 128 },
        key,
        ciphertext
      );
    } catch (error) {
      throw new Error('Unable to open session record: authentication failed.');
    }
    try {
      return deserializeValue(decoder.decode(plaintext));
    } catch (error) {
      throw new Error('Vault record is not valid UTF-8 JSON.');
    } finally {
      new Uint8Array(plaintext).fill(0);
    }
  }

  async function sealRecordWithKey(recordId, value, key, sessionSalt, provider) {
    assertRecordId(recordId);
    const serialized = serializeValue(value);
    if (typeof serialized !== 'string') throw new TypeError('Vault value must be JSON-serializable.');
    const plaintext = encoder.encode(serialized);
    try {
      if (plaintext.byteLength > MAX_RECORD_BYTES) throw new RangeError('Vault record is too large.');
      const iv = provider.getRandomValues(new Uint8Array(IV_BYTES));
      const ciphertext = await provider.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(recordId), tagLength: 128 },
        key,
        plaintext
      );
      return {
        version: VERSION,
        kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: bytesToBase64Url(sessionSalt) },
        cipher: { name: 'AES-GCM', iv: bytesToBase64Url(iv), tagLength: 128 },
        ciphertext: bytesToBase64Url(new Uint8Array(ciphertext))
      };
    } finally {
      plaintext.fill(0);
    }
  }

  function createKeySession(key, salt, provider, checkRecord, hkdfRoot) {
    let active = true;
    function assertActive() {
      if (!active) throw new Error('Vault key session is locked.');
    }
    return Object.freeze({
      checkRecord,
      async seal(recordId, value) {
        assertActive();
        return sealRecordWithKey(recordId, value, key, salt, provider);
      },
      async open(recordId, envelope) {
        assertActive();
        return openRecordWithKey(recordId, envelope, key, salt, provider);
      },
      async withDerivedKey(derivationSalt, info, operation) {
        assertActive();
        if (!(derivationSalt instanceof Uint8Array) || derivationSalt.byteLength !== 32) throw new TypeError('Derived-key salt must contain exactly 32 bytes.');
        if (typeof info !== 'string' || info.length < 1 || info.length > 256) throw new TypeError('Derived-key context is invalid.');
        if (typeof operation !== 'function') throw new TypeError('A derived-key operation callback is required.');
        const saltCopy = new Uint8Array(derivationSalt);
        let derived = null;
        try {
          const bits = await provider.subtle.deriveBits(
            { name: 'HKDF', hash: 'SHA-256', salt: saltCopy, info: encoder.encode(info) },
            hkdfRoot,
            256
          );
          derived = new Uint8Array(bits);
          assertActive();
          return await operation(derived);
        } finally {
          if (derived) derived.fill(0);
          saltCopy.fill(0);
        }
      },
      close() { active = false; }
    });
  }

  return Object.freeze({
    version: VERSION,
    kdfIterations: ITERATIONS,
    sealRecord,
    openRecord,
    createSession
  });
});
