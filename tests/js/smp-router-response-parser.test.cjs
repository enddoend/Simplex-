const test = require('node:test');
const assert = require('node:assert/strict');
const errors = require('../../assets/js/protocol/smp-error-parser.js');
const parser = require('../../assets/js/protocol/smp-router-response-parser.js');
const enc = (value) => new TextEncoder().encode(value);

test('classifies PONG and OK responses', () => {
  assert.equal(parser.parse(enc('PONG')).type, 'PONG');
  assert.equal(parser.parse(enc('OK')).category, 'response');
});
test('classifies message deliveries as notifications', () => {
  assert.equal(parser.parse(enc('MSG abc')).category, 'notification');
  assert.equal(parser.parse(enc('NMSG xyz')).type, 'NMSG');
});
test('parses ERR responses through the dedicated error parser', () => {
  const result = parser.parse(enc('ERR NO_MSG'), errors);
  assert.equal(result.category, 'error');
  assert.equal(result.error.code, 'NO_MSG');
});
test('preserves command payload without interpreting it', () => {
  const result = parser.parse(enc('IDS opaque bytes'));
  assert.equal(result.payload, 'opaque bytes');
  assert.deepEqual(result.raw, enc('IDS opaque bytes'));
});
test('rejects unknown response names and malformed UTF-8', () => {
  assert.throws(() => parser.parse(enc('NOT_A_ROUTER_RESPONSE')), /Unknown/);
  assert.throws(() => parser.parse(new Uint8Array([0xff])), /UTF-8/);
});
test('requires explicit error parser for ERR', () => {
  assert.throws(() => parser.parse(enc('ERR AUTH')), /error parser/);
});
test('rejects control characters', () => {
  assert.throws(() => parser.parse(enc('PONG\n')), /control/);
});
