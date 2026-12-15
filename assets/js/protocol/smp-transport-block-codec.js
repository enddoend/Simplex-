(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpTransportBlockCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BLOCK_BYTES = 16384;
  const PREFIX_BYTES = 2;
  const MAX_PAYLOAD_BYTES = BLOCK_BYTES - PREFIX_BYTES;
  const MAX_TRANSMISSIONS = 255;
  const PAD_BYTE = 0x23; // ASCII '#'

  function asBytes(value) {
    if (!(value instanceof Uint8Array)) {
      throw new TypeError('SMP transport block data must be a Uint8Array.');
    }
    return value;
  }

  function readWord16(bytes, offset) {
    return (bytes[offset] << 8) | bytes[offset + 1];
  }

  function writeWord16(bytes, offset, value) {
    bytes[offset] = (value >>> 8) & 0xff;
    bytes[offset + 1] = value & 0xff;
  }

  function decodeTransportBlock(input) {
    const block = asBytes(input);
    if (block.byteLength !== BLOCK_BYTES) {
      throw new RangeError('SMP transport block must be exactly 16384 bytes.');
    }

    const payloadLength = readWord16(block, 0);
    if (payloadLength < 2 || payloadLength > MAX_PAYLOAD_BYTES) {
      throw new RangeError('SMP transport block payload length is invalid.');
    }

    for (let i = PREFIX_BYTES + payloadLength; i < BLOCK_BYTES; i += 1) {
      if (block[i] !== PAD_BYTE) {
        throw new TypeError('SMP transport block padding is invalid.');
      }
    }

    const payloadEnd = PREFIX_BYTES + payloadLength;
    let offset = PREFIX_BYTES;
    const count = block[offset];
    offset += 1;
    if (count < 1) throw new RangeError('SMP transport block must contain at least one transmission.');

    const transmissions = [];
    for (let i = 0; i < count; i += 1) {
      if (offset + 2 > payloadEnd) {
        throw new RangeError('SMP transmission length is truncated.');
      }
      const length = readWord16(block, offset);
      offset += 2;
      if (length < 1 || offset + length > payloadEnd) {
        throw new RangeError('SMP transmission is empty or exceeds the declared payload.');
      }
      transmissions.push(block.slice(offset, offset + length));
      offset += length;
    }

    if (offset !== payloadEnd) {
      throw new RangeError('SMP transport block contains trailing unparsed payload bytes.');
    }

    return Object.freeze(transmissions);
  }

  function encodeTransportBlock(input) {
    if (!Array.isArray(input) || input.length < 1 || input.length > MAX_TRANSMISSIONS) {
      throw new RangeError('SMP transport block requires 1 to 255 transmissions.');
    }

    const frames = input.map((frame) => {
      const bytes = asBytes(frame);
      if (bytes.byteLength < 1 || bytes.byteLength > 0xffff) {
        throw new RangeError('SMP transmission length must be between 1 and 65535 bytes.');
      }
      return bytes.slice();
    });

    const payloadLength = 1 + frames.reduce((sum, frame) => sum + 2 + frame.byteLength, 0);
    if (payloadLength > MAX_PAYLOAD_BYTES) {
      throw new RangeError('SMP transmissions exceed the 16384-byte transport block.');
    }

    const output = new Uint8Array(BLOCK_BYTES);
    output.fill(PAD_BYTE);
    writeWord16(output, 0, payloadLength);
    let offset = PREFIX_BYTES;
    output[offset] = frames.length;
    offset += 1;

    frames.forEach((frame) => {
      writeWord16(output, offset, frame.byteLength);
      offset += 2;
      output.set(frame, offset);
      offset += frame.byteLength;
      frame.fill(0);
    });

    return output;
  }

  return Object.freeze({
    BLOCK_BYTES,
    MAX_PAYLOAD_BYTES,
    MAX_TRANSMISSIONS,
    decodeTransportBlock,
    encodeTransportBlock
  });
});
