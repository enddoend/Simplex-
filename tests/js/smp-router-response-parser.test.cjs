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
  for (const token of ['NMSG xyz','END','ENDS data','DELD','ALLS']) {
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


test('parses SMP v23 MSG binary router ID and encrypted delivery bytes', () => {
  const id = new Uint8Array(24).map((_, index) => index);
  const encrypted = new Uint8Array(64).fill(0xa5);
  const command = new Uint8Array(4 + 1 + id.length + encrypted.length);
  command.set(enc('MSG '), 0);
  command[4] = id.length;
  command.set(id, 5);
  command.set(encrypted, 5 + id.length);
  const result = parser.parse(command);
  assert.equal(result.type, 'MSG');
  assert.equal(result.category, 'notification');
  assert.deepEqual(result.messageId, id);
  assert.deepEqual(result.encryptedBody, encrypted);
  assert.throws(() => parser.parse(enc('MSG not-binary-layout')), /truncated|exactly 24 bytes/);
});

test('rejects truncated or oversized binary MSG delivery frames', () => {
  const truncated = new Uint8Array([0x4d, 0x53, 0x47, 0x20, 24, ...new Uint8Array(24), 1]);
  assert.throws(() => parser.parse(truncated), /truncated/);
  const oversized = new Uint8Array(4 + 1 + 24 + 16083);
  oversized.set(enc('MSG '), 0);
  oversized[4] = 24;
  assert.throws(() => parser.parse(oversized), /maximum/);
});
