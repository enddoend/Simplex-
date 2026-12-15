const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-command-tag-codec.js');

const bytes = (text) => new TextEncoder().encode(text);

test('recognizes current SMP command tags and returns their party role', () => {
  const decoded = codec.decodeCommand(bytes('SEND flags body'));
  assert.equal(decoded.tag, 'SEND');
  assert.equal(decoded.party, 'sender');
  assert.equal(new TextDecoder().decode(decoded.payload), 'flags body');
  assert.equal(codec.decodeCommand(bytes('PING')).party, 'idle');
  assert.equal(codec.decodeCommand(bytes('SUBS 3 hash')).party, 'recipient-service');
});

test('recognizes current SMP router response tags', () => {
  const decoded = codec.decodeResponse(bytes('MSG encrypted-body'));
  assert.equal(decoded.tag, 'MSG');
  assert.equal(decoded.party, 'router');
  assert.equal(new TextDecoder().decode(decoded.payload), 'encrypted-body');
  assert.equal(codec.decodeResponse(bytes('PONG')).payload.byteLength, 0);
});

test('does not accept router response tags as client commands or vice versa', () => {
  assert.throws(() => codec.decodeCommand(bytes('ERR AUTH')), /Unknown SMP command tag/);
  assert.throws(() => codec.decodeResponse(bytes('SEND body')), /Unknown SMP response tag/);
});

test('rejects empty, lowercase, non-ASCII and malformed command tags', () => {
  assert.throws(() => codec.decodeCommand(new Uint8Array(0)), /is empty/);
  assert.throws(() => codec.decodeCommand(bytes(' send')), /tag is empty/);
  assert.throws(() => codec.decodeCommand(bytes('send body')), /uppercase ASCII/);
  assert.throws(() => codec.decodeCommand(bytes('SÉND body')), /uppercase ASCII/);
  assert.throws(() => codec.decodeCommand(bytes('SEND ')), /trailing command separator/);
  assert.throws(() => codec.decodeCommand(bytes('NOPE')), /Unknown SMP command tag/);
});

test('returns a defensive copy of the command payload', () => {
  const source = bytes('GET queue');
  const decoded = codec.decodeCommand(source);
  source.fill(0);
  assert.equal(new TextDecoder().decode(decoded.payload), 'queue');
});

test('rejects non-Uint8Array command inputs', () => {
  assert.throws(() => codec.decodeCommand('PING'), /Uint8Array/);
});
