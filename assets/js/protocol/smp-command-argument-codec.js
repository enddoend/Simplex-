(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpCommandArgumentCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NO_ARGUMENTS = Object.freeze(['PING', 'SUB', 'GET', 'OFF', 'DEL', 'QUE', 'LDEL', 'NDEL']);
  const MAX_SEND_MESSAGE_BYTES = 16048;

  function plain(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new TypeError('Decoded SMP command must be a plain object.');
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Decoded SMP command must be a plain object.');
    }
  }

  function own(value, key) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
      throw new TypeError('Decoded SMP command must contain own data fields only.');
    }
    return descriptor.value;
  }

  function readShortString(payload, offset, label) {
    if (offset >= payload.byteLength) {
      throw new RangeError('SMP ' + label + ' is missing its length prefix.');
    }
    const length = payload[offset];
    if (length === 0 || offset + 1 + length > payload.byteLength) {
      throw new RangeError('SMP ' + label + ' length is invalid or truncated.');
    }
    return { value: payload.slice(offset + 1, offset + 1 + length), next: offset + 1 + length };
  }


  function readLargeString(payload, offset, label) {
    if (offset + 2 > payload.byteLength) {
      throw new RangeError('SMP ' + label + ' is missing its Word16 length prefix.');
    }
    const length = (payload[offset] << 8) | payload[offset + 1];
    const start = offset + 2;
    if (start + length > payload.byteLength) {
      throw new RangeError('SMP ' + label + ' length is truncated.');
    }
    return { value: payload.slice(start, start + length), next: start + length };
  }

  function readFlag(payload, offset, label) {
    if (offset >= payload.byteLength || (payload[offset] !== 0x30 && payload[offset] !== 0x31)) {
      throw new TypeError('SMP ' + label + ' must be encoded as ASCII 0 or 1.');
    }
    return { enabled: payload[offset] === 0x31, next: offset + 1 };
  }

  function readX509(payload, offset, label) {
    return readShortString(payload, offset, label);
  }

  function decodeNew(payload) {
    let offset = 0;
    const recipientAuthKey = readX509(payload, offset, 'NEW recipient authorization key');
    offset = recipientAuthKey.next;
    const recipientDhKey = readX509(payload, offset, 'NEW recipient DH key');
    offset = recipientDhKey.next;

    const basic = readFlag(payload, offset, 'NEW basic-auth flag');
    offset = basic.next;
    let basicAuth = null;
    if (basic.enabled) {
      const password = readShortString(payload, offset, 'NEW basic-auth password');
      basicAuth = password.value;
      offset = password.next;
    }

    if (offset >= payload.byteLength || (payload[offset] !== 0x53 && payload[offset] !== 0x43)) {
      throw new TypeError('SMP NEW subscription mode must be S or C.');
    }
    const subscribeMode = payload[offset] === 0x53 ? 'subscribe' : 'create-only';
    offset += 1;

    const queueDataFlag = readFlag(payload, offset, 'NEW queue-request-data flag');
    offset = queueDataFlag.next;
    let queueRequest = null;
    if (queueDataFlag.enabled) {
      if (offset >= payload.byteLength || (payload[offset] !== 0x4d && payload[offset] !== 0x43)) {
        throw new TypeError('SMP NEW queue-request-data type must be M or C.');
      }
      const mode = payload[offset] === 0x4d ? 'messaging' : 'contact';
      offset += 1;
      const linkDataFlag = readFlag(payload, offset, 'NEW link-data flag');
      offset = linkDataFlag.next;
      if (linkDataFlag.enabled) {
        let linkId = null;
        if (mode === 'contact') {
          const parsedLinkId = readShortString(payload, offset, 'NEW link ID');
          linkId = parsedLinkId.value;
          offset = parsedLinkId.next;
        }
        const senderId = readShortString(payload, offset, 'NEW sender ID');
        offset = senderId.next;
        const fixedData = readLargeString(payload, offset, 'NEW encrypted fixed link data');
        offset = fixedData.next;
        const userData = readLargeString(payload, offset, 'NEW encrypted user data');
        offset = userData.next;
        queueRequest = Object.freeze({
          mode,
          linkId,
          senderId: senderId.value,
          encryptedFixedData: fixedData.value,
          encryptedUserData: userData.value
        });
      } else {
        queueRequest = Object.freeze({ mode, linkId: null, senderId: null, encryptedFixedData: null, encryptedUserData: null });
      }
    }

    const ntfFlag = readFlag(payload, offset, 'NEW notification-credentials flag');
    offset = ntfFlag.next;
    let notificationCredentials = null;
    if (ntfFlag.enabled) {
      const notifierKey = readX509(payload, offset, 'NEW notifier authorization key');
      offset = notifierKey.next;
      const notifierDhKey = readX509(payload, offset, 'NEW notification DH key');
      offset = notifierDhKey.next;
      notificationCredentials = Object.freeze({
        notifierPublicKey: notifierKey.value,
        recipientDhPublicKey: notifierDhKey.value
      });
    }
    if (offset !== payload.byteLength) {
      throw new TypeError('SMP NEW contains trailing bytes after its declared arguments.');
    }
    return Object.freeze({
      tag: 'NEW',
      arguments: Object.freeze({
        recipientAuthPublicKey: recipientAuthKey.value,
        recipientDhPublicKey: recipientDhKey.value,
        basicAuth,
        subscribeMode,
        queueRequest,
        notificationCredentials
      })
    });
  }

  function decodeLset(payload) {
    const linkId = readShortString(payload, 0, 'LSET link ID');
    const fixedData = readLargeString(payload, linkId.next, 'LSET encrypted fixed link data');
    const userData = readLargeString(payload, fixedData.next, 'LSET encrypted user data');
    if (userData.next !== payload.byteLength) {
      throw new TypeError('SMP LSET contains trailing bytes after its two encrypted data fields.');
    }
    return Object.freeze({
      tag: 'LSET',
      arguments: Object.freeze({
        linkId: linkId.value,
        encryptedFixedData: fixedData.value,
        encryptedUserData: userData.value
      })
    });
  }

  function decode(decoded) {
    plain(decoded);
    const tag = own(decoded, 'tag');
    const payload = own(decoded, 'payload');
    if (typeof tag !== 'string' || !(payload instanceof Uint8Array)) {
      throw new TypeError('Decoded SMP command tag and payload are required.');
    }

    if (tag === 'NEW') return decodeNew(payload);\n    if (tag === 'LSET') return decodeLset(payload);\n\n    if (NO_ARGUMENTS.includes(tag)) {
      if (payload.byteLength !== 0) {
        throw new TypeError('SMP ' + tag + ' does not accept command arguments.');
      }
      return Object.freeze({ tag, arguments: Object.freeze({}) });
    }

    if (tag === 'RKEY') {
      if (payload.byteLength < 2) {
        throw new RangeError('SMP RKEY requires a non-empty counted public-key list.');
      }
      const count = payload[0];
      if (count === 0) throw new RangeError('SMP RKEY public-key count must be non-zero.');
      const keys = [];
      let offset = 1;
      for (let index = 0; index < count; index += 1) {
        const parsed = readShortString(payload, offset, 'RKEY public key');
        keys.push(parsed.value);
        offset = parsed.next;
      }
      if (offset !== payload.byteLength) {
        throw new TypeError('SMP RKEY contains trailing bytes after the declared public-key list.');
      }
      return Object.freeze({ tag, arguments: Object.freeze({ publicKeys: Object.freeze(keys) }) });
    }

    if (tag === 'NKEY') {
      const first = readShortString(payload, 0, 'NKEY notifier public key');
      const second = readShortString(payload, first.next, 'NKEY recipient notification DH public key');
      if (second.next !== payload.byteLength) {
        throw new TypeError('SMP NKEY contains trailing bytes after its two public keys.');
      }
      return Object.freeze({
        tag,
        arguments: Object.freeze({ notifierPublicKey: first.value, recipientDhPublicKey: second.value })
      });
    }

    if (tag === 'KEY' || tag === 'SKEY') {
      if (payload.byteLength < 2) {
        throw new RangeError('SMP ' + tag + ' requires a length-prefixed public key.');
      }
      const length = payload[0];
      if (length === 0 || payload.byteLength !== length + 1) {
        throw new RangeError('SMP ' + tag + ' public key length is invalid or truncated.');
      }
      return Object.freeze({
        tag,
        arguments: Object.freeze({ publicKey: payload.slice(1) })
      });
    }

    if (tag === 'SEND') {
      if (payload.byteLength < 3) {
        throw new RangeError('SMP SEND requires a notification flag, separator and encrypted message.');
      }
      const flag = payload[0];
      if (flag !== 0x54 && flag !== 0x46) {
        throw new TypeError('SMP SEND notification flag must be T or F.');
      }
      if (payload[1] !== 0x20) {
        throw new TypeError('SMP SEND notification flag must be followed by one ASCII space.');
      }
      const encryptedMessage = payload.slice(2);
      if (encryptedMessage.byteLength > MAX_SEND_MESSAGE_BYTES) {
        throw new RangeError('SMP SEND encrypted message exceeds the 16,048-byte protocol limit.');
      }
      return Object.freeze({
        tag,
        arguments: Object.freeze({
          notification: flag === 0x54,
          encryptedMessage
        })
      });
    }

    if (tag === 'ACK') {
      if (payload.byteLength < 2) {
        throw new RangeError('SMP ACK requires a length-prefixed message ID.');
      }
      const length = payload[0];
      if (length === 0 || payload.byteLength !== length + 1) {
        throw new RangeError('SMP ACK message ID length is invalid or truncated.');
      }
      return Object.freeze({
        tag,
        arguments: Object.freeze({ messageId: payload.slice(1) })
      });
    }

    throw new TypeError('SMP argument decoder is not implemented for command ' + tag + '.');
  }

  return Object.freeze({ decode, noArgumentTags: NO_ARGUMENTS });
});
