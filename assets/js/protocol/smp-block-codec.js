(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PFCCSmpBlockCodec = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const BLOCK_BYTES = 16384;
  const HEADER_BYTES = 2;
  const PAD_BYTE = 0x23; // ASCII '#', as specified by SMP paddedString.

  function asBytes(value, label) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError((label || 'Value') + ' must be binary data.');
  }

  function encode(transmissions) {
    if (!Array.isArray(transmissions) || transmissions.length < 1 || transmissions.length > 255) {
      throw new RangeError('SMP transport blocks require between 1 and 255 transmissions.');
    }

    const frames = transmissions.map((item) => asBytes(item, 'Transmission'));
    let bodyLength = 1;
    for (const frame of frames) {
      if (frame.byteLength < 1 || frame.byteLength > 0xffff) {
        throw new RangeError('SMP transmission length must be between 1 and 65535 bytes.');
      }
      bodyLength += 2 + frame.byteLength;
    }
    if (bodyLength > BLOCK_BYTES - HEADER_BYTES) {
      throw new RangeError('SMP transmissions exceed the fixed 16384-byte transport block.');
    }

    const block = new Uint8Array(BLOCK_BYTES);
    const view = new DataView(block.buffer);
    view.setUint16(0, bodyLength, false);
    let offset = HEADER_BYTES;
    block[offset++] = frames.length;
    for (const frame of frames) {
      view.setUint16(offset, frame.byteLength, false);
      offset += 2;
      block.set(frame, offset);
      offset += frame.byteLength;
    }
    block.fill(PAD_BYTE, offset);
    return block;
  }

  function decode(input) {
    const block = asBytes(input, 'Transport block');
    if (block.byteLength !== BLOCK_BYTES) {
      throw new RangeError('SMP transport block must be exactly 16384 bytes.');
    }

    const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
    const bodyLength = view.getUint16(0, false);
    if (bodyLength < 1 || bodyLength > BLOCK_BYTES - HEADER_BYTES) {
      throw new RangeError('SMP transport block has an invalid padded length.');
    }

    const end = HEADER_BYTES + bodyLength;
    for (let i = end; i < BLOCK_BYTES; i += 1) {
      if (block[i] !== PAD_BYTE) throw new TypeError('SMP transport block has invalid padding.');
    }

    let offset = HEADER_BYTES;
    const count = block[offset++];
    if (count < 1) throw new TypeError('SMP transport block contains no transmissions.');

    const transmissions = [];
    for (let i = 0; i < count; i += 1) {
      if (offset + 2 > end) throw new RangeError('SMP transmission length is truncated.');
      const length = view.getUint16(offset, false);
      offset += 2;
      if (length < 1 || offset + length > end) {
        throw new RangeError('SMP transmission is empty, truncated or exceeds the block.');
      }
      transmissions.push(block.slice(offset, offset + length));
      offset += length;
    }
    if (offset !== end) throw new TypeError('SMP transport block contains trailing unparsed data.');
    return transmissions;
  }

  return Object.freeze({ encode, decode, blockBytes: BLOCK_BYTES });
});
