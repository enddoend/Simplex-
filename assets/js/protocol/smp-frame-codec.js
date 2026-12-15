(function (root, factory) {
  'use strict';
  const api = factory(
    typeof module === 'object' && module.exports ? require('./smp-transport-block-codec.js') : root.PFCCSmpTransportBlockCodec,
    typeof module === 'object' && module.exports ? require('./smp-transmission-codec.js') : root.PFCCSmpTransmissionCodec
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpFrameCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (blockCodec, transmissionCodec) {
  'use strict';

  if (!blockCodec || !transmissionCodec) {
    throw new Error('SMP block and transmission codecs must be loaded before the frame codec.');
  }

  function decodeBlock(input, options) {
    const rawTransmissions = blockCodec.decodeTransportBlock(input);
    const parsed = rawTransmissions.map((transmission) =>
      transmissionCodec.decode(transmission, options)
    );
    return Object.freeze(parsed);
  }

  function encodeBlock(transmissions, options) {
    if (!Array.isArray(transmissions) || transmissions.length < 1) {
      throw new TypeError('At least one SMP transmission is required.');
    }
    const rawTransmissions = transmissions.map((transmission) =>
      transmissionCodec.encode(transmission, options)
    );
    return blockCodec.encodeTransportBlock(rawTransmissions);
  }

  return Object.freeze({ decodeBlock, encodeBlock });
});
