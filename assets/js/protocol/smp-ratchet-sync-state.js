(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpRatchetSyncState = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STATES = Object.freeze({
    OK: 'RSOk',
    ALLOWED: 'RSAllowed',
    REQUIRED: 'RSRequired',
    STARTED: 'RSStarted',
    AGREED: 'RSAgreed'
  });
  const VALUES = Object.freeze(Object.values(STATES));

  function assertState(state) {
    if (!VALUES.includes(state)) throw new TypeError('Unknown SimpleX ratchet synchronization state.');
  }

  function requireAuthenticatedEvent(event) {
    const descriptor = Object.getOwnPropertyDescriptor(event, 'authenticated');
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
        descriptor.value !== true) {
      throw new TypeError('Ratchet synchronization event must carry an own authenticated=true data property.');
    }
  }

  function transition(state, event) {
    assertState(state);
    if (!event || typeof event !== 'object' || Array.isArray(event)) {
      throw new TypeError('A ratchet synchronization event is required.');
    }
    const prototype = Object.getPrototypeOf(event);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Ratchet synchronization event must be a plain object.');
    }
    const descriptor = Object.getOwnPropertyDescriptor(event, 'type');
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value') ||
        typeof descriptor.value !== 'string') {
      throw new TypeError('Ratchet synchronization event type must be an own string data property.');
    }
    let next;
    switch (descriptor.value) {
      case 'desync_allowed':
        if (state === STATES.OK) next = STATES.ALLOWED;
        else if (state === STATES.ALLOWED || state === STATES.REQUIRED) next = state;
        else throw new Error('Cannot mark ratchet desynchronization during an active resynchronization.');
        break;
      case 'desync_required':
        if (state === STATES.OK || state === STATES.ALLOWED) next = STATES.REQUIRED;
        else if (state === STATES.REQUIRED) next = state;
        else throw new Error('Cannot escalate desynchronization during an active resynchronization.');
        break;
      case 'start':
        if (state !== STATES.ALLOWED && state !== STATES.REQUIRED) {
          throw new Error('Ratchet resynchronization can start only from RSAllowed or RSRequired.');
        }
        next = STATES.STARTED;
        break;
      case 'ratchet_key_received': {
        requireAuthenticatedEvent(event);
        const answeredDescriptor = Object.getOwnPropertyDescriptor(event, 'answeredKeyHashPresent');
        if (answeredDescriptor && (!Object.prototype.hasOwnProperty.call(answeredDescriptor, 'value') ||
            typeof answeredDescriptor.value !== 'boolean')) {
          throw new TypeError('Ratchet key answered-hash indicator must be an own boolean data property.');
        }
        const matchedDescriptor = Object.getOwnPropertyDescriptor(event, 'answeredKeyHashMatched');
        if (matchedDescriptor && (!Object.prototype.hasOwnProperty.call(matchedDescriptor, 'value') ||
            typeof matchedDescriptor.value !== 'boolean')) {
          throw new TypeError('Ratchet key answered-hash match must be an own boolean data property.');
        }
        const hasAnsweredHash = Boolean(answeredDescriptor && answeredDescriptor.value === true);
        // SimpleX Agent treats these cases differently:
        // - RSAgreed + any answered hash is a synchronization conflict.
        // - RSStarted + an answered hash completes only if it matches the
        //   locally pending X3DH ratchet keys.
        // - An unmatched hash in RSStarted, or a hash in another state, is
        //   recorded/ignored without falsely declaring agreement.
        if (state === STATES.AGREED && hasAnsweredHash) {
          next = STATES.REQUIRED;
        } else if (state === STATES.STARTED && hasAnsweredHash) {
          if (!matchedDescriptor) {
            throw new TypeError('A started ratchet receiving an answered hash requires a trusted match result.');
          }
          next = matchedDescriptor.value ? STATES.AGREED : STATES.STARTED;
        } else if (state === STATES.STARTED || !hasAnsweredHash) {
          next = STATES.AGREED;
        } else {
          next = state;
        }
        break;
      }
      case 'message_decrypted':
        requireAuthenticatedEvent(event);
        if (state === STATES.OK || state === STATES.ALLOWED || state === STATES.REQUIRED || state === STATES.AGREED) {
          next = STATES.OK;
        } else {
          throw new Error('A successfully decrypted message cannot complete synchronization before ratchet agreement.');
        }
        break;
      default:
        throw new TypeError('Unsupported SimpleX ratchet synchronization event.');
    }
    return Object.freeze({ previousState: state, state: next, changed: next !== state });
  }

  // Mirrors SimpleXMQ's cryptoErrToSyncState mapping in Agent.Protocol.
  function stateForCryptoError(error) {
    switch (error) {
      case 'DECRYPT_AES':
      case 'DECRYPT_CB':
      case 'RATCHET_EARLIER':
        return STATES.ALLOWED;
      case 'RATCHET_HEADER':
      case 'RATCHET_SKIPPED':
      case 'RATCHET_SYNC':
        return STATES.REQUIRED;
      default:
        throw new TypeError('Unsupported SimpleX agent crypto error.');
    }
  }

  function canStart(state) {
    assertState(state);
    return state === STATES.ALLOWED || state === STATES.REQUIRED;
  }

  function canSendApplicationMessage(state) {
    assertState(state);
    return state !== STATES.REQUIRED && state !== STATES.STARTED && state !== STATES.AGREED;
  }

  return Object.freeze({ STATES, transition, stateForCryptoError, canStart, canSendApplicationMessage });
});
