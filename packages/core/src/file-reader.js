// W3C File API FileReader for native targets (Hermes-safe, self-contained base64,
// no dependency on global btoa). Extends BakeEventTarget for standard EventTarget semantics.
import {
  BakeEventTarget,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  setEventHandler,
} from './web-events.js';
import { makeEnumerableProps } from './web-headers.js';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes) {
  let out = '';
  const len = bytes.length;
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < len) {
    const a = bytes[i];
    const b = i + 1 < len ? bytes[i + 1] : 0;
    const n = (a << 16) | (b << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < len ? B64[(n >> 6) & 63] + '=' : '==';
  }
  return out;
}

const HANDLER_EVENTS = ['loadstart', 'progress', 'load', 'error', 'abort', 'loadend'];

export function installFileReader(g, define, bytesToLatin1) {
  const state = Symbol('bake.filereader');

  function requireReader(self, method) {
    if (!self || typeof self !== 'object' || !self[state]) {
      throw new TypeError(`Illegal invocation: FileReader.${method}`);
    }
    return self[state];
  }

  function fire(reader, type, loaded = 0, total) {
    const event = createTrustedEvent(type, { bubbles: false, cancelable: false });
    Object.defineProperties(event, {
      lengthComputable: { value: total !== undefined, writable: false, enumerable: true, configurable: true },
      loaded: { value: loaded, writable: false, enumerable: true, configurable: true },
      total: { value: total ?? 0, writable: false, enumerable: true, configurable: true },
    });
    dispatchTrustedEvent(reader, event);
  }

  function decodeText(bytes, encoding) {
    if (encoding != null && encoding !== '') {
      try {
        return new g.TextDecoder(String(encoding)).decode(bytes);
      } catch {
        // W3C File API: fall back to UTF-8 if encoding label is unrecognized.
      }
    }
    return new g.TextDecoder('utf-8').decode(bytes);
  }

  function read(reader, blob, convert, method) {
    const s = requireReader(reader, method);
    if (!(blob instanceof g.Blob)) {
      throw new TypeError(`Failed to execute '${method}' on 'FileReader': parameter 1 is not of type 'Blob'.`);
    }
    if (s.readyState === 1) {
      throw new g.DOMException('A read is already in progress', 'InvalidStateError');
    }
    const token = {};
    s.active = token;
    s.readyState = 1;
    s.result = null;
    s.error = null;
    Promise.resolve().then(async () => {
      if (s.active !== token) return;
      fire(reader, 'loadstart', 0, blob.size);
      if (s.active !== token) return;
      try {
        const result = await convert(blob);
        if (s.active !== token) return;
        if (blob.size > 0) fire(reader, 'progress', blob.size, blob.size);
        if (s.active !== token) return;
        s.result = result;
      } catch (err) {
        if (s.active !== token) return;
        s.error = err;
      }
      s.active = null;
      s.readyState = 2;
      fire(reader, s.error ? 'error' : 'load', s.error ? 0 : blob.size, blob.size);
      if (!s.active) fire(reader, 'loadend', s.error ? 0 : blob.size, blob.size);
    });
  }

  class FileReader extends BakeEventTarget {
    constructor() {
      super();
      this[state] = {
        readyState: 0,
        result: null,
        error: null,
        active: null,
      };
    }
    get readyState() {
      return requireReader(this, 'readyState').readyState;
    }
    get result() {
      return requireReader(this, 'result').result;
    }
    get error() {
      return requireReader(this, 'error').error;
    }
    readAsArrayBuffer(blob) {
      read(this, blob, (b) => b.arrayBuffer(), 'readAsArrayBuffer');
    }
    readAsText(blob, encoding = undefined) {
      read(this, blob, async (b) => decodeText(await b.arrayBuffer(), encoding), 'readAsText');
    }
    readAsDataURL(blob) {
      read(
        this,
        blob,
        async (b) =>
          'data:' +
          (b.type || 'application/octet-stream') +
          ';base64,' +
          bytesToBase64(new Uint8Array(await b.arrayBuffer())),
        'readAsDataURL',
      );
    }
    readAsBinaryString(blob) {
      read(this, blob, async (b) => bytesToLatin1(new Uint8Array(await b.arrayBuffer())), 'readAsBinaryString');
    }
    abort() {
      const s = requireReader(this, 'abort');
      if (s.readyState === 0 || s.readyState === 2) {
        s.result = null;
        return;
      }
      s.active = null;
      s.readyState = 2;
      s.result = null;
      s.error = null;
      fire(this, 'abort');
      if (!s.active) fire(this, 'loadend');
    }
  }

  HANDLER_EVENTS.forEach((name) => {
    Object.defineProperty(FileReader.prototype, 'on' + name, {
      enumerable: true,
      configurable: true,
      get() {
        requireReader(this, 'on' + name);
        return getEventHandler(this, name);
      },
      set(fn) {
        requireReader(this, 'on' + name);
        setEventHandler(this, name, fn);
      },
    });
  });

  makeEnumerableProps(FileReader.prototype);
  const constants = {
    EMPTY: { value: 0, writable: false, enumerable: true, configurable: false },
    LOADING: { value: 1, writable: false, enumerable: true, configurable: false },
    DONE: { value: 2, writable: false, enumerable: true, configurable: false },
  };
  Object.defineProperties(FileReader, constants);
  Object.defineProperties(FileReader.prototype, constants);
  Object.defineProperty(FileReader.prototype, Symbol.toStringTag, { value: 'FileReader', configurable: true });

  define('FileReader', FileReader);
}
