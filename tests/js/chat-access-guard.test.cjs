'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Guard = require('../../assets/js/security/chat-access-guard.js');

test('guard re-authorizes every operation and does not cache a prior grant', async () => {
  let allowed = true;
  let checks = 0;
  const guard = Guard.create({
    authorize: async (id) => {
      checks++;
      return { allowed, contact_id: id };
    }
  });
  assert.equal(await guard.run(42, async () => 'first'), 'first');
  allowed = false;
  await assert.rejects(guard.run(42, async () => 'must-not-run'), /denied/);
  assert.equal(checks, 2);
});

test('guard rejects a grant for a different contact ID', async () => {
  const guard = Guard.create({
    authorize: async () => ({ allowed: true, contact_id: 99 })
  });
  await assert.rejects(guard.run(42, async () => true), /did not authorize this contact/);
});

test('guard fails closed when authorization throws', async () => {
  const guard = Guard.create({ authorize: async () => { throw new Error('network unavailable'); } });
  await assert.rejects(guard.run(42, async () => true), /network unavailable/);
});

test('invalidation aborts an in-flight guarded operation', async () => {
  let started;
  const ready = new Promise((resolve) => { started = resolve; });
  let observedSignal;
  const guard = Guard.create({
    authorize: async (id) => ({ allowed: true, contact_id: id })
  });
  const running = guard.run(42, async ({ signal }) => {
    observedSignal = signal;
    started();
    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    return signal.aborted;
  });
  await ready;
  guard.invalidate(42, 'membership-revoked');
  assert.equal(await running, true);
  assert.equal(observedSignal.aborted, true);
});

test('invalidation during authorization prevents the operation from starting', async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const guard = Guard.create({
    authorize: async (id) => {
      await pending;
      return { allowed: true, contact_id: id };
    }
  });
  let called = false;
  const running = guard.run(42, async () => { called = true; });
  guard.invalidate(42);
  release();
  await assert.rejects(running, /changed while authorization was in progress/);
  assert.equal(called, false);
});

test('closed guard rejects future operations', async () => {
  const guard = Guard.create({ authorize: async (id) => ({ allowed: true, contact_id: id }) });
  guard.close();
  assert.equal(guard.isClosed, true);
  await assert.rejects(guard.run(42, async () => true), /closed/);
});
