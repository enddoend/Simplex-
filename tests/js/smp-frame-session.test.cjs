const test = require('node:test');
const assert = require('node:assert/strict');
const sessionApi = require('../../assets/js/protocol/smp-frame-session.js');
const frameCodec = require('../../assets/js/protocol/smp-frame-codec.js');

const bytes = (text) => new TextEncoder().encode(text);

function fakeTransport() {
  let receiver = null;
  let closed = false;
  const sent = [];
  const transport = {
    sendBlock(block) {
      if (closed) throw new Error('closed');
      sent.push(block.slice());
    },
    setReceiver(callback) {
      receiver = callback;
      return () => { receiver = null; };
    },
    close() { closed = true; }
  };
  return {
    transport,
    sent,
    deliver(block) { if (receiver) receiver(block); },
    isClosed() { return closed; },
    hasReceiver() { return typeof receiver === 'function'; }
  };
}

test('sends a complete SMP transport block through the injected ordered block adapter', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  session.send([{ command: bytes('PING'), correlationId: new Uint8Array(24).fill(9) }]);
  assert.equal(fake.sent.length, 1);
  assert.equal(fake.sent[0].byteLength, 16384);
  const [decoded] = frameCodec.decodeBlock(fake.sent[0]);
  assert.deepEqual(decoded.command, bytes('PING'));
  assert.equal(session.getState(), 'open');
});

test('delivers all decoded router responses together as one frozen batch', () => {
  const fake = fakeTransport();
  let received = null;
  const session = sessionApi.create({
    transport: fake.transport,
    onResponses(batch) { received = batch; }
  });
  fake.deliver(frameCodec.encodeBlock([
    { command: bytes('PONG'), correlationId: new Uint8Array(24).fill(1) },
    { command: bytes('MSG encrypted'), correlationId: new Uint8Array(0), entityId: bytes('queue') }
  ]));
  assert.equal(received.length, 2);
  assert.equal(received[0].tag, 'PONG');
  assert.equal(received[1].tag, 'MSG');
  assert.equal(new TextDecoder().decode(received[1].payload), 'encrypted');
  assert.equal(Object.isFrozen(received), true);
  assert.equal(Object.isFrozen(received[0]), true);
  session.close();
  assert.equal(fake.hasReceiver(), false);
  assert.equal(fake.isClosed(), true);
});

test('fails closed on malformed transport blocks and unknown router response tags', () => {
  for (const block of [
    new Uint8Array(10),
    frameCodec.encodeBlock([{ command: bytes('UNKNOWN') }])
  ]) {
    const fake = fakeTransport();
    let errors = 0;
    const session = sessionApi.create({
      transport: fake.transport,
      onError() { errors += 1; }
    });
    fake.deliver(block);
    assert.equal(session.getState(), 'failed');
    assert.equal(fake.isClosed(), true);
    assert.equal(errors, 1);
    assert.throws(() => session.send([{ command: bytes('PING') }]), /not open/);
  }
});

test('fails closed if the batched response consumer throws', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({
    transport: fake.transport,
    onResponses() { throw new Error('consumer failure'); }
  });
  fake.deliver(frameCodec.encodeBlock([{ command: bytes('PONG') }]));
  assert.equal(session.getState(), 'failed');
  assert.equal(fake.isClosed(), true);
});

test('rejects accessor-backed session options without invoking getters', () => {
  const fake = fakeTransport();
  let invoked = false;
  const options = {};
  Object.defineProperty(options, 'transport', {
    get() { invoked = true; throw new Error('getter must not run'); }
  });
  assert.throws(() => sessionApi.create(options), /accessor properties/);
  assert.equal(invoked, false);
});

test('rejects transport adapters with inherited or accessor-backed methods', () => {
  const inherited = Object.create({
    sendBlock() {},
    setReceiver() {},
    close() {}
  });
  assert.throws(() => sessionApi.create({ transport: inherited }), /plain object/);

  const fake = fakeTransport();
  const adapter = {
    setReceiver: fake.transport.setReceiver,
    close: fake.transport.close
  };
  Object.defineProperty(adapter, 'sendBlock', {
    get() { throw new Error('getter must not run'); }
  });
  assert.throws(() => sessionApi.create({ transport: adapter }), /own data method/);
});

