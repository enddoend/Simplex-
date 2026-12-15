const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/protocol/smp-keepalive.js');

function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    setTimeout(fn, delay) { const id = next++; timers.set(id, { at: now + delay, fn }); return id; },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let selected = null;
        for (const [id, timer] of timers) {
          if (timer.at <= target && (!selected || timer.at < selected.timer.at)) selected = { id, timer };
        }
        if (!selected) break;
        now = selected.timer.at;
        timers.delete(selected.id);
        selected.timer.fn();
      }
      now = target;
    },
    get size() { return timers.size; }
  };
}

test('schedules a PING and resets missed count after a successful PONG promise', async () => {
  const clock = fakeClock();
  let pings = 0;
  const keepalive = create({
    intervalMs: 1000, timeoutMs: 500, setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout, sendPing: () => { pings += 1; return Promise.resolve(); }
  });
  assert.equal(keepalive.start(), true);
  clock.advance(1000);
  await Promise.resolve();
  assert.equal(pings, 1);
  assert.equal(keepalive.getState().inFlight, false);
  assert.equal(keepalive.getState().consecutiveMisses, 0);
  keepalive.stop();
  assert.equal(clock.size, 0);
});

test('does not overlap PINGs and stops after consecutive PONG timeouts', () => {
  const clock = fakeClock();
  let pings = 0;
  let unhealthy = 0;
  const keepalive = create({
    intervalMs: 1000, timeoutMs: 500, maxMisses: 2,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    sendPing: () => { pings += 1; return new Promise(() => {}); },
    onUnhealthy: () => { unhealthy += 1; }
  });
  keepalive.start();
  clock.advance(1000);
  assert.equal(pings, 1);
  clock.advance(500);
  assert.equal(pings, 1);
  clock.advance(1000);
  assert.equal(pings, 2);
  clock.advance(500);
  assert.equal(unhealthy, 1);
  assert.equal(keepalive.getState().running, false);
});

test('retries a rejected PING and recovers on the next success', async () => {
  const clock = fakeClock();
  let pings = 0;
  const keepalive = create({
    intervalMs: 1000, timeoutMs: 500, maxMisses: 2,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    sendPing: () => (++pings === 1 ? Promise.reject(new Error('temporary')) : Promise.resolve())
  });
  keepalive.start();
  clock.advance(1000);
  await Promise.resolve();
  clock.advance(1000);
  await Promise.resolve();
  assert.equal(pings, 2);
  assert.equal(keepalive.getState().consecutiveMisses, 0);
  keepalive.stop();
});

test('stop invalidates an in-flight PING and clears timers', () => {
  const clock = fakeClock();
  const keepalive = create({
    intervalMs: 1000, timeoutMs: 500,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    sendPing: () => new Promise(() => {})
  });
  keepalive.start();
  clock.advance(1000);
  assert.equal(keepalive.stop(), true);
  assert.equal(clock.size, 0);
  assert.equal(keepalive.getState().inFlight, false);
});

test('validates limits and required sender', () => {
  assert.throws(() => create({}), /PING sender/);
  assert.throws(() => create({ sendPing() {}, intervalMs: 10 }), /interval/);
  assert.throws(() => create({ sendPing() {}, maxMisses: 99 }), /missed PONG/);
});
