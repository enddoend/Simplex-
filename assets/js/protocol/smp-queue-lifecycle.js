(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpQueueLifecycle = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRANSITIONS = Object.freeze({
    idle: ['creating'],
    creating: ['awaiting_ids', 'failed'],
    awaiting_ids: ['queue_created', 'failed'],
    queue_created: ['subscribing', 'failed'],
    subscribing: ['active', 'failed'],
    active: ['ended', 'failed'],
    ended: [],
    failed: []
  });

  function copyBytes(value, label) {
    if (!(value instanceof Uint8Array) && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
      throw new TypeError(label + ' must be binary data.');
    }
    const bytes = value instanceof Uint8Array
      ? value
      : value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (!bytes.byteLength) throw new RangeError(label + ' cannot be empty.');
    return bytes.slice();
  }

  class QueueLifecycle {
    constructor(options = {}) {
      this._state = 'idle';
      this._queueId = null;
      this._serverDhKey = null;
      this._failureCode = null;
      this._onChange = typeof options.onChange === 'function' ? options.onChange : null;
    }

    _move(next, patch = {}) {
      if (!TRANSITIONS[this._state].includes(next)) {
        throw new Error('Invalid SMP queue transition: ' + this._state + ' -> ' + next + '.');
      }
      this._state = next;
      if (Object.prototype.hasOwnProperty.call(patch, 'queueId')) this._queueId = patch.queueId;
      if (Object.prototype.hasOwnProperty.call(patch, 'serverDhKey')) this._serverDhKey = patch.serverDhKey;
      if (Object.prototype.hasOwnProperty.call(patch, 'failureCode')) this._failureCode = patch.failureCode;
      const snapshot = this.snapshot();
      if (this._onChange) {
        try { this._onChange(snapshot); } catch (_) { /* Observer failures do not alter protocol state. */ }
      }
      return snapshot;
    }

    startCreate() { return this._move('creating'); }
    awaitIds() { return this._move('awaiting_ids'); }

    acceptIds(result) {
      if (!result || typeof result !== 'object') throw new TypeError('SMP IDS result is required.');
      const queueId = copyBytes(result.queueId, 'SMP queue ID');
      const serverDhKey = copyBytes(result.serverDhKey, 'SMP server public key');
      return this._move('queue_created', { queueId, serverDhKey });
    }

    beginSubscribe() {
      if (!this._queueId || !this._serverDhKey) throw new Error('SMP queue identifiers are not available.');
      return this._move('subscribing');
    }

    markSubscribed() { return this._move('active'); }
    end() { return this._move('ended'); }

    fail(code) {
      if (typeof code !== 'string' || !/^[A-Z0-9_]{1,32}$/.test(code)) {
        throw new TypeError('SMP failure code must be a short uppercase protocol code.');
      }
      return this._move('failed', { failureCode: code });
    }

    snapshot() {
      return Object.freeze({
        state: this._state,
        queueId: this._queueId ? this._queueId.slice() : null,
        serverDhKey: this._serverDhKey ? this._serverDhKey.slice() : null,
        failureCode: this._failureCode
      });
    }
  }

  return Object.freeze({ QueueLifecycle, states: Object.freeze(Object.keys(TRANSITIONS)) });
});
