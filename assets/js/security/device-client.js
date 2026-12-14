(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCDeviceClient = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const encoder = new TextEncoder();
  const RECORD_PREFIX = 'device/p256/';

  function toBase64Url(bytes) {
    let binary = '';
    bytes.forEach((value) => { binary += String.fromCharCode(value); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function fromBase64Url(value) {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4));
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  function validateUuid(uuid) {
    if (typeof uuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) {
      throw new TypeError('A valid device UUID is required.');
    }
  }

  async function loadOrCreateKey(store, passphrase, uuid, cryptoProvider) {
    const id = RECORD_PREFIX + uuid;
    const existing = await store.get(id, passphrase);
    if (existing) {
      if (existing.version !== 1 || typeof existing.pkcs8 !== 'string' || !existing.publicJwk) {
        throw new Error('The encrypted device key record is invalid.');
      }
      const privateKey = await cryptoProvider.subtle.importKey(
        'pkcs8', fromBase64Url(existing.pkcs8),
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
      );
      return { privateKey, publicJwk: existing.publicJwk };
    }

    const pair = await cryptoProvider.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']
    );
    const pkcs8 = new Uint8Array(await cryptoProvider.subtle.exportKey('pkcs8', pair.privateKey));
    const publicJwk = await cryptoProvider.subtle.exportKey('jwk', pair.publicKey);
    const material = { version: 1, pkcs8: toBase64Url(pkcs8), publicJwk: { kty: 'EC', crv: 'P-256', x: publicJwk.x, y: publicJwk.y } };
    await store.put(id, material, passphrase);
    pkcs8.fill(0);
    const privateKey = await cryptoProvider.subtle.importKey(
      'pkcs8', fromBase64Url(material.pkcs8),
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
    );
    material.pkcs8 = '';
    return { privateKey, publicJwk: material.publicJwk };
  }

  async function enroll(options) {
    const settings = options || {};
    const cryptoProvider = settings.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    const fetcher = settings.fetch || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    if (!cryptoProvider || !fetcher || !settings.store || !settings.passphrase || !settings.restRoot || !settings.nonce) {
      throw new TypeError('Device enrollment requires Web Crypto, fetch, an unlocked vault, REST root and nonce.');
    }
    const uuid = settings.deviceUuid || cryptoProvider.randomUUID();
    validateUuid(uuid);
    const keys = await loadOrCreateKey(settings.store, settings.passphrase, uuid, cryptoProvider);
    const headers = { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-WP-Nonce': settings.nonce };
    const challengeResponse = await fetcher(new URL('devices/challenge', settings.restRoot), {
      method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify({ device_uuid: uuid })
    });
    const challengePayload = await challengeResponse.json().catch(() => ({}));
    if (!challengeResponse.ok || typeof challengePayload.signed_message !== 'string') {
      throw new Error(challengePayload.message || 'Device challenge could not be obtained.');
    }
    const signature = new Uint8Array(await cryptoProvider.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' }, keys.privateKey, encoder.encode(challengePayload.signed_message)
    ));
    const response = await fetcher(new URL('devices/register', settings.restRoot), {
      method: 'POST', credentials: 'same-origin', headers,
      body: JSON.stringify({ device_uuid: uuid, public_jwk: keys.publicJwk, signature: toBase64Url(signature) })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.message || 'Device registration failed.');
    return { ...payload, device_uuid: uuid };
  }

  return Object.freeze({ enroll, validateUuid });
});
