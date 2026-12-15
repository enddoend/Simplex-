const test = require('node:test');
const assert = require('node:assert/strict');
const errors = require('../../assets/js/protocol/smp-error-parser.js');
const parser = require('../../assets/js/protocol/smp-router-response-parser.js');
const enc = (value) => new TextEncoder().encode(value);

test('classifies PONG and OK responses', () => {
  assert.equal(parser.parse(enc('PONG')).type, 'PONG');
  assert.equal(parser.parse(enc('OK')).category, 'response');
});
test('classifies message deliveries and queue events as notifications', () => {
  for (const token of ['MSG abc','NMSG xyz','END','ENDS data','DELD','ALLS']) {
    assert.equal(parser.parse(enc(token)).category, 'notification');
  }
});
test('recognizes current documented SMP response tokens', () => {
  for (const token of ['IDS data','LNK data','SOK 0','SOKS data','NID data','PKEY data','PRES data','RRES data','INFO {}','RNAME data']) {
    assert.equal(parser.parse(enc(token)).category, 'response');
  }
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
test('rejects unknown commands, command tokens and malformed UTF-8', () => {
  for (const value of ['NOT_A_ROUTER_RESPONSE','PRXY router','LINK data','ALL']) {
    assert.throws(() => parser.parse(enc(value)), /Unknown/);
  }
  assert.throws(() => parser.parse(new Uint8Array([0xff])), /UTF-8/);
});
test('requires explicit error parser for ERR', () => {
  assert.throws(() => parser.parse(enc('ERR AUTH')), /error parser/);
});
test('rejects control characters and invalid empty/non-empty payload forms', () => {
  assert.throws(() => parser.parse(enc('PONG\n')), /control/);
  assert.throws(() => parser.parse(enc('PONG extra')), /Unexpected payload/);
  assert.throws(() => parser.parse(enc('IDS')), /Missing payload/);
});
