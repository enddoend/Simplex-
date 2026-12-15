const test = require('node:test');
const assert = require('node:assert/strict');
const kem = require('../../assets/js/protocol/smp-pqdr-kem-state.js');

const key = new Uint8Array(1158).fill(0x31);
const ciphertext = new Uint8Array(1039).fill(0x41);
const base = { maxVersion: 3, dhPublicKey: new Uint8Array([0x30, 0x42, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6f, 0x03, 0x39, 0x00, ...new Uint8Array(56).fill(0x44)]), prevMsgCount: 0, msgCount: 1 };
const applyInbound = (state, header, context = { dhRatchet: true }) => kem.applyInbound(state, header, context);

const none = { ...base, kem: 'none', kemEncapsulationKey: null, kemCiphertext: null };
const proposed = { ...base, kem: 'proposed', kemEncapsulationKey: key, kemCiphertext: null };
const accepted = { ...base, kem: 'accepted', kemEncapsulationKey: key, kemCiphertext: ciphertext };

test('classical sessions remain classical when no KEM is present', () => {
  const result = applyInbound(kem.createState({ pqEnabled: true }), none);
  assert.equal(result.action, 'continue_classical_ratchet');
  assert.equal(result.state.mode, kem.MODE.DISABLED);
  assert.equal(result.requiresKEM, false);
});

test('a valid proposal enters awaiting-peer state and requests encapsulation', () => {
  const result = applyInbound(kem.createState({ pqEnabled: true }), proposed);
  assert.equal(result.action, 'encapsulate_and_reply_accepted');
  assert.equal(result.state.mode, kem.MODE.AWAITING_PEER);
  assert.equal(result.state.hasPendingKemPrivateKey, true);
  assert.deepEqual(result.peerEncapsulationKey, key);
  assert.notEqual(result.peerEncapsulationKey, key);
});

test('accepted KEM requires pending local private key and advances to active state', () => {
  const initial = kem.createState({ mode: kem.MODE.AWAITING_PEER, hasPendingKemPrivateKey: true });
  const result = applyInbound(initial, accepted);
  assert.equal(result.action, 'decapsulate_then_advance_hybrid_ratchet');
  assert.equal(result.state.mode, kem.MODE.ACTIVE);
  assert.deepEqual(result.ciphertext, ciphertext);
});

test('active PQ state rejects an unsolicited classical downgrade', () => {
  const active = kem.createState({ mode: kem.MODE.ACTIVE, hasPendingKemPrivateKey: true });
  assert.throws(() => applyInbound(active, none), /downgrade/);
});

test('explicit downgrade policy is required to disable active PQ mode', () => {
  const active = kem.createState({ mode: kem.MODE.ACTIVE, hasPendingKemPrivateKey: true, allowDowngrade: true });
  const result = applyInbound(active, none);
  assert.equal(result.action, 'explicitly_disable_pq');
  assert.equal(result.state.mode, kem.MODE.DISABLED);
  assert.equal(result.state.hasPendingKemPrivateKey, false);
  assert.throws(() => kem.disableByPolicy(kem.createState({ mode: kem.MODE.ACTIVE, hasPendingKemPrivateKey: true })), /explicit downgrade/);
});

test('rejects accepted headers without a matching pending private key', () => {
  assert.throws(() => applyInbound(kem.createState({ pqEnabled: true }), accepted), /no matching pending/);
});

test('rejects malformed KEM material and peer KEM when local policy disables PQ', () => {
  assert.throws(() => applyInbound(kem.createState(), { ...base, kem: 'proposed', kemEncapsulationKey: new Uint8Array(1157) }), /valid SNTRUP761/);
  assert.throws(() => applyInbound(kem.createState({ pqEnabled: false }), proposed), /policy is disabled/);
  assert.throws(() => kem.createState({ mode: kem.MODE.ACTIVE }), /pending local KEM private key/);
});

test('local key rotation cannot silently enable PQ on a disabled connection', () => {
  assert.throws(() => kem.markLocalKemKeyRotated(kem.createState()), /while PQ mode is disabled/);
  const waiting = applyInbound(kem.createState({ pqEnabled: true }), proposed).state;
  assert.equal(kem.markLocalKemKeyRotated(waiting).hasPendingKemPrivateKey, true);
});


test('revalidates frozen caller-supplied state instead of trusting its shape', () => {
  const forged = Object.freeze({
    mode: kem.MODE.ACTIVE,
    pqEnabled: false,
    allowDowngrade: false,
    hasPendingKemPrivateKey: true
  });
  assert.throws(() => applyInbound(forged, accepted), /requires PQ to be enabled/);
});