test('rejects non-boolean service-auth configuration', () => {
  const fake = fakeTransport();
  assert.throws(() => sessionApi.create({ transport: fake.transport, serviceAuth: 'yes' }), /must be a boolean/);
});

test('correlates router responses with registered request IDs and entity IDs', () => {
  const fake = fakeTransport();
  let received = null;
  const session = sessionApi.create({
    transport: fake.transport,
    onResponses(batch) { received = batch; }
  });
  const correlationId = new Uint8Array(24).fill(44);
  const queueId = new Uint8Array(16).fill(8);
  session.registerRequest({
    correlationId,
    expectedTags: ['OK'],
    entityId: queueId
  });
  session.send([{
    authorization: bytes('signed'),
    correlationId,
    entityId: queueId,
    command: bytes('SUB')
  }]);
  fake.deliver(frameCodec.encodeBlock([{
    correlationId,
    entityId: queueId,
    command: bytes('OK')
  }]));
  assert.equal(received[0].correlation.kind, 'response');
  assert.equal(received[0].correlation.matched, true);
  assert.equal(session.getState(), 'open');
  session.close();
});

test('fails closed when a correlated response has the wrong expected tag', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  const correlationId = new Uint8Array(24).fill(45);
  session.registerRequest({ correlationId, expectedTags: ['OK'] });
  fake.deliver(frameCodec.encodeBlock([{
    correlationId,
    command: bytes('ERR AUTH')
  }]));
  assert.equal(session.getState(), 'failed');
  assert.equal(fake.isClosed(), true);
  assert.throws(() => session.registerRequest({
    correlationId: new Uint8Array(24).fill(46),
    expectedTags: ['OK']
  }), /not open/);
});


test('enforces SMP command authorization and queue identity before writing a block', () => {
  const cases = [
    { command: bytes('PING'), authorization: bytes('sig'), entityId: bytes() },
    { command: bytes('SUB'), authorization: bytes(), entityId: bytes('queue-id-123456') },
    { command: bytes('GET'), authorization: bytes('sig'), entityId: bytes() },
    { command: bytes('NEW'), authorization: bytes('sig'), entityId: bytes('queue-id-123456') },
    { command: bytes('SKEY'), authorization: bytes('sig'), entityId: bytes() }
  ];
  for (const transmission of cases) {
    const fake = fakeTransport();
    const session = sessionApi.create({ transport: fake.transport });
    assert.throws(() => session.send([transmission]));
    assert.equal(fake.sent.length, 0);
    assert.equal(session.getState(), 'open');
    session.close();
  }
});

test('accepts PING without authorization or queue ID and rejects unknown outbound commands', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  session.send([{ command: bytes('PING') }]);
  assert.equal(fake.sent.length, 1);
  assert.throws(() => session.send([{ command: bytes('MADEUP') }]), /Unknown SMP command tag/);
  assert.equal(fake.sent.length, 1);
  session.close();
});

test('accepts an authorized recipient SUB with a bounded queue ID', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  session.send([{
    authorization: bytes('signature'),
    entityId: new Uint8Array(16).fill(7),
    command: bytes('SUB')
  }]);
  assert.equal(fake.sent.length, 1);
  session.close();
});


test('validates supported command argument grammar before transport write', () => {
  const queueId = new Uint8Array(16).fill(3);
  const auth = bytes('signature');
  const invalid = [
    { authorization: auth, entityId: queueId, command: bytes('SUB extra') },
    { authorization: auth, entityId: queueId, command: bytes('GET unexpected') },
    { authorization: auth, entityId: queueId, command: bytes('ACK') },
    { authorization: auth, entityId: queueId, command: bytes('ACK\\x00') },
    { authorization: auth, entityId: queueId, command: bytes('ACK\\x05abc') }
  ];
  for (const transmission of invalid) {
    const fake = fakeTransport();
    const session = sessionApi.create({ transport: fake.transport });
    assert.throws(() => session.send([transmission]));
    assert.equal(fake.sent.length, 0);
    session.close();
  }
});

