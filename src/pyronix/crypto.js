// -----------------------------------------------------------------------------
// Cryptography of the encrypted panel session.
//
// The HomeControl app and the panel agree on a session key over the cloud
// relay: ECDH on P-256, mixed with a key derived from the panel's app
// password, then AES-128-CFB on every data frame. Only Node's built-in
// `node:crypto` is used. The layout follows the reverse-engineered protocol
// specification of the Pyronix Cloud Home Assistant integration (PROTOCOL.md
// §4.4–4.7, https://github.com/fregster/ha-pyronix-integration).
// -----------------------------------------------------------------------------

import { createCipheriv, createDecipheriv, createECDH, createHash } from 'node:crypto';

export const KEY_LEN = 16;
export const CHECK_LEN = 16;

// Passwords up to this many UTF-16 code units are hashed; longer ones are read
// as "hex" (see fixedKey).
const SHORT_PASSWORD_MAX = 31;

function sha256(data) {
  return createHash('sha256').update(data).digest();
}

/**
 * Frame check: the first 16 bytes of SHA-256 over the plaintext header and
 * payload. Not keyed, but encrypted with the payload for the data frames.
 */
export function check16(data) {
  return sha256(data).subarray(0, CHECK_LEN);
}

/**
 * Derive the 16-byte "fixed key" from the panel app password.
 *
 * A JavaScript string length counts UTF-16 code units, like Java's: the same
 * passwords reach the long branch as in the app. In that branch the app reads
 * every character with a radix-10 digit conversion, so only the decimal digits
 * count (`a`-`f` are 0, not 10-15): copied as is, a true hex decode would give
 * another key.
 */
export function fixedKey(appPassword, panelId) {
  if (appPassword.length <= SHORT_PASSWORD_MAX) {
    const material = Buffer.concat([
      Buffer.from(appPassword, 'utf8'),
      Buffer.from([0]),
      Buffer.from(panelId, 'utf8'),
    ]);
    return sha256(material).subarray(0, KEY_LEN);
  }
  const nibbles = [];
  for (let i = 0; i < 2 * KEY_LEN; i += 1) {
    const char = appPassword[i] ?? '';
    nibbles.push(/^[0-9]$/.test(char) ? Number(char) : 0);
  }
  const key = Buffer.alloc(KEY_LEN);
  for (let i = 0; i < KEY_LEN; i += 1) {
    key[i] = (nibbles[2 * i] << 4) | nibbles[2 * i + 1];
  }
  return key;
}

/**
 * IV of one frame: AES-ECB of the nonce `LE32(type) ‖ LE32(len) ‖ LE32(seq) ‖
 * LE32(0)`, one block, without padding.
 */
export function frameIv(key, typeByte, payloadLength, seq) {
  const nonce = Buffer.alloc(16);
  // Java sign-extends the type byte; the protocol only uses ASCII letters.
  nonce.writeInt32LE(typeByte >= 0x80 ? typeByte - 0x100 : typeByte, 0);
  nonce.writeUInt32LE(payloadLength >>> 0, 4);
  nonce.writeUInt32LE(seq >>> 0, 8);
  nonce.writeUInt32LE(0, 12);
  const ecb = createCipheriv('aes-128-ecb', key, null);
  ecb.setAutoPadding(false);
  return Buffer.concat([ecb.update(nonce), ecb.final()]);
}

/** AES-128-CFB-128 encryption of frame bytes 5..end (payload and check). */
export function cfbEncrypt(key, typeByte, payloadLength, seq, data) {
  const cipher = createCipheriv('aes-128-cfb', key, frameIv(key, typeByte, payloadLength, seq));
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

/** AES-128-CFB-128 decryption of frame bytes 5..end. */
export function cfbDecrypt(key, typeByte, payloadLength, seq, data) {
  const decipher = createDecipheriv('aes-128-cfb', key, frameIv(key, typeByte, payloadLength, seq));
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Session key: `SHA-256(fixedKey ‖ ECDH secret ‖ announce extra)[0:16]`. */
export function deriveSessionKey(fixed, shared, announceExtra) {
  return sha256(Buffer.concat([fixed, shared, announceExtra])).subarray(0, KEY_LEN);
}

/**
 * Ephemeral P-256 key pair for one handshake. `publicKey` is the 65-byte
 * uncompressed point `04 ‖ X ‖ Y`; `sharedSecret` accepts the panel key
 * compressed (33 bytes) or uncompressed (65 bytes).
 */
export function generateKeyPair() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey(),
    sharedSecret(peerPublicKey) {
      return ecdh.computeSecret(peerPublicKey);
    },
  };
}
