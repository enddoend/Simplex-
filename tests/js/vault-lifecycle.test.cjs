const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../assets/js/security/vault-lifecycle.js');

function emitter() {
  const listeners = new Map();
  return {
    addEventListener(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
    },
    removeEventListener(name, callback) { if (listeners.has(name)) listeners.get(name).delete(callback); },
    emit(name, event) { (listeners.get(name) || []).forEach((callback) => callback(event)); },
    count(name) { return (listeners.get(name) || new Set()).size; }
  };
}

function harness() {
  const doc = Object.assign(emitter(), { visibilityState: 'visible' });
  const win = emitter();
  const timers = new Map();
  let nextTimer = 1;
  const channel = Object.assign(emitter(), {
    messages: [],
    postMessage(value) { this.messages.push(value); },
    close() { this.closed = true; }
  });
  const locks = [];
  const lifecycle = create({
    document: doc,
    window: win,
    accountId: 42,
    idleMs: 5000,
    setTimeout(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    channelFactory: () => channel,
    onLock(reason) { locks.push(reason); }
  });
  return { doc, win, timers, channel, locks, lifecycle, fireTimer() {
    const first = timers.entries().next().value;
    assert.ok(first, 'an idle timer should be scheduled');
    timers.delete(first[0]);
    first[1].callback();
  } };
}

test('locks after the configured idle timeout and broadcasts the lock', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  assert.equal(h.timers.size, 1);
  h.fireTimer();
  assert.equal(h.lifecycle.isLocked(), true);
  assert.deepEqual(h.locks, ['idle-timeout']);
  assert.equal(h.channel.messages[0].accountId, '42');
});

test('user activity resets the idle timer while unlocked', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  const firstId = Array.from(h.timers.keys())[0];
  h.win.emit('pointerdown');
  const secondId = Array.from(h.timers.keys())[0];
  assert.notEqual(secondId, firstId);
  assert.equal(h.timers.size, 1);
});

test('locks immediately when the document becomes hidden', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  h.doc.visibilityState = 'hidden';
  h.doc.emit('visibilitychange');
  assert.equal(h.lifecycle.isLocked(), true);
  assert.deepEqual(h.locks, ['page-hidden']);
});

test('does not unlock or leave an un-timed session when unlock is attempted in a hidden tab', () => {
  const h = harness();
  h.lifecycle.start();
  h.doc.visibilityState = 'hidden';
  h.lifecycle.unlock();
  assert.equal(h.lifecycle.isLocked(), true);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.locks, ['page-hidden']);
  assert.equal(h.channel.messages.length, 1);
});

test('locks on pagehide and clears the idle timer', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  h.win.emit('pagehide');
  assert.equal(h.lifecycle.isLocked(), true);
  assert.equal(h.timers.size, 0);
  assert.deepEqual(h.locks, ['pagehide']);
});

test('accepts same-account lock messages but ignores other accounts and malformed messages', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  h.channel.emit('message', { data: { type: 'lock', version: 1, accountId: '7' } });
  assert.equal(h.lifecycle.isLocked(), false);
  h.channel.emit('message', { data: { type: 'lock', version: 1, accountId: '42' } });
  assert.equal(h.lifecycle.isLocked(), true);
  assert.deepEqual(h.locks, ['another-tab-locked']);
  assert.equal(h.channel.messages.length, 0, 'remote lock is not rebroadcast');
});

test('manual lock is idempotent and unlock starts a fresh idle timer', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  assert.equal(h.lifecycle.lock('manual'), true);
  assert.equal(h.lifecycle.lock('manual-again'), false);
  assert.equal(h.channel.messages.length, 1);
  h.lifecycle.unlock();
  assert.equal(h.lifecycle.isLocked(), false);
  assert.equal(h.timers.size, 1);
});

test('destroy removes listeners, closes the channel and prevents restart', () => {
  const h = harness();
  h.lifecycle.start().unlock();
  h.lifecycle.destroy();
  assert.equal(h.lifecycle.isLocked(), true);
  assert.equal(h.channel.closed, true);
  assert.equal(h.win.count('pointerdown'), 0);
  assert.equal(h.doc.count('visibilitychange'), 0);
  assert.throws(() => h.lifecycle.start(), /destroyed/);
});

test('requires a numeric account scope to avoid cross-account lock broadcasts', () => {
  const h = harness();
  assert.throws(() => create({ document: h.doc, window: h.win, accountId: 'all' }), /account ID/);
});