test('accepts ACK with one complete length-prefixed message ID', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  const messageId = new Uint8Array(24).fill(5);
  const payload = new Uint8Array(25);
  payload[0] = 24;
  payload.set(messageId, 1);
  const command = new Uint8Array(4 + payload.length);
  command.set(bytes('ACK '));
  command.set(payload, 4);
  session.send([{
    authorization: bytes('signature'),
    entityId: new Uint8Array(16).fill(6),
    command
  }]);
  assert.equal(fake.sent.length, 1);
  session.close();
});


test('rejects malformed SEND command arguments before transport write', () => {
  const queueId = new Uint8Array(16).fill(8);
  for (const command of [
    bytes('SEND'),
    bytes('SEND X encrypted'),
    bytes('SEND T'),
    bytes('SEND F '),
    bytes('SEND T\tencrypted')
  ]) {
    const fake = fakeTransport();
    const session = sessionApi.create({ transport: fake.transport, getQueueSecurityState: () => 'unsecured' });
    assert.throws(() => session.send([{ entityId: queueId, command }]));
    assert.equal(fake.sent.length, 0);
    session.close();
  }
});

test('requires the asynchronous queue gate for valid outbound SEND commands', async () => {
  const fake = fakeTransport();
  const queueId = new Uint8Array(16).fill(9);
  const lockCalls = [];
  const session = sessionApi.create({
    transport: fake.transport,
    queueSendGate: {
      async run(id, signed, operation) {
        lockCalls.push({ id: id.slice(), signed });
        return operation('unsecured');
      }
    }
  });
  const transmission = { entityId: queueId, command: bytes('SEND T encrypted-placeholder') };
  assert.throws(() => session.send([transmission]), /sendWithQueueGate/);
  assert.equal(fake.sent.length, 0);
  await session.sendWithQueueGate([transmission]);
  assert.equal(fake.sent.length, 1);
  assert.deepEqual(lockCalls, [{ id: queueId, signed: false }]);
  session.close();
});


test('rejects malformed RKEY and NKEY lists before transport write', () => {
  const queueId = new Uint8Array(16).fill(6);
  for (const [tag, suffix] of [
    ['RKEY', []],
    ['RKEY', [0]],
    ['RKEY', [1, 0]],
    ['RKEY', [1, 2, 0x10]],
    ['NKEY', []],
    ['NKEY', [1, 1, 0x10]],
    ['NKEY', [1, 1, 0x10, 0]]
  ]) {
    const fake = fakeTransport();
    const session = sessionApi.create({ transport: fake.transport });
    const command = new Uint8Array([...bytes(tag + ' '), ...suffix]);
    assert.throws(() => session.send([{
      authorization: bytes('signature'),
      entityId: queueId,
      command
    }]));
    assert.equal(fake.sent.length, 0);
    session.close();
  }
});

test('accepts RKEY and NKEY with complete public-key shortStrings', () => {
  for (const [tag, suffix] of [
    ['RKEY', [2, 1, 0x10, 1, 0x20]],
    ['NKEY', [1, 0x10, 1, 0x20]]
  ]) {
    const fake = fakeTransport();
    const session = sessionApi.create({ transport: fake.transport });
    const command = new Uint8Array([...bytes(tag + ' '), ...suffix]);
    session.send([{
      authorization: bytes('signature'),
      entityId: new Uint8Array(16).fill(5),
      command
    }]);
    assert.equal(fake.sent.length, 1);
    session.close();
  }
});


