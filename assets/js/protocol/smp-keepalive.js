(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpKeepalive = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_INTERVAL_MS = 30000;
  const DEFAULT_TIMEOUT_MS = 10000;
  const MAX_MISSES = 2;

  function create(options) {
    const settings = options || {};
    if (typeof settings.sendPing !== 'function') throw new TypeError('A PING sender is required.');
    const onUnhealthy = typeof settings.onUnhealthy === 'function' ? settings.onUnhealthy : function () {};
    const setTimer = settings.setTimeout || setTimeout;
    const clearTimer = settings.clearTimeout || clearTimeout;
    const intervalMs = Number.isInteger(settings.intervalMs) ? settings.intervalMs : DEFAULT_INTERVAL_MS;
    const timeoutMs = Number.isInteger(settings.timeoutMs) ? settings.timeoutMs : DEFAULT_TIMEOUT_MS;
    const maxMisses = Number.isInteger(settings.maxMisses) ? settings.maxMisses : MAX_MISSES;
    if (intervalMs < 1000 || intervalMs > 300000) throw new RangeError('Keepalive interval must be between 1 and 300 seconds.');
    if (timeoutMs < 100 || timeoutMs > 60000) throw new RangeError('PONG timeout must be between 100 ms and 60 seconds.');
    if (maxMisses < 1 || maxMisses > 5) throw new RangeError('Maximum missed PONG count must be between 1 and 5.');
    if (typeof setTimer !== 'function' || typeof clearTimer !== 'function') throw new TypeError('Timer functions are required.');

    let running = false;
    let inFlight = false;
    let misses = 0;
    let intervalTimer = null;
    let timeoutTimer = null;
    let generation = 0;

    function clearTimers() {
      if (intervalTimer !== null) clearTimer(intervalTimer);
      if (timeoutTimer !== null) clearTimer(timeoutTimer);
      intervalTimer = null;
      timeoutTimer = null;
    }

    function schedule() {
      if (!running || inFlight) return;
      intervalTimer = setTimer(tick, intervalMs);
    }

    function unhealthy(error) {
      if (!running) return;
      running = false;
      clearTimers();
      try { onUnhealthy(error, misses); } catch (_) { /* observer errors are isolated */ }
    }

    function tick() {
      intervalTimer = null;
      if (!running || inFlight) return;
      inFlight = true;
      const attempt = ++generation;
      let settled = false;
      timeoutTimer = setTimer(() => {
        if (!running || attempt !== generation || settled) return;
        settled = true;
        timeoutTimer = null;
        inFlight = false;
        misses += 1;
        if (misses >= maxMisses) {
          unhealthy(new Error('SMP PONG timeout threshold reached.'));
        } else {
          schedule();
        }
      }, timeoutMs);

      let result;
      try { result = settings.sendPing(); } catch (error) {
        settled = true;
        clearTimers();
        inFlight = false;
        misses += 1;
        if (misses >= maxMisses) unhealthy(error);
        else schedule();
        return;
      }
      Promise.resolve(result).then(() => {
        if (!running || attempt !== generation || settled) return;
        settled = true;
        if (timeoutTimer !== null) clearTimer(timeoutTimer);
        timeoutTimer = null;
        inFlight = false;
        misses = 0;
        schedule();
      }, (error) => {
        if (!running || attempt !== generation || settled) return;
        settled = true;
        if (timeoutTimer !== null) clearTimer(timeoutTimer);
        timeoutTimer = null;
        inFlight = false;
        misses += 1;
        if (misses >= maxMisses) unhealthy(error instanceof Error ? error : new Error('SMP PING failed.'));
        else schedule();
      });
    }

    function start() {
      if (running) return false;
      running = true;
      misses = 0;
      schedule();
      return true;
    }

    function stop() {
      if (!running && !inFlight) return false;
      running = false;
      generation += 1;
      inFlight = false;
      clearTimers();
      return true;
    }

    return Object.freeze({
      start,
      stop,
      getState: () => Object.freeze({ running, inFlight, consecutiveMisses: misses })
    });
  }

  return Object.freeze({
    create,
    defaultIntervalMs: DEFAULT_INTERVAL_MS,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    maxMisses: MAX_MISSES
  });
});
