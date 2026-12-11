// -----------------------------------------------------------------------------
// Panel frames and their transport over the cloud WebSocket (PROTOCOL.md §4.1–4.3).
//
// A frame is `type(1) ‖ seq(LE16) ‖ len(LE16) ‖ payload ‖ check(16)`. For the
// encrypted types (D d E e G g) everything after the 5-byte header, check
// included, is AES-CFB encrypted. On the WebSocket a frame travels as
// `"(" + base64 + ")"`; the cloud does not align frames with messages, so the
// receiving side buffers across messages (FrameReassembler).
// -----------------------------------------------------------------------------

import { CHECK_LEN, cfbDecrypt, cfbEncrypt, check16 } from './crypto.js';

export const HEADER_LEN = 5;
export const MIN_FRAME_LEN = HEADER_LEN + CHECK_LEN;
const RX_SEQ_WRAP_GAP = 128;
const ENCRYPTED_TYPES = new Set(['D', 'd', 'E', 'e', 'G', 'g']);
// Most bytes held without a complete frame before the stream is rejected.
export const MAX_BUFFER = 64 * 1024;

/**
 * Encode like Android `Base64.encodeToString(data, DEFAULT)`, which the app
 * uses: standard alphabet, a newline after every 76 characters and a trailing
 * newline.
 */
export function androidBase64(data) {
  const text = Buffer.from(data).toString('base64');
  if (text.length === 0) {
    return '';
  }
  return `${text.match(/.{1,76}/g).join('\n')}\n`;
}

/** Wrap bytes for the WebSocket: `"(" + base64 + ")"`. */
export function wrap(data) {
  return `(${androidBase64(data)})`;
}

/** Build a frame, encrypting bytes 5 onwards for the encrypted types. */
export function buildFrame(type, seq, payload, key) {
  const header = Buffer.alloc(HEADER_LEN);
  header[0] = type.charCodeAt(0);
  header.writeUInt16LE(seq & 0xffff, 1);
  header.writeUInt16LE(payload.length, 3);
  const body = Buffer.concat([payload, check16(Buffer.concat([header, payload]))]);
  if (!ENCRYPTED_TYPES.has(type)) {
    return Buffer.concat([header, body]);
  }
  if (!key) {
    throw new Error(`frame type ${type} is encrypted but no key was agreed`);
  }
  return Buffer.concat([header, cfbEncrypt(key, header[0], payload.length, seq, body)]);
}

/** The 16-bit sequence number of a frame header, read unsigned. */
export function headerSeq(raw) {
  return raw[1] | (raw[2] << 8);
}

/**
 * Decrypt (encrypted types) and verify a frame. Resolves `null` when the
 * check does not match: the caller NACKs it.
 */
export function openFrame(raw, key, seqFull) {
  if (raw.length < MIN_FRAME_LEN) {
    return null;
  }
  const type = String.fromCharCode(raw[0]);
  const payloadLength = raw.length - MIN_FRAME_LEN;
  let body = raw.subarray(HEADER_LEN);
  if (ENCRYPTED_TYPES.has(type)) {
    if (!key) {
      return null;
    }
    body = cfbDecrypt(key, raw[0], payloadLength, seqFull, body);
  }
  const payload = body.subarray(0, payloadLength);
  const check = body.subarray(payloadLength);
  if (!check16(Buffer.concat([raw.subarray(0, HEADER_LEN), payload])).equals(check)) {
    return null;
  }
  return { type, seq: seqFull, payload: Buffer.from(payload) };
}

/**
 * The app's rules for the panel sequence numbers: the first frame carries
 * 1..127, each next one is ahead of the last by less than 128, or wraps from
 * above 65408 to below 128 (only that frame gets the high 16 bits added).
 * Resolves the full seq used in the nonce, or `null` to reject the frame.
 */
export function acceptPanelSeq(last, seq16) {
  const lastFull = last >>> 0;
  if (lastFull === 0 && seq16 !== 0) {
    return seq16 < RX_SEQ_WRAP_GAP ? seq16 : null;
  }
  const last16 = lastFull & 0xffff;
  if (seq16 < last16) {
    if (seq16 >= RX_SEQ_WRAP_GAP || last16 <= 0x10000 - RX_SEQ_WRAP_GAP) {
      return null;
    }
    const high = lastFull - last16;
    return (high + 0x10000 + seq16) % 2 ** 32;
  }
  if (seq16 <= last16 || seq16 - last16 >= RX_SEQ_WRAP_GAP) {
    return null;
  }
  return seq16;
}

const OPEN = 0x28; // (
const CLOSE = 0x29; // )

function isFrameStart(byte) {
  return byte === OPEN || (byte >= 0x61 && byte <= 0x66); // ( or a-f
}

/**
 * Reassemble panel frames from WebSocket messages: one message may carry
 * several `(…)` frames, one frame may be split across messages, a message may
 * start with a space. Raw binary frames (starting with a-f) are handled too.
 */
export class FrameReassembler {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  /** Append data, return every complete frame now available (oldest first). */
  feed(data) {
    this.buffer = Buffer.concat([this.buffer, Buffer.from(data)]);
    const frames = [];
    for (let frame = this.next(); frame !== null; frame = this.next()) {
      frames.push(frame);
    }
    if (this.buffer.length > MAX_BUFFER) {
      this.buffer = Buffer.alloc(0);
      throw new Error('too many bytes buffered without a complete panel frame');
    }
    return frames;
  }

  next() {
    let start = 0;
    while (start < this.buffer.length && !isFrameStart(this.buffer[start])) {
      start += 1;
    }
    this.buffer = this.buffer.subarray(start);
    if (this.buffer.length === 0) {
      return null;
    }
    if (this.buffer[0] === OPEN) {
      const end = this.buffer.indexOf(CLOSE);
      if (end < 0) {
        return null;
      }
      const text = this.buffer
        .subarray(1, end)
        .toString('latin1')
        .replace(/[^A-Za-z0-9+/=]/g, '');
      this.buffer = this.buffer.subarray(end + 1);
      // An undecodable frame yields an empty buffer, which fails the length
      // check and gets NACKed.
      return Buffer.from(text, 'base64');
    }
    if (this.buffer.length < HEADER_LEN) {
      return null;
    }
    const size = this.buffer.readUInt16LE(3) + MIN_FRAME_LEN;
    if (this.buffer.length < size) {
      return null;
    }
    const frame = Buffer.from(this.buffer.subarray(0, size));
    this.buffer = this.buffer.subarray(size);
    return frame;
  }
}
