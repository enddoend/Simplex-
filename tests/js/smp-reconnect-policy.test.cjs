const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-reconnect-policy.js');

test('uses capped exponential delay with deterministic symmetric jitter', () => {
  const low = create({ baseMs: 1000, maxMs: 5000, jitter: 0.2, random: () => 0 });
  const high = create({ baseMs: 1000, maxMs: 5000, jitter: 0.2, random: () => 0.999999 });
  assert.equal(low.delay(0), 800);
  assert.equal(high.delay(0), 1200);
  assert.equal(low.delay(3), 4000);
  assert.equal(high.delay(3), 5000);
  assert.equal(low.delay(10), 4000);
});

test('validates attempts, jitter and random source output', () => {
  const policy = create({ random: () => 1 });
  assert.throws(() => policy.delay(-1), /attempt/);
  assert.throws(() => policy.delay(31), /attempt/);
  assert.throws(() => policy.delay(0), /Random source/);
  assert.throws(() => create({ jitter: 0.9 }), /jitter/);
  assert.throws(() => create({ baseMs: 50000 }), /base delay/);
});

test('supports zero jitter for deterministic retry schedules', () => {
  const policy = create({ baseMs: 250, maxMs: 2000, jitter: 0, random: () => 0.5 });
  assert.deepEqual([0, 1, 2, 3, 4].map(policy.delay), [250, 500, 1000, 2000, 2000]);
});
