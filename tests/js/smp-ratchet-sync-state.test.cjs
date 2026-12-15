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
  assert.equal(sync.transition(S.ALLOWED, { type: 'message_decrypted', authenticated: true }).state, S.OK);
  assert.equal(sync.transition(S.REQUIRED, { type: 'message_decrypted', authenticated: true }).state, S.OK);
});

test('initiator transitions from required through started to agreed', () => {
  const started = sync.transition(S.REQUIRED, { type: 'start' });
  assert.equal(started.state, S.STARTED);
  assert.equal(sync.canSendApplicationMessage(S.STARTED), false);
  const agreed = sync.transition(started.state, { type: 'ratchet_key_received', authenticated: true });
  assert.equal(agreed.state, S.AGREED);
  assert.equal(sync.canSendApplicationMessage(S.AGREED), false);
  assert.equal(sync.transition(S.AGREED, { type: 'message_decrypted', authenticated: true }).state, S.OK);
});

test('receiver can agree to a peer initiated ratchet key without starting locally', () => {
  assert.equal(sync.transition(S.OK, { type: 'ratchet_key_received', authenticated: true }).state, S.AGREED);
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
  assert.throws(() => sync.transition(S.ALLOWED, Object.create({ type: 'start' })), /plain object/);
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


test('accepts null-prototype events and returns an immutable transition snapshot', () => {
  const event = Object.create(null);
  Object.defineProperty(event, 'type', {
    value: 'desync_required',
    enumerable: true,
    writable: false,
    configurable: false
  });
  const result = sync.transition(S.OK, event);
  assert.deepEqual(result, {
    previousState: S.OK,
    state: S.REQUIRED,
    changed: true
  });
  assert.equal(Object.isFrozen(result), true);
  assert.throws(() => { result.state = S.OK; }, TypeError);
  assert.equal(sync.canSendApplicationMessage(result.state), false);
});

test('keeps healthy state unchanged for repeated recoverable desync events', () => {
  const first = sync.transition(S.OK, { type: 'desync_allowed' });
  const second = sync.transition(first.state, { type: 'desync_allowed' });
  assert.equal(first.state, S.ALLOWED);
  assert.equal(second.previousState, S.ALLOWED);
  assert.equal(second.state, S.ALLOWED);
  assert.equal(second.changed, false);
});


test('application sending policy is explicit for every synchronization state', () => {
  assert.equal(sync.canSendApplicationMessage(S.OK), true);
  assert.equal(sync.canSendApplicationMessage(S.ALLOWED), true);
  assert.equal(sync.canSendApplicationMessage(S.REQUIRED), false);
  assert.equal(sync.canSendApplicationMessage(S.STARTED), false);
  assert.equal(sync.canSendApplicationMessage(S.AGREED), false);
  assert.throws(() => sync.canSendApplicationMessage('unknown'), /Unknown/);
});

test('rejects completion before agreement while resynchronization is active', () => {
  assert.throws(
    () => sync.transition(S.STARTED, { type: 'message_decrypted', authenticated: true }),
    /cannot complete synchronization before ratchet agreement/
  );
});

test('rejects a second local resynchronization start after initiation', () => {
  const started = sync.transition(S.ALLOWED, { type: 'start' });
  assert.throws(
    () => sync.transition(started.state, { type: 'start' }),
    /only from RSAllowed or RSRequired/
  );
});


test('requires an explicit own authenticated flag before accepting ratchet events', () => {
  for (const type of ['ratchet_key_received', 'message_decrypted']) {
    assert.throws(() => sync.transition(S.OK, { type }), /own authenticated=true data property/);
    assert.throws(() => sync.transition(S.OK, { type, authenticated: false }), /own authenticated=true data property/);
  }
});

test('rejects accessor-backed authentication flags without invoking them', () => {
  let invoked = false;
  const event = { type: 'ratchet_key_received' };
  Object.defineProperty(event, 'authenticated', {
    enumerable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => sync.transition(S.OK, event), /own authenticated=true data property/);
  assert.equal(invoked, false);
});


test('maps official SimpleX agent crypto errors to recoverable or required sync states', () => {
  for (const error of ['DECRYPT_AES', 'DECRYPT_CB', 'RATCHET_EARLIER']) {
    assert.equal(sync.stateForCryptoError(error), S.ALLOWED, error);
  }
  for (const error of ['RATCHET_HEADER', 'RATCHET_SKIPPED', 'RATCHET_SYNC']) {
    assert.equal(sync.stateForCryptoError(error), S.REQUIRED, error);
  }
  assert.throws(() => sync.stateForCryptoError('UNKNOWN'), /Unsupported/);
});


test('moves RSAgreed to RSRequired when a received ratchet key answers an earlier key', () => {
  const result = sync.transition(S.AGREED, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true
  });
  assert.equal(result.state, S.REQUIRED);
  assert.equal(sync.canSendApplicationMessage(result.state), false);
});

test('keeps RSAgreed when a received ratchet key has no answered-key hash', () => {
  const result = sync.transition(S.AGREED, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: false
  });
  assert.equal(result.state, S.AGREED);
});

test('rejects malformed answered-key hash indicators without reading accessors', () => {
  let invoked = false;
  const event = { type: 'ratchet_key_received', authenticated: true };
  Object.defineProperty(event, 'answeredKeyHashPresent', {
    enumerable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => sync.transition(S.AGREED, event), /own boolean data property/);
  assert.equal(invoked, false);
});


test('keeps RSStarted when an answered ratchet hash does not match pending local keys', () => {
  const result = sync.transition(S.STARTED, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true,
    answeredKeyHashMatched: false
  });
  assert.equal(result.state, S.STARTED);
  assert.equal(sync.canSendApplicationMessage(result.state), false);
});

test('agrees from RSStarted only when the answered ratchet hash matches pending local keys', () => {
  const result = sync.transition(S.STARTED, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true,
    answeredKeyHashMatched: true
  });
  assert.equal(result.state, S.AGREED);
  assert.equal(sync.canSendApplicationMessage(result.state), false);
});

test('requires a trusted answered-hash match result for answered keys during RSStarted', () => {
  assert.throws(() => sync.transition(S.STARTED, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true
  }), /requires a trusted match result/);
});

test('does not treat an answered hash outside RSStarted or RSAgreed as agreement', () => {
  const result = sync.transition(S.OK, {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true
  });
  assert.equal(result.state, S.OK);
});

test('rejects accessor-backed answered-hash match results without invoking them', () => {
  let invoked = false;
  const event = {
    type: 'ratchet_key_received',
    authenticated: true,
    answeredKeyHashPresent: true
  };
  Object.defineProperty(event, 'answeredKeyHashMatched', {
    enumerable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => sync.transition(S.STARTED, event), /own boolean data property/);
  assert.equal(invoked, false);
});
