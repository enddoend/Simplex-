(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpReconnectPolicy = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_BASE_MS = 1000;
  const DEFAULT_MAX_MS = 60000;
  const DEFAULT_JITTER = 0.2;

  function create(options) {
    const settings = options || {};
    const baseMs = Number.isInteger(settings.baseMs) ? settings.baseMs : DEFAULT_BASE_MS;
    const maxMs = Number.isInteger(settings.maxMs) ? settings.maxMs : DEFAULT_MAX_MS;
    const jitter = typeof settings.jitter === 'number' ? settings.jitter : DEFAULT_JITTER;
    const random = typeof settings.random === 'function' ? settings.random : Math.random;
    if (baseMs < 100 || baseMs > 30000) throw new RangeError('Reconnect base delay must be between 100 and 30000 ms.');
    if (maxMs < baseMs || maxMs > 300000) throw new RangeError('Reconnect maximum delay must be between base delay and 300000 ms.');
    if (!Number.isFinite(jitter) || jitter < 0 || jitter > 0.5) throw new RangeError('Reconnect jitter must be between 0 and 0.5.');
    if (typeof random !== 'function') throw new TypeError('A random source is required.');

    function delay(attempt) {
      if (!Number.isInteger(attempt) || attempt < 0 || attempt > 30) {
        throw new RangeError('Reconnect attempt must be an integer between 0 and 30.');
      }
      const ceiling = Math.min(maxMs, baseMs * (2 ** attempt));
      const sample = Number(random());
      if (!Number.isFinite(sample) || sample < 0 || sample >= 1) {
        throw new RangeError('Random source must return a value in [0, 1).');
      }
      const factor = 1 - jitter + (2 * jitter * sample);
      return Math.max(0, Math.min(maxMs, Math.round(ceiling * factor)));
    }

    return Object.freeze({ delay, baseMs, maxMs, jitter });
  }

  return Object.freeze({
    create,
    defaultBaseMs: DEFAULT_BASE_MS,
    defaultMaxMs: DEFAULT_MAX_MS,
    defaultJitter: DEFAULT_JITTER
  });
});