test('rejects incomplete or out-of-range decoded PQDR header metadata', () => {
  assert.throws(() => applyInbound(kem.createState(), { ...none, maxVersion: -1 }), /unsigned 16-bit/);
  assert.throws(() => applyInbound(kem.createState(), { ...none, dhPublicKey: new Uint8Array(0) }), /68-byte X448 X.509/);
  assert.throws(() => applyInbound(kem.createState(), { ...none, dhPublicKey: new Uint8Array(56).fill(0x44) }), /68-byte X448 X.509/);
  assert.throws(() => applyInbound(kem.createState(), { ...none, msgCount: 0x100000000 }), /unsigned 32-bit/);
  const { maxVersion, ...missingVersion } = none;
  assert.throws(() => applyInbound(kem.createState(), missingVersion), /missing "maxVersion"/);
});


test('does not process repeated KEM header material outside a DH ratchet step', () => {
  const waiting = kem.applyInbound(kem.createState({ pqEnabled: true }), proposed, { dhRatchet: true }).state;
  const repeated = kem.applyInbound(waiting, accepted, { dhRatchet: false });
  assert.equal(repeated.action, 'defer_kem_until_dh_ratchet');
  assert.equal(repeated.requiresKEM, false);
  assert.deepEqual(repeated.state, waiting);
  assert.notEqual(repeated.state, waiting);
});

test('requires an explicit DH-ratchet decision before processing KEM material', () => {
  assert.throws(() => kem.applyInbound(kem.createState({ pqEnabled: true }), proposed), /explicit DH-ratchet decision/);
});


test('rejects accessor-backed local PQDR state options without invoking getters', () => {
  let invoked = false;
  const unsafe = Object.defineProperty({}, 'mode', {
    enumerable: true,
    get() { invoked = true; return kem.MODE.ACTIVE; }
  });
  assert.throws(() => kem.createState(unsafe), /own data property/);
  assert.equal(invoked, false);
});

test('revalidates frozen state snapshots before local KEM rotation and downgrade', () => {
  const forged = Object.freeze({
    mode: kem.MODE.ACTIVE,
    pqEnabled: false,
    allowDowngrade: true,
    hasPendingKemPrivateKey: true
  });
  assert.throws(() => kem.markLocalKemKeyRotated(forged), /requires PQ to be enabled/);
  assert.throws(() => kem.disableByPolicy(forged), /requires PQ to be enabled/);
});

test('rejects non-object state input instead of coercing it to defaults', () => {
  assert.throws(() => kem.createState('active'), /must be a plain object/);
  assert.throws(() => kem.createState([]), /must be a plain object/);
});


test('rejects accessor-backed authenticated PQDR header fields without invoking getters', () => {
  let invoked = false;
  const unsafe = { ...proposed };
  Object.defineProperty(unsafe, 'kem', {
    enumerable: true,
    get() { invoked = true; return 'proposed'; }
  });
  assert.throws(() => kem.applyInbound(kem.createState({ pqEnabled: true }), unsafe, { dhRatchet: true }), /own data property/);
  assert.equal(invoked, false);
});

test('rejects accessor-backed DH-ratchet decisions without invoking getters', () => {
  let invoked = false;
  const context = Object.defineProperty({}, 'dhRatchet', {
    enumerable: true,
    get() { invoked = true; return true; }
  });
  assert.throws(() => kem.applyInbound(kem.createState({ pqEnabled: true }), proposed, context), /own boolean data property/);
  assert.equal(invoked, false);
});


test('accepts null-prototype state records but rejects class instances and exotic objects', () => {
  const nullPrototypeState = Object.assign(Object.create(null), {
    mode: kem.MODE.DISABLED,
    pqEnabled: true,
    allowDowngrade: false,
    hasPendingKemPrivateKey: false
  });
  assert.deepEqual(kem.createState(nullPrototypeState), kem.createState());
  class StateRecord {
    constructor() {
      this.mode = kem.MODE.DISABLED;
      this.pqEnabled = true;
      this.allowDowngrade = false;
      this.hasPendingKemPrivateKey = false;
    }
  }
  assert.throws(() => kem.createState(new StateRecord()), /plain object/);
  assert.throws(() => kem.createState(new Date()), /plain object/);
});

test('copies KEM byte fields before returning deferred or actionable decisions', () => {
  const sourceKey = new Uint8Array(key);
  const sourceHeader = { ...proposed, kemEncapsulationKey: sourceKey };
  const result = kem.applyInbound(kem.createState({ pqEnabled: true }), sourceHeader, { dhRatchet: true });
  sourceKey.fill(0);
  assert.deepEqual(result.peerEncapsulationKey, key);
  assert.notEqual(result.peerEncapsulationKey, sourceKey);
});
