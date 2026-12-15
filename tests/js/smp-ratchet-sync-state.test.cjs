'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sync = require('../../assets/js/protocol/smp-ratchet-sync-state.js');
const S = sync.STATES;

test('records recoverable and required desynchronization separately', () => {
  assert.equal(sync.transition(S.OK, { type: 'desync_allowed' }).state, S.ALLOWED);
  assert.equal(sync.transition(S.ALLOWED, { type: 'desync_required' }).state, S.REQUIRED);
  assert.equal(sync.canStart(S.ALLOWED), true);
  assert.equal(sync.canStart(S.REQUIRED), true);
});

test('allows self-healing when an authenticated message decrypts before resync starts', () => {
  assert.equal(sync.transition(S.ALLOWED, { type: 'message_decrypted' }).state, S.OK);
  assert.equal(sync.transition(S.REQUIRED, { type: 'message_decrypted' }).state, S.OK);
});

test('initiator transitions from required through started to agreed', () => {
  const started = sync.transition(S.REQUIRED, { type: 'start' });
  assert.equal(started.state, S.STARTED);
  assert.equal(sync.canSendApplicationMessage(S.STARTED), false);
  const agreed = sync.transition(started.state, { type: 'ratchet_key_received' });
  assert.equal(agreed.state, S.AGREED);
  assert.equal(sync.canSendApplicationMessage(S.AGREED), false);
  assert.equal(sync.transition(S.AGREED, { type: 'message_decrypted' }).state, S.OK);
});

test('receiver can agree to a peer initiated ratchet key without starting locally', () => {
  assert.equal(sync.transition(S.OK, { type: 'ratchet_key_received' }).state, S.AGREED);
});

test('does not allow resync initiation from healthy, started or agreed states', () => {
  for (const state of [S.OK, S.STARTED, S.AGREED]) {
    assert.equal(sync.canStart(state), false);
    assert.throws(() => sync.transition(state, { type: 'start' }), /only from RSAllowed or RSRequired/);
  }
});

test('does not overwrite an active resync with a new desync diagnosis', () => {
  for (const state of [S.STARTED, S.AGREED]) {
    assert.throws(() => sync.transition(state, { type: 'desync_required' }), /active resynchronization/);
  }
});

test('rejects unknown states and events', () => {
  assert.throws(() => sync.transition('unknown', { type: 'start' }), /Unknown/);
  assert.throws(() => sync.transition(S.OK, { type: 'invented' }), /Unsupported/);
});


test('rejects inherited, accessor-backed and non-plain synchronization events', () => {
  let invoked = false;
  const accessorEvent = Object.defineProperty({}, 'type', {
    enumerable: true,
    get() { invoked = true; return 'start'; }
  });
  assert.throws(() => sync.transition(S.ALLOWED, accessorEvent), /own string data property/);
  assert.equal(invoked, false);
  assert.throws(() => sync.transition(S.ALLOWED, Object.create({ type: 'start' })), /own string data property/);
  assert.throws(() => sync.transition(S.ALLOWED, new (class EventRecord { constructor() { this.type = 'start'; } })()), /plain object/);
  assert.throws(() => sync.transition(S.ALLOWED, ['start']), /event is required/);
});

test('does not read synchronization event type more than once', () => {
  let reads = 0;
  const event = {};
  Object.defineProperty(event, 'type', {
    enumerable: true,
    configurable: false,
    get() { reads += 1; return 'start'; }
  });
  assert.throws(() => sync.transition(S.REQUIRED, event), /own string data property/);
  assert.equal(reads, 0);
});
