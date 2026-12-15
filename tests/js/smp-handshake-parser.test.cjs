const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../../assets/js/protocol/smp-handshake-parser.js');

function block(payload) {
  const out = new Uint8Array(16384);
  new DataView(out.buffer).setUint16(0, payload.length, false);
  out.set(payload, 2);
  out.fill(0x23, 2 + payload.length);
  return out;
}
function hello(min, max, session, extension = []) {
  return block([min >> 8, min & 255, max >> 8, max & 255, session.length, ...session, ...extension]);
}

test('parses router version range and session identifier, preserving extensions opaque', () => {
  const result = parser.parseRouterHello(hello(6, 23, [1, 2, 3], [9, 8]));
  assert.equal(result.negotiatedVersion, 23);
  assert.deepEqual(result.sessionIdentifier, new Uint8Array([1, 2, 3]));
  assert.deepEqual(result.extension, new Uint8Array([9, 8]));
  assert.equal(result.requiresRouterIdentityVerification, true);
});
test('negotiates highest compatible version and rejects no-overlap ranges', () => {
  assert.equal(parser.parseRouterHello(hello(6, 21, [1]), { minVersion: 7, maxVersion: 20 }).negotiatedVersion, 20);
  assert.throws(() => parser.parseRouterHello(hello(21, 23, [1]), { minVersion: 6, maxVersion: 20 }), /compatible/);
});
test('rejects malformed block length, range, session and padding', () => {
  assert.throws(() => parser.parseRouterHello(new Uint8Array(12)), /16384/);
  assert.throws(() => parser.parseRouterHello(hello(0, 23, [1])), /version range/);
  assert.throws(() => parser.parseRouterHello(hello(8, 7, [1])), /version range/);
  assert.throws(() => parser.parseRouterHello(hello(6, 23, [])), /session/);
  const bad = hello(6, 23, [1]); bad[16383] = 0;
  assert.throws(() => parser.parseRouterHello(bad), /padding/);
});
test('parses handshake service response and error response', () => {
  const service = parser.parseHandshakeResponse(block([0x52, 3, 1, 2, 3]));
  assert.equal(service.status, 'service');
  assert.deepEqual(service.serviceId, new Uint8Array([1, 2, 3]));
  assert.deepEqual(parser.parseHandshakeResponse(block([0x45, ...new TextEncoder().encode('VERSION')])), { status: 'error', code: 'VERSION' });
});
test('rejects malformed handshake response forms', () => {
  assert.throws(() => parser.parseHandshakeResponse(block([0x52, 4, 1])), /service ID/);
  assert.throws(() => parser.parseHandshakeResponse(block([0x3f, 1])), /marker/);
});
