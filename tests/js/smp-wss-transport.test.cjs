const test = require('node:test');
const assert = require('node:assert/strict');
const transport = require('../../assets/js/protocol/smp-wss-transport.js');

class FakeWebSocket {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = new Map();
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }
  addEventListener(name, callback) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(callback);
  }
  emit(name, event = {}) {
    for (const callback of this.listeners.get(name) || []) callback(event);
  }
  open() { this.readyState = 1; this.emit('open'); }
  send(value) { this.sent.push(value); }
  close(code, reason) { this.readyState = 3; this.closeArgs = [code, reason]; this.emit('close', { code }); }
}

test.beforeEach(() => { FakeWebSocket.instances = []; });

test('accepts secure WSS endpoints and rejects insecure or credentialed URLs', () => {
  assert.equal(transport.validateEndpoint('wss://relay.example:443/'), 'wss://relay.example/');
  for (const endpoint of [
    'ws://relay.example/',
    'https://relay.example/',
    'wss://user:pass@relay.example/',
    'wss://relay.example/#fragment',
    'not a URL'
  ]) assert.throws(() => transport.validateEndpoint(endpoint));
});

test('connects using binary mode and exposes state changes', async () => {
  const states = [];
  const client = transport.create({
    endpoint: 'wss://relay.example/smp',
    WebSocket: FakeWebSocket,
    onState: (event) => states.push(event.state)
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  assert.equal(socket.binaryType, 'arraybuffer');
  socket.open();
  await pending;
  assert.equal(client.getState(), 'open');
  assert.deepEqual(states, ['connecting', 'open']);
});

test('rejects a second concurrent connection attempt', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  const first = client.connect();
  await assert.rejects(client.connect(), /already connecting/);
  FakeWebSocket.instances[0].open();
  await first;
});

test('sends only bounded binary frames and copies caller memory', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket, maxFrameBytes: 4 });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  const input = new Uint8Array([1, 2, 3]);
  client.send(input);
  input[0] = 9;
  assert.deepEqual(Array.from(socket.sent[0]), [1, 2, 3]);
  assert.throws(() => client.send('plaintext'), /binary protocol frames/);
  assert.throws(() => client.send(new Uint8Array(5)), RangeError);
});

test('delivers a defensive copy of incoming binary frames', async () => {
  const received = [];
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    onFrame: (frame) => received.push(frame)
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  const input = new Uint8Array([4, 5, 6]);
  socket.emit('message', { data: input.buffer });
  input[0] = 0;
  assert.deepEqual(Array.from(received[0]), [4, 5, 6]);
});

test('closes on text frames and oversized incoming frames', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket, maxFrameBytes: 3 });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.emit('message', { data: 'do not accept plaintext' });
  assert.equal(client.getState(), 'closed');
  assert.equal(socket.closeArgs[0], 1003);

  const second = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket, maxFrameBytes: 3 });
  const pending2 = second.connect();
  const socket2 = FakeWebSocket.instances[1];
  socket2.open();
  await pending2;
  socket2.emit('message', { data: new Uint8Array(4).buffer });
  assert.equal(socket2.closeArgs[0], 1009);
});

test('does not send when disconnected and closes cleanly', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  assert.throws(() => client.send(new Uint8Array([1])), /not connected/);
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  client.close();
  assert.equal(client.getState(), 'closed');
  assert.equal(socket.closeArgs[0], 1000);
});

test('rejects a socket that fails before opening', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.emit('error');
  await assert.rejects(pending, /WSS connection failed/);
  assert.equal(client.getState(), 'closed');
});

test('allows a fresh connection after the socket close event', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  client.close();
  assert.equal(client.getState(), 'closed');
  const next = client.connect();
  assert.equal(FakeWebSocket.instances.length, 2);
  FakeWebSocket.instances[1].open();
  await next;
  assert.equal(client.getState(), 'open');
});


test('rejects and closes a connection that never opens before its deadline', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    connectionTimeoutMs: 5
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  await assert.rejects(pending, /timed out/);
  assert.deepEqual(socket.closeArgs, [4000, 'connection-timeout']);
  assert.equal(client.getState(), 'closed');
});


test('isolates transport state from exceptions in observability callbacks', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    onState: () => { throw new Error('telemetry failed'); }
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  assert.equal(client.getState(), 'open');
  client.close();
  assert.equal(client.getState(), 'closed');
});

test('closes the socket if the inbound frame consumer throws', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    onFrame: () => { throw new Error('consumer failed'); }
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.emit('message', { data: new Uint8Array([1, 2]).buffer });
  assert.deepEqual(socket.closeArgs, [1011, 'frame-handler-failed']);
  assert.equal(client.getState(), 'closed');
});

test('applies an outbound bufferedAmount limit before sending', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    maxBufferedBytes: 1024
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.bufferedAmount = 1025;
  assert.throws(() => client.send(new Uint8Array([1])), /buffer limit/);
  assert.equal(socket.sent.length, 0);
});

test('closes and reports a generic error when the native socket send throws', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.send = () => { throw new Error('native implementation detail'); };
  assert.throws(() => client.send(new Uint8Array([1])), /could not send/);
  assert.deepEqual(socket.closeArgs, [1011, 'socket-send-failed']);
});


test('ignores a late open event after the connection timeout has rejected', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    connectionTimeoutMs: 5
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  await assert.rejects(pending, /timed out/);
  socket.emit('open');
  assert.equal(client.getState(), 'closed');
  assert.throws(() => client.send(new Uint8Array([1])), /not connected/);
});

test('does not reopen when a socket emits open after a local close during connect', async () => {
  const client = transport.create({ endpoint: 'wss://relay.example/', WebSocket: FakeWebSocket });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  client.close();
  await assert.rejects(pending, /closed before opening/);
  socket.emit('open');
  assert.equal(client.getState(), 'closed');
});

test('checks the projected buffered amount including the new frame', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    maxBufferedBytes: 1024
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.bufferedAmount = 1020;
  assert.throws(() => client.send(new Uint8Array(8)), /buffer limit/);
  assert.equal(socket.sent.length, 0);
});

test('closes when an asynchronous inbound frame consumer rejects', async () => {
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    onFrame: async () => { throw new Error('async consumer failed'); }
  });
  const pending = client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  await pending;
  socket.emit('message', { data: new Uint8Array([7]).buffer });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(socket.closeArgs, [1011, 'frame-handler-failed']);
  assert.equal(client.getState(), 'closed');
});


test('ignores a late asynchronous frame-handler rejection from a retired socket', async () => {
  let rejectFrame;
  const client = transport.create({
    endpoint: 'wss://relay.example/',
    WebSocket: FakeWebSocket,
    onFrame: () => new Promise((resolve, reject) => { rejectFrame = reject; })
  });
  const firstConnect = client.connect();
  const firstSocket = FakeWebSocket.instances[0];
  firstSocket.open();
  await firstConnect;

  firstSocket.emit('message', { data: new Uint8Array([1]).buffer });
  client.close();
  assert.equal(client.getState(), 'closed');

  const secondConnect = client.connect();
  const secondSocket = FakeWebSocket.instances[1];
  secondSocket.open();
  await secondConnect;
  assert.equal(client.getState(), 'open');

  rejectFrame(new Error('retired socket handler failed'));
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(client.getState(), 'open');
  assert.equal(secondSocket.closeArgs, undefined);
  client.close();
});
