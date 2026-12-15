const test = require('node:test');
const assert = require('node:assert/strict');
const parser = require('../../assets/js/protocol/smp-error-parser.js');

test('parses simple SMP router errors', () => {
  for (const code of ['BLOCK','SESSION','AUTH','SERVICE','CRYPTO','QUOTA','EXPIRED','NO_MSG','LARGE_MSG','INTERNAL','DUPLICATE_']) {
    assert.equal(parser.parse('ERR ' + code).code, code);
  }
});
test('parses command error subtypes', () => {
  for (const subtype of ['UNKNOWN','SYNTAX','PROHIBITED','NO_AUTH','HAS_AUTH','NO_ENTITY']) {
    assert.equal(parser.parse('ERR CMD ' + subtype).detail, subtype);
  }
});
test('parses blocked reason and optional JSON notice', () => {
  assert.equal(parser.parse('ERR BLOCKED reason=spam').reason, 'spam');
  const result = parser.parse('ERR BLOCKED reason=content,notice={"message":"blocked"}');
  assert.equal(result.notice.message, 'blocked');
});
test('preserves opaque STORE detail', () => {
  assert.equal(parser.parse('ERR STORE disk unavailable').detail, 'disk unavailable');
});
test('parses nested proxy protocol errors', () => {
  const result = parser.parse('ERR PROXY PROTOCOL AUTH');
  assert.equal(result.nested.code, 'AUTH');
});
test('parses proxy broker timeout and handshake errors', () => {
  assert.equal(parser.parse('ERR PROXY BROKER TIMEOUT').brokerCode, 'TIMEOUT');
  assert.equal(parser.parse('ERR PROXY BROKER TRANSPORT HANDSHAKE IDENTITY').transportDetail, 'IDENTITY');
});
test('rejects malformed and unknown errors', () => {
  for (const value of ['ERR','ERR UNKNOWN','ERR CMD','ERR CMD NOPE','ERR AUTH detail','ERR BLOCKED reason=other','ERR PROXY NOPE','ERR PROXY PROTOCOL UNKNOWN']) {
    assert.throws(() => parser.parse(value));
  }
  assert.throws(() => parser.parse('ERR AUTH\n'));
});
