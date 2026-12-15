const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-session-supervisor.js');

test('requires transport and handshake before authenticated state', () => {
  const events = [];
  const session = create({ onState: (event) => events.push(event.state) });
  assert.throws(() => session.assertAuthenticated(), /authentication/);
  session.beginConnect();
  session.transportOpened();
  session.beginHandshake();
  session.authenticate();
  assert.equal(session.assertAuthenticated(), true);
  assert.deepEqual(events, ['connecting', 'transport_open', 'handshaking', 'authenticated']);
  assert.equal(session.generation, 1);
});

test('rejects invalid state transitions and repeated command access after degradation', () => {
  const session = create();
  assert.throws(() => session.authenticate(), /Invalid SMP session transition/);
  session.beginConnect();
  session.transportOpened();
  session.beginHandshake();
  session.authenticate();
  session.degrade('socket lost');
  assert.throws(() => session.assertAuthenticated(), /authentication/);
});

test('failure records cause and allows a new connection generation', () => {
  const session = create();
  const cause = new Error('handshake failed');
  session.beginConnect();
  assert.equal(session.fail(cause), true);
  assert.equal(session.failure, cause);
  session.beginConnect();
  assert.equal(session.generation, 2);
  assert.equal(session.failure, null);
});

test('closes in an explicit two-step lifecycle', () => {
  const session = create();
  session.beginConnect();
  assert.equal(session.beginClose(), true);
  assert.throws(() => session.assertAuthenticated(), /authentication/);
  assert.equal(session.finishClose(), true);
  assert.equal(session.state, 'closed');
  assert.equal(session.finishClose(), false);
});
