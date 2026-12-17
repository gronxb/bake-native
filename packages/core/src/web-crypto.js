// `crypto.getRandomValues()` and `crypto.randomUUID()` on the native targets (W3C Web
// Cryptography API, as Chromium ships them). The bytes come from the OS CSPRNG through the core:
// `__bakeRandomWords(count)` (bake-runtime random.rs: arc4random_buf on Apple and Android,
// BCryptGenRandom on Windows). Nothing is generated or seeded in JS, and every call asks the OS.
//
// Errors are the web's: a non-view argument is a TypeError, a float array or DataView a
// DOMException TypeMismatchError, more than 65536 bytes a QuotaExceededError, and a method called
// on anything but `crypto` a TypeError (Illegal invocation). `crypto.subtle` is a build error
// (fail-closed.ts); at run time it is undefined.
//
// The bake records a first-render call as a read (bake-prelude.js traps these two methods), so a
// baked first screen never shows a value the device would not render.
//
// Bundled only when the app names `crypto` (bake build, __BAKE_WEB_CRYPTO__); the bundle's
// manifest then requires the runtime global `crypto` (compat.ts).
import { installDOMException } from './dom-exception.js';

/** The most bytes one getRandomValues call fills. */
export const MAX_RANDOM_BYTES = 65536;

const INTEGER_ARRAYS = new Set([
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'BigInt64Array',
  'BigUint64Array',
]);
const HEX = Array.from({ length: 256 }, (_, i) => (i < 16 ? '0' : '') + i.toString(16));

// Genuine internal %TypedArray% getters so spoofed properties cannot bypass checks or read out of bounds.
const TypedArrayProto = Object.getPrototypeOf(Uint8Array.prototype);
const getTypedArrayName = Object.getOwnPropertyDescriptor(TypedArrayProto, Symbol.toStringTag)?.get;
const getTypedArrayBuffer = Object.getOwnPropertyDescriptor(TypedArrayProto, 'buffer')?.get;
const getTypedArrayByteLength = Object.getOwnPropertyDescriptor(TypedArrayProto, 'byteLength')?.get;
const getTypedArrayByteOffset = Object.getOwnPropertyDescriptor(TypedArrayProto, 'byteOffset')?.get;

/**
 * Installs `g.crypto` (when the engine has none). `words(count)` returns `count` random u32
 * numbers; by default the core's `__bakeRandomWords`, read at call time.
 */
export function installWebCrypto(
  g,
  words = (count) => {
    const native = g.__bakeRandomWords;
    // bake build's layout preview (a node VM, no core): any bytes do; the bake itself (bake-frame)
    // traps the call and fails with its place.
    if (typeof native !== 'function' && g.__bakeBakePreview === true) return new Array(count).fill(0);
    if (typeof native !== 'function') {
      throw new g.DOMException(
        'crypto: this BakeNative runtime has no random source; update the app binary',
        'NotSupportedError',
      );
    }
    return native(count);
  },
) {
  if (typeof g.crypto !== 'undefined') return g.crypto;
  const DOMException = installDOMException(g);
  const fail = (what) => `Failed to execute '${what}' on 'Crypto': `;

  /** Fills `bytes` (a Uint8Array) from the OS. */
  const fill = (bytes) => {
    const n = bytes.length;
    if (n === 0) return;
    const w = words(Math.ceil(n / 4));
    for (let i = 0; i < n; i++) bytes[i] = (w[i >> 2] >>> ((i & 3) * 8)) & 0xff;
  };

  const crypto = {};
  // Non-constructible methods on a prototype (as the web's Crypto.prototype): the bake's traps
  // shadow them with own properties during the first render and remove the shadows after.
  const proto = {
    getRandomValues(array) {
      if (this !== crypto) throw new TypeError('Illegal invocation');
      if (arguments.length < 1)
        throw new TypeError(fail('getRandomValues') + '1 argument required, but only 0 present.');
      if (!ArrayBuffer.isView(array))
        throw new TypeError(fail('getRandomValues') + "parameter 1 is not of type 'ArrayBufferView'.");
      const kind = getTypedArrayName ? getTypedArrayName.call(array) : array[Symbol.toStringTag];
      if (!INTEGER_ARRAYS.has(kind)) {
        const type = kind === undefined || kind === 'DataView' ? 'DataView' : kind.replace(/Array$/, '');
        throw new DOMException(
          fail('getRandomValues') +
            `The provided ArrayBufferView is of type '${type}', which is not an integer array type.`,
          'TypeMismatchError',
        );
      }
      const byteLength = getTypedArrayByteLength ? getTypedArrayByteLength.call(array) : array.byteLength;
      if (byteLength > MAX_RANDOM_BYTES) {
        throw new DOMException(
          fail('getRandomValues') +
            `The ArrayBufferView's byte length (${byteLength}) exceeds the number of bytes of entropy available via this API (${MAX_RANDOM_BYTES}).`,
          'QuotaExceededError',
        );
      }
      if (byteLength === 0) return array;
      // Only the view's own bytes: a subarray leaves the rest of its buffer as it was.
      const buffer = getTypedArrayBuffer ? getTypedArrayBuffer.call(array) : array.buffer;
      const byteOffset = getTypedArrayByteOffset ? getTypedArrayByteOffset.call(array) : array.byteOffset;
      fill(new Uint8Array(buffer, byteOffset, byteLength));
      return array;
    },
    randomUUID() {
      if (this !== crypto) throw new TypeError('Illegal invocation');
      const b = new Uint8Array(16);
      fill(b);
      b[6] = (b[6] & 0x0f) | 0x40; // version 4
      b[8] = (b[8] & 0x3f) | 0x80; // variant 10 (RFC 4122)
      let s = '';
      for (let i = 0; i < 16; i++) s += (i === 4 || i === 6 || i === 8 || i === 10 ? '-' : '') + HEX[b[i]];
      return s;
    },
  };
  Object.defineProperty(proto, Symbol.toStringTag, { value: 'Crypto', configurable: true });
  Object.setPrototypeOf(crypto, proto);
  Object.defineProperty(g, 'crypto', { value: crypto, writable: true, configurable: true, enumerable: false });
  return crypto;
}
