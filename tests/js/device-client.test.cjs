'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto, createPublicKey, verify } = require('node:crypto');
const DeviceClient = require('../../assets/js/security/device-client.js');

test('device client enrolls with a P-256 signature and persists private material only through vault store', async () => {
  const records = new Map();
  const store = {
    async get(id) { return records.get(id) || null; },
    async put(id, value) { records.set(id, structuredClone(value)); }
  };
  const uuid = '123e4567-e89b-42d3-a456-426614174000';
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/devices/challenge')) {
      return { ok: true, async json() { return { signed_message: 'random-challenge\n' + uuid }; } };
    }
    const body = JSON.parse(options.body);
    const publicKey = createPublicKey({ key: body.public_jwk, format: 'jwk' });
    const signature = Buffer.from(body.signature.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    assert.equal(verify('sha256', Buffer.from('random-challenge\n' + uuid), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature), true);
    return { ok: true, async json() { return { id: 7, status: 'active' }; } };
  };
  const result = await DeviceClient.enroll({
    crypto: webcrypto,
    fetch,
    store,
    passphrase: 'test-only-passphrase',
    restRoot: 'https://example.test/wp-json/pfcc/v1/',
    nonce: 'wp-rest-nonce',
    deviceUuid: uuid
  });
  assert.equal(result.status, 'active');
  assert.equal(result.device_uuid, uuid);
  assert.equal(calls.length, 2);
  assert.equal(records.size, 1);
  assert.match(records.get('device/p256/' + uuid).pkcs8, /^[A-Za-z0-9_-]+$/);
});

test('device UUID validation rejects malformed identifiers', () => {
  assert.throws(() => DeviceClient.validateUuid('../not-a-uuid'), /UUID/);
});
