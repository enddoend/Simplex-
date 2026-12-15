const test = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../../assets/js/protocol/smp-frame-codec.js');

const bytes = (text) => new TextEncoder().encode(text);

test('round-trips a complete fixed-size SMP block containing multiple transmissions', () => {
  const transmissions = [
    { authorization: new Uint8Array(0), correlationId: new Uint8Array(24).fill(1), entityId: new Uint8Array(0), command: bytes('PING') },
    { authorization: bytes('auth'), correlationId: new Uint8Array(24).fill(2), entityId: bytes('queue'), command: bytes('GET') }
  ];
  const block = codec.encodeBlock(transmissions);
  assert.equal(block.byteLength, 16384);
  const decoded = codec.decodeBlock(block);
  assert.equal(decoded.length, 2);
  assert.deepEqual(decoded[0].command, bytes('PING'));
  assert.deepEqual(decoded[1].authorization, bytes('auth'));
  assert.deepEqual(decoded[1].entityId, bytes('queue'));
  assert.deepEqual(decoded[1].command, bytes('GET'));
});

test('supports empty correlation IDs for router notifications in a complete block', () => {
  const block = codec.encodeBlock([
    { authorization: new Uint8Array(0), correlationId: new Uint8Array(0), entityId: bytes('queue'), command: bytes('MSG') }
  ]);
  const [decoded] = codec.decodeBlock(block);
  assert.equal(decoded.correlationId.byteLength, 0);
  assert.deepEqual(decoded.command, bytes('MSG'));
});

test('applies explicit service-signature context to every transmission in a block', () => {
  const fields = [{
    authorization: bytes('auth'),
    serviceSig: bytes('sig'),
    correlationId: new Uint8Array(24),
    entityId: bytes('service'),
    command: bytes('SUBS')
  }];
  const block = codec.encodeBlock(fields, { serviceAuth: true });
  const [decoded] = codec.decodeBlock(block, { serviceAuth: true });
  assert.deepEqual(decoded.serviceSig, bytes('sig'));
  assert.deepEqual(decoded.command, bytes('SUBS'));
});

test('fails the whole block decode if any contained transmission is malformed', () => {
  const block = codec.encodeBlock([
    { command: bytes('PING') },
    { command: bytes('PONG') }
  ]);
  block[3] = 0;
  block[4] = 0;
  assert.throws(() => codec.decodeBlock(block));
});

test('rejects empty transmission collections before attempting block encoding', () => {
  assert.throws(() => codec.encodeBlock([]), /At least one/);
});
