// Crypto on the web: Web Crypto API (crypto.subtle.digest, crypto.subtle.sign,
// crypto.getRandomValues) with a compact pure-JS MD5 fallback (WebCrypto omits MD5).
// Spec: Crypto.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Crypto, DigestAlgorithm, DigestEncoding, HmacOptions } from './Crypto.native';

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

const encoder = new TextEncoder();
const VALID_ALGORITHMS = new Set<DigestAlgorithm>(['SHA-256', 'SHA-384', 'SHA-512', 'SHA-1', 'MD5']);
const VALID_ENCODINGS = new Set<DigestEncoding>(['hex', 'base64']);

function assertAlgorithm(algorithm: unknown, where: string): DigestAlgorithm {
  if (typeof algorithm !== 'string' || !VALID_ALGORITHMS.has(algorithm as DigestAlgorithm)) {
    throw failure('E_ARGUMENT', `${where}: unsupported algorithm "${String(algorithm)}"`);
  }
  return algorithm as DigestAlgorithm;
}

function assertEncoding(encoding: unknown, where: string): DigestEncoding {
  if (encoding === undefined || encoding === null) return 'hex';
  if (typeof encoding !== 'string' || !VALID_ENCODINGS.has(encoding as DigestEncoding)) {
    throw failure('E_ARGUMENT', `${where}: unsupported encoding "${String(encoding)}"`);
  }
  return encoding as DigestEncoding;
}

function encodeBytes(bytes: Uint8Array, encoding: DigestEncoding): string {
  if (encoding === 'base64') {
    const chunks: string[] = [];
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + chunkSize, bytes.length))));
    }
    return btoa(chunks.join(''));
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += bytes[i]!.toString(16).padStart(2, '0');
  return hex;
}

// Compact RFC 1321 MD5 for web parity since SubtleCrypto omits MD5.
function md5Bytes(input: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;

  const origLen = input.length;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const buf = new Uint8Array(origLen + 1 + padLen + 8);
  buf.set(input);
  buf[origLen] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(buf.length - 8, (origLen * 8) >>> 0, true);
  dv.setUint32(buf.length - 4, Math.floor((origLen * 8) / 0x100000000) >>> 0, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < buf.length; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(offset + j * 4, true);
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const sum = (F + A + K[i]! + M[g]!) >>> 0;
      const rot = ((sum << s[i]!) | (sum >>> (32 - s[i]!))) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rot) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outDv = new DataView(out.buffer);
  outDv.setUint32(0, a0, true);
  outDv.setUint32(4, b0, true);
  outDv.setUint32(8, c0, true);
  outDv.setUint32(12, d0, true);
  return out;
}

function hmacMd5(keyBytes: Uint8Array, dataBytes: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = keyBytes.length > blockSize ? md5Bytes(keyBytes) : keyBytes;
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  ipad.fill(0x36);
  opad.fill(0x5c);
  for (let i = 0; i < k.length; i++) {
    ipad[i] ^= k[i]!;
    opad[i] ^= k[i]!;
  }
  const inner = new Uint8Array(blockSize + dataBytes.length);
  inner.set(ipad);
  inner.set(dataBytes, blockSize);
  const innerHash = md5Bytes(inner);
  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(opad);
  outer.set(innerHash, blockSize);
  return md5Bytes(outer);
}

const web: Crypto = {
  async digestString(algorithm: DigestAlgorithm, data: string, encoding?: DigestEncoding) {
    const alg = assertAlgorithm(algorithm, 'Crypto.digestString');
    if (typeof data !== 'string') {
      throw failure('E_ARGUMENT', 'Crypto.digestString: data must be a string');
    }
    const enc = assertEncoding(encoding, 'Crypto.digestString');
    const bytes = encoder.encode(data);
    if (alg === 'MD5') {
      return encodeBytes(md5Bytes(bytes), enc);
    }
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw failure('E_UNAVAILABLE', 'Crypto.digestString: WebCrypto SubtleCrypto is unavailable');
    try {
      const digest = await subtle.digest(alg, bytes);
      return encodeBytes(new Uint8Array(digest), enc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw failure('E_FAILED', `Crypto.digestString failed: ${msg}`);
    }
  },
  async hmac(options: HmacOptions) {
    if (!options || typeof options !== 'object') {
      throw failure('E_ARGUMENT', 'Crypto.hmac: options must be an object');
    }
    const alg = assertAlgorithm(options.algorithm, 'Crypto.hmac');
    if (typeof options.key !== 'string' || options.key.length === 0) {
      throw failure('E_ARGUMENT', 'Crypto.hmac: key must not be empty');
    }
    if (typeof options.data !== 'string') {
      throw failure('E_ARGUMENT', 'Crypto.hmac: data must be a string');
    }
    const enc = assertEncoding(options.encoding, 'Crypto.hmac');
    const keyBytes = encoder.encode(options.key);
    const dataBytes = encoder.encode(options.data);
    if (alg === 'MD5') {
      return encodeBytes(hmacMd5(keyBytes, dataBytes), enc);
    }
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) throw failure('E_UNAVAILABLE', 'Crypto.hmac: WebCrypto SubtleCrypto is unavailable');
    try {
      const cryptoKey = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: alg }, false, ['sign']);
      const sig = await subtle.sign('HMAC', cryptoKey, dataBytes);
      return encodeBytes(new Uint8Array(sig), enc);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw failure('E_FAILED', `Crypto.hmac failed: ${msg}`);
    }
  },
  async randomBytes(byteCount: number, encoding?: DigestEncoding) {
    const MAX_RANDOM_BYTES = 1_048_576;
    const MAX_CHUNK = 65_536;
    if (typeof byteCount !== 'number' || !Number.isInteger(byteCount) || byteCount < 1 || byteCount > MAX_RANDOM_BYTES) {
      throw failure('E_ARGUMENT', `Crypto.randomBytes: byteCount must be an integer between 1 and ${MAX_RANDOM_BYTES}`);
    }
    const enc = assertEncoding(encoding, 'Crypto.randomBytes');
    if (typeof globalThis.crypto?.getRandomValues !== 'function') {
      throw failure('E_UNAVAILABLE', 'Crypto.randomBytes: crypto.getRandomValues is unavailable');
    }
    const bytes = new Uint8Array(byteCount);
    try {
      for (let offset = 0; offset < byteCount; offset += MAX_CHUNK) {
        globalThis.crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + MAX_CHUNK, byteCount)));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw failure('E_FAILED', `Crypto.randomBytes failed: ${msg}`);
    }
    return encodeBytes(bytes, enc);
  },
};

registerWebModule('Crypto', web);
