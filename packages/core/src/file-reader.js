// W3C File API FileReader for native targets (Hermes-safe, self-contained base64,
// no dependency on global btoa).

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

  function invokeListener(reader, listener, event) {
    try {
      if (typeof listener === 'function') listener.call(reader, event);
      else if (listener && typeof listener.handleEvent === 'function') listener.handleEvent(event);
    } catch (error) {
      g.console?.error?.(error);
    }
  }

  function fire(reader, type, loaded = 0, total) {
    const event = {
      type,
      target: reader,
      currentTarget: reader,
      loaded,
      total: total ?? 0,
      lengthComputable: total !== undefined,
      bubbles: false,
      cancelable: false,
      defaultPrevented: false,
    };
    dispatch(reader, event);
  }

  function dispatch(reader, event) {
    const s = reader[state];
    const type = String(event.type);
    const handler = s.handlers[type];
    if (handler) invokeListener(reader, handler, event);
    const listeners = s.listeners.get(type);
    if (listeners) {
      for (const [listener, once] of [...listeners]) {
        if (once) listeners.delete(listener);
        invokeListener(reader, listener, event);
      }
    }
    return !event.defaultPrevented;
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

  class FileReader {
    constructor() {
      this[state] = {
        readyState: 0,
        result: null,
        error: null,
        active: null,
        listeners: new Map(),
        handlers: {
          loadstart: null,
          progress: null,
          load: null,
          error: null,
          abort: null,
          loadend: null,
        },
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
      s.error = new g.DOMException('The read was aborted.', 'AbortError');
      fire(this, 'abort');
      if (!s.active) fire(this, 'loadend');
    }
    addEventListener(type, listener, options = undefined) {
      const s = requireReader(this, 'addEventListener');
      if (listener == null) return;
      if (typeof listener !== 'function' && typeof listener !== 'object') return;
      const key = String(type);
      const once = typeof options === 'object' && options !== null && !!options.once;
      if (!s.listeners.has(key)) s.listeners.set(key, new Map());
      if (!s.listeners.get(key).has(listener)) {
        s.listeners.get(key).set(listener, once);
      }
    }
    removeEventListener(type, listener) {
      const s = requireReader(this, 'removeEventListener');
      if (listener == null) return;
      s.listeners.get(String(type))?.delete(listener);
    }
    dispatchEvent(event) {
      requireReader(this, 'dispatchEvent');
      if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
        throw new TypeError("Failed to execute 'dispatchEvent' on 'FileReader': parameter 1 is not of type 'Event'.");
      }
      return dispatch(this, event);
    }
  }

  for (const name of HANDLER_EVENTS) {
    Object.defineProperty(FileReader.prototype, 'on' + name, {
      enumerable: true,
      configurable: true,
      get() {
        return requireReader(this, 'on' + name).handlers[name];
      },
      set(fn) {
        requireReader(this, 'on' + name).handlers[name] = typeof fn === 'function' ? fn : null;
      },
    });
  }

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
