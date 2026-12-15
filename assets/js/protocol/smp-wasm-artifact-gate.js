(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PFCCSimplexWasmArtifactGate = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const REQUIRED_FORMAT = 'wasm32-wasi';
  const WASM_MAGIC = Object.freeze([0x00, 0x61, 0x73, 0x6d]);

  function ownValue(object, key) {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Artifact manifest fields must be own data properties.');
    }
    return descriptor.value;
  }

  function validateManifest(manifest, expectedSourceRevision) {
    if (!manifest || typeof manifest !== 'object' ||
        (Object.getPrototypeOf(manifest) !== Object.prototype && Object.getPrototypeOf(manifest) !== null)) {
      throw new TypeError('A plain signed artifact manifest is required.');
    }
    const protocolFamily = ownValue(manifest, 'protocolFamily');
    const sourceRevision = ownValue(manifest, 'sourceRevision');
    const buildId = ownValue(manifest, 'buildId');
    const format = ownValue(manifest, 'format');
    const artifactSha256 = ownValue(manifest, 'artifactSha256');
    const signature = ownValue(manifest, 'signature');

    if (protocolFamily !== 'simplex-agent' || format !== REQUIRED_FORMAT ||
        typeof sourceRevision !== 'string' || !/^[a-f0-9]{40,64}$/i.test(sourceRevision) ||
        sourceRevision !== expectedSourceRevision ||
        typeof buildId !== 'string' || !/^[a-zA-Z0-9._-]{8,128}$/.test(buildId) ||
        typeof artifactSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(artifactSha256) ||
        !(signature instanceof Uint8Array) || signature.length === 0 || signature.length > 512) {
      throw new TypeError('SimpleX WASM manifest is invalid or does not match the pinned source revision.');
    }

    return Object.freeze({
      protocolFamily,
      sourceRevision,
      buildId,
      format,
      artifactSha256: artifactSha256.toLowerCase(),
      signature: new Uint8Array(signature)
    });
  }

  function signaturePayload(manifest) {
    return Object.freeze({
      protocolFamily: manifest.protocolFamily,
      sourceRevision: manifest.sourceRevision,
      buildId: manifest.buildId,
      format: manifest.format,
      artifactSha256: manifest.artifactSha256
    });
  }

  async function verify(options) {
    if (!options || typeof options !== 'object' ||
        typeof options.expectedSourceRevision !== 'string' ||
        typeof options.verifyManifestSignature !== 'function' ||
        !options.crypto || !options.crypto.subtle ||
        typeof options.crypto.subtle.digest !== 'function') {
      throw new TypeError('Pinned source revision, Web Crypto and a trusted signature verifier are required.');
    }

    const manifest = validateManifest(options.manifest, options.expectedSourceRevision);
    if (!(options.bytes instanceof Uint8Array) || options.bytes.byteLength < 8) {
      throw new TypeError('A non-empty WebAssembly artifact byte array is required.');
    }

    // The signature verifier must use a public key pinned in trusted application
    // code. A key or verifier supplied by the manifest is never accepted here.
    const signatureValid = await options.verifyManifestSignature(
      signaturePayload(manifest),
      new Uint8Array(manifest.signature)
    );
    if (signatureValid !== true) {
      throw new Error('SimpleX WASM manifest signature verification failed.');
    }

    const bytes = new Uint8Array(options.bytes);
    for (let index = 0; index < WASM_MAGIC.length; index += 1) {
      if (bytes[index] !== WASM_MAGIC[index]) {
        throw new TypeError('Artifact does not have a valid WebAssembly module header.');
      }
    }

    const wasm = options.webAssembly || (typeof WebAssembly !== 'undefined' ? WebAssembly : null);
    if (!wasm || typeof wasm.validate !== 'function' || !wasm.validate(bytes)) {
      throw new TypeError('Artifact is not a structurally valid WebAssembly module.');
    }

    const digest = new Uint8Array(await options.crypto.subtle.digest('SHA-256', bytes));
    const actualHex = Array.from(digest, (value) => value.toString(16).padStart(2, '0')).join('');
    if (actualHex !== manifest.artifactSha256) {
      throw new Error('SimpleX WASM artifact digest does not match the signed manifest.');
    }

    return Object.freeze({
      protocolFamily: manifest.protocolFamily,
      sourceRevision: manifest.sourceRevision,
      buildId: manifest.buildId,
      format: manifest.format,
      artifactSha256: actualHex,
      bytes
    });
  }

  return Object.freeze({ verify });
});
