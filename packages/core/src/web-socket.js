import { DOMExceptionPolyfill, installDOMException } from './dom-exception.js';
import {
  BakeEvent,
  BakeEventTarget,
  createTrustedEvent,
  dispatchTrustedEvent,
  getEventHandler,
  installWebEvents,
  setEventHandler,
} from './web-events.js';

const WS_STATE = new WeakMap();
const CLOSE_EVENT_STATE = new WeakMap();
const MESSAGE_EVENT_STATE = new WeakMap();
const EMPTY_PORTS = Object.freeze([]);
const TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const MAX_ERR_PROTOCOL_CHARS = 1024;

function assertWebSocket(self) {
  const st = WS_STATE.get(self);
  if (!st) {
    throw new TypeError('Illegal invocation');
  }
  return st;
}

function getCloseEventState(self) {
  const st = CLOSE_EVENT_STATE.get(self);
  if (!st) throw new TypeError('Illegal invocation');
  return st;
}

function getMessageEventState(self) {
  const st = MESSAGE_EVENT_STATE.get(self);
  if (!st) throw new TypeError('Illegal invocation');
  return st;
}

const CloseEventProto = Object.create(BakeEvent.prototype, {
  code: {
    get() {
      return getCloseEventState(this).code;
    },
    enumerable: true,
    configurable: true,
  },
  reason: {
    get() {
      return getCloseEventState(this).reason;
    },
    enumerable: true,
    configurable: true,
  },
  wasClean: {
    get() {
      return getCloseEventState(this).wasClean;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'CloseEvent',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

const MessageEventProto = Object.create(BakeEvent.prototype, {
  data: {
    get() {
      return getMessageEventState(this).data;
    },
    enumerable: true,
    configurable: true,
  },
  origin: {
    get() {
      return getMessageEventState(this).origin;
    },
    enumerable: true,
    configurable: true,
  },
  lastEventId: {
    get() {
      return getMessageEventState(this).lastEventId;
    },
    enumerable: true,
    configurable: true,
  },
  source: {
    get() {
      return getMessageEventState(this).source;
    },
    enumerable: true,
    configurable: true,
  },
  ports: {
    get() {
      return getMessageEventState(this).ports;
    },
    enumerable: true,
    configurable: true,
  },
  [Symbol.toStringTag]: {
    value: 'MessageEvent',
    writable: false,
    enumerable: false,
    configurable: true,
  },
});

function createCloseEvent(code, reason, wasClean) {
  const event = createTrustedEvent('close');
  Object.setPrototypeOf(event, CloseEventProto);
  CLOSE_EVENT_STATE.set(event, { code, reason, wasClean });
  return event;
}

function createMessageEvent(data, origin) {
  const event = createTrustedEvent('message');
  Object.setPrototypeOf(event, MessageEventProto);
  MESSAGE_EVENT_STATE.set(event, {
    data,
    origin,
    lastEventId: '',
    source: null,
    ports: EMPTY_PORTS,
  });
  return event;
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

// WebIDL unsigned short (ToUint16): unary + invokes ToNumber (rejects BigInt and Symbol).
function toUint16(value) {
  const n = +value;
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

function toUSVString(value) {
  const s = `${value}`;
  const len = s.length;
  let out = '';
  let last = 0;
  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      if (c <= 0xdbff && i + 1 < len) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          i++;
          continue;
        }
      }
      out += s.slice(last, i) + '\ufffd';
      last = i + 1;
    }
  }
  return last === 0 ? s : out + s.slice(last);
}

function normalizeProtocols(protocols) {
  if (protocols === undefined) return [];
  if (typeof protocols === 'string') return [protocols];
  if (protocols !== null && (typeof protocols === 'object' || typeof protocols === 'function')) {
    const iterMethod = protocols[Symbol.iterator];
    if (iterMethod !== undefined && iterMethod !== null) {
      if (typeof iterMethod !== 'function') {
        throw new TypeError("Failed to construct 'WebSocket': The provided value is not iterable.");
      }
      const out = [];
      for (const item of { [Symbol.iterator]: () => iterMethod.call(protocols) }) {
        out.push(toDOMString(item));
      }
      return out;
    }
  }
  return [toDOMString(protocols)];
}

// Host callbacks arrive on the runtime thread. One listener multiplexes the sockets of this root.
export function installWebSocket(g, blobBytes) {
  installDOMException(g);
  installWebEvents(g);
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
  const makeDOMException = (message, name) => {
    const Ctor = g.DOMException || DOMExceptionPolyfill;
    return new Ctor(message, name);
  };
  const syntax = (message) => makeDOMException(message, 'SyntaxError');

  function endSocket(ws, st, type, code, reason, wireFallbackCode) {
    if (st.deadline != null) {
      g.clearTimeout(st.deadline);
      st.deadline = null;
    }
    st.state = 3;
    if (type === 'error') {
      dispatchTrustedEvent(ws, createTrustedEvent('error'));
      dispatchTrustedEvent(ws, createCloseEvent(1006, '', false));
      return;
    }
    let finalCode = code === undefined || code === null ? 1005 : code;
    const finalReason = reason === undefined || reason === null ? '' : String(reason);
    // When the client called close() with no status code and a native transport had to synthesize
    // a wire close code (Android OkHttp rejects 0/1005 and sends 1000), map an echoed fallback
    // code with an empty reason back to RFC 6455 §7.1.5 code 1005. Preserve any different code or
    // non-empty reason sent by the server.
    if (
      st.closeArgs?.[0] === null &&
      wireFallbackCode != null &&
      finalCode === wireFallbackCode &&
      finalReason === ''
    ) {
      finalCode = 1005;
    }
    const wasClean = finalCode !== 1006;
    dispatchTrustedEvent(ws, createCloseEvent(finalCode, finalReason, wasClean));
  }

  function failSocket(ws, st) {
    if (!sockets.delete(st.id)) return;
    g.setTimeout(() => endSocket(ws, st, 'error', 1006, ''), 0);
  }

  function cancelSocket(ws, st) {
    st.state = 2;
    invoke('cancel', st.id);
    failSocket(ws, st);
  }

  function finishClose(ws, st) {
    if (!invoke('close', st.id, ...st.closeArgs)) cancelSocket(ws, st);
  }

  class WebSocket extends BakeEventTarget {
    constructor(url, protocols = []) {
      super();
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

      const st = {
        id: nextId++,
        url: parsed.href,
        origin: parsed.origin,
        offered,
        state: 0,
        protocol: '',
        binaryType: 'blob',
        buffered: 0,
        pending: 0,
        deadline: null,
        closeArgs: null,
      };
      WS_STATE.set(this, st);
      sockets.set(st.id, this);
      if (!invoke('open', st.id, st.url, offered)) failSocket(this, st);
    }

    get url() {
      return assertWebSocket(this).url;
    }
    get readyState() {
      return assertWebSocket(this).state;
    }
    get protocol() {
      return assertWebSocket(this).protocol;
    }
    get extensions() {
      assertWebSocket(this);
      return '';
    }
    get binaryType() {
      return assertWebSocket(this).binaryType;
    }
    set binaryType(value) {
      const st = assertWebSocket(this);
      const next = toDOMString(value);
      if (next === 'arraybuffer' || next === 'blob') st.binaryType = next;
    }
    get bufferedAmount() {
      return assertWebSocket(this).buffered;
    }

    send(data) {
      const st = assertWebSocket(this);
      if (!arguments.length) {
        throw new TypeError("Failed to execute 'send' on 'WebSocket': 1 argument required, but only 0 present.");
      }
      // WebIDL union conversion runs before the method body's CONNECTING state check.
      const isBlob = Boolean(g.Blob && data instanceof g.Blob);
      const isBinary = isBlob || data instanceof ArrayBuffer || ArrayBuffer.isView(data);
      if (!isBinary) {
        data = toUSVString(data);
      }
      if (st.state === 0) {
        throw makeDOMException(
          "Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.",
          'InvalidStateError',
        );
      }
      if (isBlob) data = blobBytes(data);
      const size = typeof data === 'string' ? utf8Length(data) : data.byteLength;
      st.buffered += size;
      if (st.state !== 1) return;
      if (st.buffered > 16 * 1024 * 1024 || st.pending >= 16_384 || !invoke('send', st.id, data)) {
        cancelSocket(this, st);
      } else {
        st.pending++;
      }
    }

    close(code = undefined, reason = '') {
      const st = assertWebSocket(this);
      let closeCode;
      if (code !== undefined) {
        closeCode = toUint16(code);
        if (closeCode !== 1000 && !(closeCode >= 3000 && closeCode <= 4999)) {
          throw makeDOMException(
            `Failed to execute 'close' on 'WebSocket': The close code must be either 1000, or between 3000 and 4999. Received ${closeCode}.`,
            'InvalidAccessError',
          );
        }
      }
      reason = toUSVString(reason);
      const reasonBytes = utf8Length(reason);
      if (reasonBytes > 123) {
        throw syntax(
          `Failed to execute 'close' on 'WebSocket': The message must not be greater than 123 UTF-8 bytes (received ${reasonBytes} bytes).`,
        );
      }
      if (st.state >= 2 || !sockets.has(st.id)) return;
      if (st.state === 0) return cancelSocket(this, st);
      st.state = 2;
      // URLSession cancels outstanding sends when asked to close. Drain them first.
      // Include the drain in the deadline, even if the peer stops reading.
      st.deadline = g.setTimeout(() => cancelSocket(this, st), 30_000);
      // Native wire contract for WebSocket.close(id, code, reason):
      // - code === null (with reason === ''): send an RFC 6455 Close frame with an empty 0-byte body.
      // - numeric code (1000 or 3000..4999): send a 2-byte big-endian code + UTF-8 reason payload.
      // Per WHATWG WebSocket close() + RFC 6455 §5.5.1, a non-empty reason without a code uses 1000.
      const wireCode = closeCode !== undefined ? closeCode : reasonBytes > 0 ? 1000 : null;
      st.closeArgs = [wireCode, wireCode === null ? '' : reason];
      if (!st.pending) finishClose(this, st);
    }
  }

  function receive({ id, type, data, code, reason, wireFallbackCode }) {
    const socket = sockets.get(id);
    if (!socket) return;
    const st = WS_STATE.get(socket);
    if (!st) return;
    if (type === 'open' && st.state === 0) {
      const negotiated = typeof data === 'string' ? data.replace(/^[ \t]+|[ \t]+$/g, '') : '';
      // RFC 6455 §4.1: if subprotocols were offered, server MUST select exactly one of them;
      // if none were offered, server MUST NOT send a subprotocol header.
      if (st.offered.length > 0 ? !negotiated || !st.offered.includes(negotiated) : negotiated !== '') {
        cancelSocket(socket, st);
        return;
      }
      st.protocol = negotiated;
      st.state = 1;
      dispatchTrustedEvent(socket, createTrustedEvent('open'));
    } else if (type === 'sent') {
      st.buffered = Math.max(0, st.buffered - data);
      if (--st.pending === 0 && st.closeArgs) finishClose(socket, st);
    } else if (type === 'message' && st.state === 1) {
      if (typeof data !== 'string') {
        if (st.binaryType === 'blob') {
          data = new g.Blob([data]);
        } else {
          data =
            data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
              ? data.buffer
              : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        }
      }
      dispatchTrustedEvent(socket, createMessageEvent(data, st.origin));
    } else if (type === 'close' || type === 'error') {
      sockets.delete(id);
      if (type === 'error') endSocket(socket, st, 'error', 1006, '');
      else endSocket(socket, st, 'close', code, reason, wireFallbackCode);
    }
  }

  for (const key of Object.getOwnPropertyNames(WebSocket.prototype)) {
    if (key === 'constructor') continue;
    const desc = Object.getOwnPropertyDescriptor(WebSocket.prototype, key);
    if (desc && !desc.enumerable) {
      Object.defineProperty(WebSocket.prototype, key, { ...desc, enumerable: true });
    }
  }

  // Replacing an on* handler preserves its position among addEventListener registrations.
  ['open', 'message', 'error', 'close'].forEach((type) => {
    Object.defineProperty(WebSocket.prototype, 'on' + type, {
      configurable: true,
      enumerable: true,
      get() {
        assertWebSocket(this);
        return getEventHandler(this, type);
      },
      set(fn) {
        assertWebSocket(this);
        setEventHandler(this, type, fn);
      },
    });
  });
  for (const [name, value] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) {
    Object.defineProperty(WebSocket, name, { value, enumerable: true });
    Object.defineProperty(WebSocket.prototype, name, { value, enumerable: true });
  }
  Object.defineProperty(WebSocket.prototype, Symbol.toStringTag, { value: 'WebSocket', configurable: true });
  const listeners = (g.__bnHostListeners ??= Object.create(null));
  (listeners.WebSocket ??= []).push(receive);
  Object.defineProperty(g, 'WebSocket', { value: WebSocket, configurable: true, writable: true });
}
