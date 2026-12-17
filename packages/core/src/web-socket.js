import { installDOMException } from './dom-exception.js';

const WS = Symbol('bake.websocket');
const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MAX_ERR_PROTOCOL_CHARS = 1024;

function assertWebSocket(self) {
  if (!self || typeof self !== 'object' || !self[WS]) {
    throw new TypeError('Illegal invocation');
  }
  return self;
}

// Counting must not allocate a second copy of a potentially multi-megabyte message.
function utf8Length(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const point = text.codePointAt(i);
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
    if (point >= 0x10000) i++;
  }
  return bytes;
}

// WebIDL unsigned short (ToUint16).
function toUint16(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return 0;
  return ((Math.trunc(n) % 65536) + 65536) % 65536;
}

// Formats a subprotocol safely for error messages, truncating huge strings so they never blow up memory.
function formatProtocolForError(protocol) {
  let out = '';
  for (let i = 0; i < protocol.length; i++) {
    const code = protocol.charCodeAt(i);
    const piece = code >= 0x20 && code <= 0x7e ? protocol[i] : '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
    if (out.length + piece.length > MAX_ERR_PROTOCOL_CHARS) {
      return out + '...';
    }
    out += piece;
  }
  return out;
}

function toDOMString(value) {
  // Template literal invokes WebIDL/ECMAScript ToString (throws TypeError on Symbol).
  return `${value}`;
}

function normalizeProtocols(protocols) {
  if (protocols === undefined) return [];
  if (typeof protocols === 'string') return [protocols];
  if (protocols !== null && typeof protocols === 'object' && typeof protocols[Symbol.iterator] === 'function') {
    return Array.from(protocols, toDOMString);
  }
  return [toDOMString(protocols)];
}