function concatBytes(...parts) {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function shortBytes(...values) {
  return new Uint8Array([values.length, ...values]);
}

function largeBytes(...values) {
  return new Uint8Array([(values.length >>> 8) & 255, values.length & 255, ...values]);
}

test('validates NEW queue-creation arguments before the transport write', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  const newArguments = concatBytes(
    shortBytes(0x11), shortBytes(0x22),
    new Uint8Array([0x30, 0x53, 0x30, 0x30])
  );
  const command = concatBytes(bytes('NEW '), newArguments);
  session.send([{ authorization: bytes('new-signature'), command }]);
  assert.equal(fake.sent.length, 1);

  const invalidFake = fakeTransport();
  const invalidSession = sessionApi.create({ transport: invalidFake.transport });
  const malformed = concatBytes(bytes('NEW '), shortBytes(0x11), new Uint8Array([0x22, 0x30, 0x53, 0x30, 0x30]));
  assert.throws(() => invalidSession.send([{ authorization: bytes('new-signature'), command: malformed }]));
  assert.equal(invalidFake.sent.length, 0);
  session.close();
  invalidSession.close();
});

test('validates LSET link-data lengths before the transport write', () => {
  const fake = fakeTransport();
  const session = sessionApi.create({ transport: fake.transport });
  const queueId = new Uint8Array(16).fill(9);
  const lsetArguments = concatBytes(shortBytes(0x31), largeBytes(0xaa, 0xbb), largeBytes(0xcc));
  session.send([{
    authorization: bytes('queue-signature'),
    entityId: queueId,
    command: concatBytes(bytes('LSET '), lsetArguments)
  }]);
  assert.equal(fake.sent.length, 1);

  const invalidFake = fakeTransport();
  const invalidSession = sessionApi.create({ transport: invalidFake.transport });
  const malformed = concatBytes(shortBytes(0x31), largeBytes(0xaa), new Uint8Array([0, 2, 0xbb]));
  assert.throws(() => invalidSession.send([{
    authorization: bytes('queue-signature'),
    entityId: queueId,
    command: concatBytes(bytes('LSET '), malformed)
  }]));
  assert.equal(invalidFake.sent.length, 0);
  session.close();
  invalidSession.close();
});


test('holds the queue gate through the final transport write and checks authoritative state', async () => {
  const queueId = new Uint8Array(16).fill(0x2a);
  const fake = fakeTransport();
  const order = [];
  const gate = {
    async run(id, signed, operation) {
      order.push('lock-acquired');
      assert.deepEqual(id, queueId);
      assert.equal(signed, true);
      const result = await operation('secured');
      order.push('lock-released');
      return result;
    }
  };
  const session = sessionApi.create({ transport: fake.transport, queueSendGate: gate });
  await session.sendWithQueueGate([{
    authorization: bytes('agent-authorization'),
    entityId: queueId,
    command: bytes('SEND T encrypted-message')
  }]);
  assert.deepEqual(order, ['lock-acquired', 'lock-released']);
  assert.equal(fake.sent.length, 1);
  session.close();

  const blocked = fakeTransport();
  const blockedSession = sessionApi.create({
    transport: blocked.transport,
    queueSendGate: {
      async run(id, signed, operation) {
        return operation('unsecured');
      }
    }
  });
  await assert.rejects(blockedSession.sendWithQueueGate([{
    authorization: bytes('agent-authorization'),
    entityId: queueId,
    command: bytes('SEND T encrypted-message')
  }]), /does not match the authoritative queue state/);
  assert.equal(blocked.sent.length, 0);
  blockedSession.close();
});

test('rejects invalid or asynchronous SEND queue-state resolver results', () => {
  for (const resolver of [() => 'unknown', () => Promise.resolve('secured')]) {
    const fake = fakeTransport();
    const session = sessionApi.create({
      transport: fake.transport,
      getQueueSecurityState: resolver
    });
    assert.throws(() => session.send([{
      entityId: new Uint8Array(16).fill(3),
      command: bytes('SEND T confirmation')
    }]), /trusted sender-queue security state/);
    assert.equal(fake.sent.length, 0);
    session.close();
  }
});
