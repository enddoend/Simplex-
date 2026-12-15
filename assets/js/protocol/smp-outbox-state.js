(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpOutboxState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TRANSITIONS = Object.freeze({
    pending: new Set(['sending', 'cancelled']),
    sending: new Set(['awaiting_ack', 'pending', 'unknown', 'failed']),
    awaiting_ack: new Set(['acknowledged', 'unknown', 'failed']),
    unknown: new Set(['acknowledged', 'failed']),
    acknowledged: new Set(),
    failed: new Set(),
    cancelled: new Set()
  });

  function validate(record) {
    if (!record || typeof record !== 'object' || typeof record.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,96}$/.test(record.id)) throw new TypeError('Invalid outbox record.');
    if (!Object.prototype.hasOwnProperty.call(TRANSITIONS, record.status)) {
      throw new TypeError('Invalid outbox status.');
    }
    return record;
  }

  function transition(record, next, detail) {
    validate(record);
    if (!Object.prototype.hasOwnProperty.call(TRANSITIONS, next) || !TRANSITIONS[record.status].has(next)) {
      throw new Error('Invalid outbox transition: ' + record.status + ' -> ' + next);
    }
    const updated = Object.assign({}, record, {
      status: next,
      updatedAt: new Date().toISOString()
    });
    if (detail !== undefined) updated.detail = String(detail).slice(0, 500);
    if (next === 'sending') updated.attempts = (Number.isInteger(record.attempts) ? record.attempts : 0) + 1;
    return Object.freeze(updated);
  }

  function deliveryOutcome(record, outcome, detail) {
    if (outcome === 'accepted') return transition(record, 'awaiting_ack', detail);
    if (outcome === 'acknowledged') {
      if (record.status === 'sending') record = transition(record, 'awaiting_ack');
      return transition(record, 'acknowledged', detail);
    }
    if (outcome === 'definitely_not_sent') return transition(record, 'pending', detail);
    if (outcome === 'ambiguous') return transition(record, 'unknown', detail);
    if (outcome === 'rejected') return transition(record, 'failed', detail);
    throw new TypeError('Unsupported delivery outcome.');
  }

  function mayTransmit(record) {
    validate(record);
    return record.status === 'pending';
  }

  return Object.freeze({ transition, deliveryOutcome, mayTransmit, statuses: Object.freeze(Object.keys(TRANSITIONS)) });
});