// Host callbacks arrive on the runtime thread. One listener multiplexes the sockets of this root.
export function installWebSocket(g, blobBytes) {
  const DOMException = installDOMException(g);
  const sockets = new Map();
  let nextId = 1;
  const invoke = (method, ...args) => {
    try {
      return g.__bn.invokeModule('WebSocket', method, args);
    } catch {
      // JSI throws on a host error. Surface failures through the socket's async events.
      return false;
    }
  };
  const syntax = (message) => new DOMException(message, 'SyntaxError');

  class WebSocket {
    constructor(url, protocols = []) {
      if (!arguments.length) {
        throw new TypeError("Failed to construct 'WebSocket': 1 argument required, but only 0 present.");
      }
      const urlStr = toDOMString(url);
      let parsed;
      try {
        parsed = new g.URL(urlStr);
      } catch {
        throw syntax('WebSocket requires an absolute URL');
      }
      if (parsed.protocol === 'https:') parsed.protocol = 'wss:';
      else if (parsed.protocol === 'http:') parsed.protocol = 'ws:';
      if ((parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') || parsed.href.includes('#')) {
        throw syntax('Invalid WebSocket URL');
      }

      const offered = normalizeProtocols(protocols);
      const seen = new Set();
      for (const p of offered) {
        if (!TOKEN_RE.test(p)) {
          throw syntax(`Wrong protocol for WebSocket '${formatProtocolForError(p)}'`);
        }
        const key = p.toLowerCase();
        if (seen.has(key)) {
          throw syntax(`WebSocket protocols contain duplicates: '${formatProtocolForError(p)}'`);
        }
        seen.add(key);
      }

      this[WS] = true;
      this._id = nextId++;
      this._url = parsed.href;
      this._origin = parsed.origin;
      this._offered = offered;
      this._state = 0;
      this._protocol = '';
      this._binaryType = 'blob';
      this._buffered = 0;
      this._pending = 0;
      this._listeners = new Map();
      this._handlers = Object.create(null);
      sockets.set(this._id, this);
      if (!invoke('open', this._id, this.url, offered)) this._fail();
    }
    get url() {
      return assertWebSocket(this)._url;
    }
    get readyState() {
      return assertWebSocket(this)._state;
    }
    get protocol() {
      return assertWebSocket(this)._protocol;
    }
    get extensions() {
      assertWebSocket(this);
      return '';
    }
    get binaryType() {
      return assertWebSocket(this)._binaryType;
    }
    set binaryType(value) {
      assertWebSocket(this);
      const next = toDOMString(value);
      if (next === 'arraybuffer' || next === 'blob') this._binaryType = next;
    }
    get bufferedAmount() {
      return assertWebSocket(this)._buffered;
    }

    send(data) {
      assertWebSocket(this);
      if (!arguments.length) {
        throw new TypeError("Failed to execute 'send' on 'WebSocket': 1 argument required, but only 0 present.");
      }
      if (this._state === 0) {
        throw new DOMException(
          "Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.",
          'InvalidStateError',
        );
      }
      if (g.Blob && data instanceof g.Blob) data = blobBytes(data);
      else if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) data = toDOMString(data);
      const size = typeof data === 'string' ? utf8Length(data) : data.byteLength;
      this._buffered += size;
      if (this._state !== 1) return;
      if (this._buffered > 16 * 1024 * 1024 || this._pending >= 16_384 || !invoke('send', this._id, data))
        this._cancel();
      else this._pending++;
    }
    _cancel() {
      this._state = 2;
      invoke('cancel', this._id);
      this._fail();
    }
    _fail() {
      if (!sockets.delete(this._id)) return;
      g.setTimeout(() => this._end('error'), 0);
    }
    _end(type, code = 1006, reason = '') {
      if (this._deadline != null) g.clearTimeout(this._deadline);
      this._state = 3;
      if (type === 'error') this._emit('error');
      this._emit('close', { code, reason, wasClean: type === 'close' });
    }
    _finishClose() {
      if (!invoke('close', this._id, ...this._closeArgs)) this._cancel();
    }
    close(code = undefined, reason = '') {
      assertWebSocket(this);
      let closeCode;
      if (code !== undefined) {
        closeCode = toUint16(code);
        if (closeCode !== 1000 && !(closeCode >= 3000 && closeCode <= 4999)) {
          throw new DOMException(
            `Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. Received ${closeCode}.`,
            'InvalidAccessError',
          );
        }
      }
      reason = toDOMString(reason);
      const reasonBytes = utf8Length(reason);
      if (reasonBytes > 123) {
        throw syntax(
          `Failed to execute 'close' on 'WebSocket': The message must not be greater than 123 UTF-8 bytes (received ${reasonBytes} bytes).`,
        );
      }
      if (this._state >= 2 || !sockets.has(this._id)) return;
      if (this._state === 0) return this._cancel();
      this._state = 2;
      // URLSession cancels outstanding sends when asked to close. Drain them first.
      // Include the drain in the deadline, even if the peer stops reading.
      this._deadline = g.setTimeout(() => this._cancel(), 30_000);
      this._closeArgs = [closeCode ?? 1000, reason];
      if (!this._pending) this._finishClose();
    }
    addEventListener(type, listener, options) {
      assertWebSocket(this);
      if (!listener) return;
      let listeners = this._listeners.get(type);
      if (!listeners) this._listeners.set(type, (listeners = new Map()));
      if (!listeners.has(listener)) listeners.set(listener, { once: !!options?.once });
    }
    removeEventListener(type, listener) {
      assertWebSocket(this);
      this._listeners.get(type)?.delete(listener);
    }
    _emit(type, fields) {
      const event = { type, target: this, currentTarget: this, ...fields };
      const call = (fn) => {
        try {
          if (typeof fn === 'function') fn.call(this, event);
          else fn?.handleEvent(event);
        } catch (err) {
          g.console?.error(err);
        }
      };
      const listeners = this._listeners.get(type);
      if (!listeners) return;
      for (const [fn, entry] of Array.from(listeners)) {
        if (listeners.get(fn) !== entry) continue;
        if (entry.once) listeners.delete(fn);
        call(fn);
      }
    }
  }

  function receive({ id, type, data, code, reason }) {
    const socket = sockets.get(id);
    if (!socket) return;
    if (type === 'open' && socket._state === 0) {
      const negotiated = typeof data === 'string' ? data : '';
      // RFC 6455 §4.1: if subprotocols were offered, server MUST select exactly one of them;
      // if none were offered, server MUST NOT send a subprotocol header.
      if (socket._offered.length > 0 ? !negotiated || !socket._offered.includes(negotiated) : negotiated !== '') {
        socket._cancel();
        return;
      }
      socket._protocol = negotiated;
      socket._state = 1;
      socket._emit('open');
    } else if (type === 'sent') {
      socket._buffered = Math.max(0, socket._buffered - data);
      if (--socket._pending === 0 && socket._closeArgs) socket._finishClose();
    } else if (type === 'message' && socket._state === 1) {
      if (typeof data !== 'string') {
        if (socket._binaryType === 'blob') {
          data = new g.Blob([data]);
        } else {
          data =
            data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
              ? data.buffer
              : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        }
      }
      socket._emit('message', { data, origin: socket._origin });
    } else if (type === 'close' || type === 'error') {
      sockets.delete(id);
      if (type === 'error') socket._end('error');
      else socket._end('close', code, reason);
    }
  }

  // Replacing an on* handler preserves its position among addEventListener registrations.
  for (const type of ['open', 'message', 'error', 'close']) {
    function handler(event) {
      this._handlers[type].call(this, event);
    }
    Object.defineProperty(WebSocket.prototype, 'on' + type, {
      configurable: true,
      enumerable: true,
      get() {
        return assertWebSocket(this)._handlers[type] ?? null;
      },
      set(fn) {
        assertWebSocket(this);
        if (typeof fn === 'function') {
          this._handlers[type] = fn;
          this.addEventListener(type, handler);
        } else {
          delete this._handlers[type];
          this.removeEventListener(type, handler);
        }
      },
    });
  }
  for (const [name, value] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    Object.defineProperty(WebSocket, name, { value, enumerable: true });
    Object.defineProperty(WebSocket.prototype, name, { value, enumerable: true });
  }
  Object.defineProperty(WebSocket.prototype, Symbol.toStringTag, { value: 'WebSocket', configurable: true });
  const listeners = (g.__bnHostListeners ??= Object.create(null));
  (listeners.WebSocket ??= []).push(receive);
  Object.defineProperty(g, 'WebSocket', { value: WebSocket, configurable: true, writable: true });
}
