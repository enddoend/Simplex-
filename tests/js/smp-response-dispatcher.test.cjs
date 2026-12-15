const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const managerFactory = require('../../assets/js/protocol/smp-correlation-manager.js');
const dispatcherFactory = require('../../assets/js/protocol/smp-response-dispatcher.js');

function setup(options = {}) {
  const manager = managerFactory.create({ crypto: webcrypto });
  const events = { notifications: [], unmatched: [], errors: [] };
  const dispatcher = dispatcherFactory.create({
    correlationManager: manager,
    onNotification: (value) => events.notifications.push(value),
    onUnmatchedResponse: (value) => events.unmatched.push(value),
    onHandlerError: (error, kind) => events.errors.push({ error, kind }),
    ...options
  });
  return { manager, dispatcher, events };
}
const bytes = (text) => new TextEncoder().encode(text);

test('routes a correlated response to the matching pending request', async () => {
  const { manager, dispatcher } = setup();
  const request = manager.request();
  const result = dispatcher.dispatch({
    correlationId: request.correlationId,
    authorization: new Uint8Array(0),
    entityId: bytes('queue'),
    command: bytes('PONG')
  });
  assert.deepEqual(result, { type: 'response', matched: true });
  const response = await request.promise;
  assert.deepEqual(response.command, bytes('PONG'));
  assert.deepEqual(response.entityId, bytes('queue'));
});

test('routes empty-correlation transmissions as notifications', () => {
  const { dispatcher, events } = setup();
  const result = dispatcher.dispatch({ correlationId: new Uint8Array(0), command: bytes('MSG') });
  assert.deepEqual(result, { type: 'notification', delivered: true });
  assert.equal(events.notifications.length, 1);
  assert.deepEqual(events.notifications[0].command, bytes('MSG'));
});

test('does not resolve a request for an unknown or late correlation ID', () => {
  const { manager, dispatcher, events } = setup();
  const request = manager.request();
  const unknown = new Uint8Array(24).fill(9);
  assert.deepEqual(
    dispatcher.dispatch({ correlationId: unknown, command: bytes('OK') }),
    { type: 'response', matched: false }
  );
  assert.equal(events.unmatched.length, 1);
  assert.equal(manager.pendingCount, 1);
  request.cancel();
  return assert.rejects(request.promise, /cancelled/);
});

test('preserves service signature bytes without interpreting them', async () => {
  const { manager, dispatcher } = setup();
  const request = manager.request();
  dispatcher.dispatch({
    correlationId: request.correlationId,
    serviceSig: bytes('sig'),
    command: bytes('IDS')
  });
  const response = await request.promise;
  assert.deepEqual(response.serviceSig, bytes('sig'));
});

test('copies incoming buffers before handing them to callbacks', () => {
  const { dispatcher, events } = setup();
  const command = bytes('MSG');
  const corr = new Uint8Array(0);
  dispatcher.dispatch({ correlationId: corr, command });
  command[0] = 0;
  assert.deepEqual(events.notifications[0].command, bytes('MSG'));
});

test('rejects malformed correlation IDs and missing command data', () => {
  const { dispatcher } = setup();
  assert.throws(() => dispatcher.dispatch({ correlationId: new Uint8Array(23), command: bytes('OK') }), /exactly 24/);
  assert.throws(() => dispatcher.dispatch({ correlationId: new Uint8Array(0), command: new Uint8Array(0) }), /must not be empty/);
  assert.throws(() => dispatcher.dispatch({ correlationId: 'not bytes', command: bytes('OK') }), /binary data/);
});

test('isolates notification callback exceptions and reports them', () => {
  const errors = [];
  const manager = managerFactory.create({ crypto: webcrypto });
  const dispatcher = dispatcherFactory.create({
    correlationManager: manager,
    onNotification: () => { throw new Error('consumer failed'); },
    onHandlerError: (error, kind) => errors.push({ error, kind })
  });
  const result = dispatcher.dispatch({ correlationId: new Uint8Array(0), command: bytes('MSG') });
  assert.equal(result.delivered, false);
  assert.equal(errors[0].error.message, 'consumer failed');
  assert.equal(errors[0].kind, 'notification');
});

test('isolates unmatched-response callback exceptions', () => {
  const errors = [];
  const manager = managerFactory.create({ crypto: webcrypto });
  const dispatcher = dispatcherFactory.create({
    correlationManager: manager,
    onUnmatchedResponse: () => { throw new Error('observer failed'); },
    onHandlerError: (error, kind) => errors.push({ error, kind })
  });
  const result = dispatcher.dispatch({ correlationId: new Uint8Array(24).fill(4), command: bytes('OK') });
  assert.equal(result.matched, false);
  assert.equal(errors[0].kind, 'unmatched-response');
});

test('returns a notification result even when no notification callback is configured', () => {
  const manager = managerFactory.create({ crypto: webcrypto });
  const dispatcher = dispatcherFactory.create({ correlationManager: manager });
  assert.deepEqual(
    dispatcher.dispatch({ correlationId: new Uint8Array(0), command: bytes('MSG') }),
    { type: 'notification', delivered: true }
  );
});

test('requires a correlation manager', () => {
  assert.throws(() => dispatcherFactory.create({}), /correlation manager/);
});


test('rejects accessor-backed envelope metadata without invoking getters', () => {
  const { dispatcher } = setup();
  let invoked = false;
  const envelope = { command: bytes('MSG') };
  Object.defineProperty(envelope, 'correlationId', {
    enumerable: true,
    get() { invoked = true; throw new Error('getter must not run'); }
  });
  assert.throws(() => dispatcher.dispatch(envelope), /accessor properties/);
  assert.equal(invoked, false);
});

test('rejects non-plain envelope objects before reading their fields', () => {
  const { dispatcher } = setup();
  let invoked = false;
  class Envelope {
    get correlationId() { invoked = true; return new Uint8Array(0); }
  }
  assert.throws(() => dispatcher.dispatch(new Envelope()), /plain decoded SMP transmission envelope/);
  assert.equal(invoked, false);
});
