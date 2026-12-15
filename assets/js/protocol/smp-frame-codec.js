'use strict';

/**
 * Internal fixed-size adapter envelope used by browser transport tests.
 * This is NOT the SimpleX SMP wire codec and must not be connected directly
 * to an SMP relay. A protocol-authentic encoder/decoder is a separate task.
 */
const BLOCK_SIZE = 16384;
const MAGIC = Uint8Array.of(0x53, 0x58, 0x54, 0x31); // "SXT1"
const HEADER_SIZE = 6;
const MAX_RECORDS = 128;

function bytes(value, name) {
  if (!(value instanceof Uint8Array)) throw new TypeError(name + ' must be Uint8Array');
  return value;
}
function u16(view, offset, value) { view.setUint16(offset, value, false); }
function readBytes(view, offset, length) {
  if (length > view.byteLength - offset) throw new Error('Malformed transport block: truncated field');
  return view.slice(offset, offset + length);
}
function encodeBlock(records) {
  if (!Array.isArray(records) || records.length < 1 || records.length > MAX_RECORDS) {
    throw new TypeError('records must be a non-empty bounded array');
  }
  const normalized = records.map((record) => {
    if (!record || typeof record !== 'object') throw new TypeError('record must be an object');
    const command = bytes(record.command, 'command');
    const authorization = record.authorization === undefined ? new Uint8Array(0) : bytes(record.authorization, 'authorization');
    const correlationId = record.correlationId === undefined ? new Uint8Array(0) : bytes(record.correlationId, 'correlationId');
    const entityId = record.entityId === undefined ? new Uint8Array(0) : bytes(record.entityId, 'entityId');
    if (command.length > 8192 || authorization.length > 2048 || correlationId.length > 64 || entityId.length > 512) {
      throw new RangeError('transport field exceeds internal adapter limit');
    }
    return { command, authorization, correlationId, entityId };
  });
  let required = HEADER_SIZE;
  for (const r of normalized) required += 8 + r.authorization.length + r.correlationId.length + r.entityId.length + r.command.length;
  if (required > BLOCK_SIZE) throw new RangeError('transport block capacity exceeded');

  const out = new Uint8Array(BLOCK_SIZE);
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  u16(view, 4, normalized.length);
  let offset = HEADER_SIZE;
  for (const r of normalized) {
    u16(view, offset, r.authorization.length); offset += 2;
    u16(view, offset, r.correlationId.length); offset += 2;
    u16(view, offset, r.entityId.length); offset += 2;
    u16(view, offset, r.command.length); offset += 2;
    for (const field of [r.authorization, r.correlationId, r.entityId, r.command]) {
      out.set(field, offset); offset += field.length;
    }
  }
  return out;
}
function decodeBlock(input) {
  const block = bytes(input, 'block');
  if (block.length !== BLOCK_SIZE) throw new Error('Malformed transport block: invalid block size');
  for (let i = 0; i < MAGIC.length; i++) if (block[i] !== MAGIC[i]) throw new Error('Malformed transport block: invalid magic');
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const count = view.getUint16(4, false);
  if (count < 1 || count > MAX_RECORDS) throw new Error('Malformed transport block: invalid record count');
  let offset = HEADER_SIZE;
  const records = [];
  for (let i = 0; i < count; i++) {
    if (offset + 8 > block.length) throw new Error('Malformed transport block: truncated record header');
    const lengths = [0, 0, 0, 0].map(() => { const n = view.getUint16(offset, false); offset += 2; return n; });
    const fields = lengths.map((n) => { const value = readBytes(block, offset, n); offset += n; return value; });
    records.push(Object.freeze({
      authorization: fields[0],
      correlationId: fields[1],
      entityId: fields[2],
      command: fields[3]
    }));
  }
  for (; offset < block.length; offset++) if (block[offset] !== 0) throw new Error('Malformed transport block: non-zero padding');
  return records;
}
module.exports = Object.freeze({ BLOCK_SIZE, encodeBlock, decodeBlock });
