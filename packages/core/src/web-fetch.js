// Web networking on the native targets: fetch, Request, Response, Headers,
// AbortController / AbortSignal, DOMException, Blob / File / FormData / FileReader, URL / URLSearchParams and (where the engine
// lacks them) TextEncoder / TextDecoder. One implementation for every native target; only the
// byte transport differs per platform (native/rust/crates/bake-runtime/src/net.rs).
//
//   JS -> core:  post('net', {op:'fetch', id, method, url, headers:[[k, v]...], body})
//                post('net', {op:'abort', id})
//   core -> JS:  __bakeNet(id, {type:'head', status, statusText, headers, url, redirected, body?})
//                __bakeNet(id, {type:'body', body}) | __bakeNet(id, {type:'error', message})
//   bodies:      {text} (UTF-8 text) or {latin1} (one char per byte)
//
// Web-identical errors: a network error rejects with TypeError, an abort with the signal's
// reason (DOMException AbortError by default), AbortSignal.timeout with DOMException
// TimeoutError. Results arrive on the JS thread; main never waits for the network.
// Fail closed: ReadableStream bodies (`response.body`, stream request bodies),
// `redirect: 'manual'` and non-http(s) schemes throw instead of behaving differently.
//
// host-runtime.js installs these globals before the app runs. Signal hosts replace the
// legacy fetch transport with the JSI byte stream in signal-fetch.js.
import {
  installWebHeaders,
  asciiLowercase,
  isValidHttpToken,
  makeEnumerableProps,
  toByteString,
  toStr,
} from './web-headers.js';
import {
  bytesOf,
  extractMimeType,
  installWebFiles,
  isBufferSource,
  multipartBody,
  parseFormData,
  serializeMimeType,
  toUSVString,
} from './web-files.js';
import { installFileReader } from './file-reader.js';
import { installDOMException } from './dom-exception.js';
import { installWebEvents } from './web-events.js';
import { installWebAbort } from './web-abort.js';
import { installWebUrl } from './web-url.js';

const S = Symbol('bake.internal');
const FETCH_HELPERS = Symbol('bake.fetch.helpers');
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
const UNSUPPORTED = (what) => new TypeError(`${what} is not supported on native targets yet`);

export function stripUrlFragment(url) {
  if (typeof url !== 'string' || url.length === 0) return '';
  const hash = url.indexOf('#');
  return hash >= 0 ? url.slice(0, hash) : url;
}

// ------------------------------------------------------------------ text

function utf8Encode(str) {
  str = String(str);
  const out = new Uint8Array(str.length * 3);
  let at = 0;
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const d = str.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else c = 0xfffd;
    } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) out[at++] = c;
    else if (c < 0x800) {
      out[at++] = 0xc0 | (c >> 6);
      out[at++] = 0x80 | (c & 63);
    } else if (c < 0x10000) {
      out[at++] = 0xe0 | (c >> 12);
      out[at++] = 0x80 | ((c >> 6) & 63);
      out[at++] = 0x80 | (c & 63);
    } else {
      out[at++] = 0xf0 | (c >> 18);
      out[at++] = 0x80 | ((c >> 12) & 63);
      out[at++] = 0x80 | ((c >> 6) & 63);
      out[at++] = 0x80 | (c & 63);
    }
  }
  return at === out.length ? out : out.slice(0, at);
}

// The WHATWG UTF-8 decoder: one U+FFFD per maximal invalid subsequence.
function utf8Decode(bytes, fatal, state = null, flush = true) {
  let out = '';
  const chunk = new Uint16Array(4098);
  let chunkLen = 0;
  const emit = (cp) => {
    if (cp <= 0xffff) chunk[chunkLen++] = cp;
    else {
      cp -= 0x10000;
      chunk[chunkLen++] = 0xd800 + (cp >> 10);
      chunk[chunkLen++] = 0xdc00 + (cp & 0x3ff);
    }
    if (chunkLen >= 4096) {
      out += String.fromCharCode.apply(null, chunk.subarray(0, chunkLen));
      chunkLen = 0;
    }
  };
  const bad = () => {
    if (fatal) throw new TypeError('The encoded data was not valid for encoding utf-8');
    emit(0xfffd);
  };
  let cp = state ? state.cp : 0,
    needed = state ? state.needed : 0,
    seen = state ? state.seen : 0,
    lower = state ? state.lower : 0x80,
    upper = state ? state.upper : 0xbf;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (needed === 0) {
      if (b <= 0x7f) emit(b);
      else if (b >= 0xc2 && b <= 0xdf) {
        needed = 1;
        cp = b & 0x1f;
      } else if (b >= 0xe0 && b <= 0xef) {
        if (b === 0xe0) lower = 0xa0;
        if (b === 0xed) upper = 0x9f;
        needed = 2;
        cp = b & 0xf;
      } else if (b >= 0xf0 && b <= 0xf4) {
        if (b === 0xf0) lower = 0x90;
        if (b === 0xf4) upper = 0x8f;
        needed = 3;
        cp = b & 7;
      } else bad();
      continue;
    }
    if (b < lower || b > upper) {
      cp = needed = seen = 0;
      lower = 0x80;
      upper = 0xbf;
      bad();
      i--; // the byte starts over
      continue;
    }
    lower = 0x80;
    upper = 0xbf;
    cp = (cp << 6) | (b & 0x3f);
    if (++seen === needed) {
      emit(cp);
      cp = needed = seen = 0;
    }
  }
  if (flush) {
    if (needed) {
      cp = needed = seen = 0;
      lower = 0x80;
      upper = 0xbf;
      bad();
    }
  }
  if (state) {
    state.cp = cp;
    state.needed = needed;
    state.seen = seen;
    state.lower = lower;
    state.upper = upper;
  }
  return chunkLen > 0 ? out + String.fromCharCode.apply(null, chunk.subarray(0, chunkLen)) : out;
}

class TextEncoderPolyfill {
  get encoding() {
    return 'utf-8';
  }
  encode(input = '') {
    return utf8Encode(input);
  }
}

class TextDecoderPolyfill {
  constructor(label = 'utf-8', options = {}) {
    const l = String(label).trim().toLowerCase();
    if (l !== 'utf-8' && l !== 'utf8' && l !== 'unicode-1-1-utf-8')
      throw new RangeError(`The encoding label provided ('${label}') is invalid.`);
    this[S] = {
      fatal: !!options.fatal,
      ignoreBOM: !!options.ignoreBOM,
      bomChecked: false,
      cp: 0,
      needed: 0,
      seen: 0,
      lower: 0x80,
      upper: 0xbf,
    };
  }
  get encoding() {
    return 'utf-8';
  }
  get fatal() {
    return this[S].fatal;
  }
  get ignoreBOM() {
    return this[S].ignoreBOM;
  }
  decode(input, options) {
    const st = this[S];
    const stream = Boolean(options && options.stream);
    let b = input === undefined ? new Uint8Array(0) : bytesOf(input);
    if (!st.bomChecked && b.length > 0) {
      st.bomChecked = true;
      if (!st.ignoreBOM && b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) {
        b = b.subarray(3);
      }
    }
    const text = utf8Decode(b, st.fatal, st, !stream);
    if (!stream) {
      st.bomChecked = false;
      st.cp = st.needed = st.seen = 0;
      st.lower = 0x80;
      st.upper = 0xbf;
    }
    return text;
  }
}

// One char per byte: the body form the Hermes bridge can carry both ways.
function latin1ToBytes(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}
function bytesToLatin1(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return s;
}

function extractBody(g, init) {
  if (init == null) return { body: null, type: null };
  if (typeof init === 'string') return { body: { text: init }, type: 'text/plain;charset=UTF-8' };
  if (init instanceof g.URLSearchParams)
    return { body: { text: init.toString() }, type: 'application/x-www-form-urlencoded;charset=UTF-8' };
  if (init instanceof g.Blob) return { body: { bytes: blobBytes(init) }, type: init.type || null };
  if (isBufferSource(init)) return { body: { bytes: bytesOf(init).slice() }, type: null };
  if (init instanceof g.FormData) {
    const { blob, type } = multipartBody(g, init);
    return { body: { bytes: blobBytes(blob) }, type };
  }
  if (typeof init.getReader === 'function' || typeof init[Symbol.asyncIterator] === 'function')
    throw UNSUPPORTED('A ReadableStream body');
  return { body: { text: toStr(init) }, type: 'text/plain;charset=UTF-8' };
}

// Signal hosts use the same body snapshots as Request and Response, without the legacy JSON wire format.
export function signalRequestBody(g, input, init, headers, method) {
  const request = input instanceof g.Request && init.body == null ? input[S] : null;
  if ((method === 'GET' || method === 'HEAD') && (init.body != null || request?.body)) {
    throw new TypeError('Request with GET/HEAD method cannot have body.');
  }
  let body;
  if (request) {
    if (request.used) throw new TypeError('Request body has already been read');
    body = request.body;
    if (body) request.used = true;
  } else {
    const extracted = extractBody(g, init.body);
    body = extracted.body;
    if (extracted.type && !('content-type' in headers)) {
      headers['content-type'] = extracted.type;
    }
  }
  return body?.bytes ?? body?.text ?? '';
}

// Reads and consumes the body snapshot from a validated Request instance for signal-fetch.js.
export function readRequestBody(req) {
  const s = req && req[S];
  if (!s || !s.isRequest || s.body === null) return '';
  if (s.used) throw new TypeError('Request body has already been read');
  s.used = true;
  return s.body.bytes ?? s.body.text ?? '';
}

function populateWireHeaders(headers, rawHeaders) {
  let obj = rawHeaders;
  if (typeof rawHeaders === 'string') {
    try {
      obj = JSON.parse(rawHeaders);
    } catch {
      obj = {};
    }
  }
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const pair = obj[i];
      if (Array.isArray(pair) && pair.length >= 2) {
        try {
          headers.append(String(pair[0]), String(pair[1]));
        } catch {}
      }
    }
  } else {
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = obj[k];
      if (v === undefined || v === null) continue;
      try {
        headers.append(k, String(v));
      } catch {}
    }
  }
}

// Constructs a real `instanceof g.Response` for fetched responses (including signal-fetch streams).
export function createFetchedResponse(g, meta, streamCtrl = null) {
  if (!g[FETCH_HELPERS]) installWebFetch(g, null);
  const { Response, guarded } = g[FETCH_HELPERS];
  const status = meta.status ?? 0;
  const hasBody = meta.method !== 'HEAD' && !NULL_BODY.has(status) && streamCtrl != null;
  const headers = guarded('none');
  populateWireHeaders(headers, meta.headers);
  headers[S].guard = 'immutable';
  const r = Object.create(Response.prototype);
  r[S] = {
    isResponse: true,
    status,
    statusText: typeof meta.statusText === 'string' ? meta.statusText : '',
    headers,
    body: hasBody ? { streamCtrl } : null,
    used: false,
    type: 'basic',
    url: stripUrlFragment(meta.url || ''),
    redirected: Boolean(meta.redirected),
  };
  return r;
}

// ------------------------------------------------------------------ install

// The JSI transport snapshots bytes synchronously, including File (a Blob subclass).
export function blobBytes(blob) {
  return blob[S].bytes;
}

export function installWebFetch(g, post) {
  const define = (name, value) => {
    if (typeof g[name] === 'undefined')
      Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
  };
  define('TextEncoder', TextEncoderPolyfill);
  define('TextDecoder', TextDecoderPolyfill);
  installDOMException(g, { force: !g.DOMException?.INDEX_SIZE_ERR });
  installWebEvents(g);
  const abortProto = typeof g.AbortSignal === 'function' ? g.AbortSignal.prototype : null;
  const abortParent = abortProto ? Object.getPrototypeOf(abortProto) : null;
  const hasCompliantAbort =
    abortProto !== null &&
    typeof g.AbortController === 'function' &&
    ((typeof g.EventTarget === 'function' && abortProto instanceof g.EventTarget) ||
      (abortParent !== null && abortParent !== Object.prototype && typeof abortParent.addEventListener === 'function'));
  const needsAbortUpgrade =
    (typeof g.AbortSignal === 'function' || typeof g.AbortController === 'function') && !hasCompliantAbort;
  installWebAbort(g, { force: needsAbortUpgrade });
  const { URL } = installWebUrl(g);
  const encoder = new g.TextEncoder();
  const decoder = new g.TextDecoder();

  // ---------------------------------------------------------------- Blob / File / FormData / FileReader

  installWebFiles(g, define, { S, encoder, decoder, unsupported: UNSUPPORTED });
  installFileReader(g, define, bytesToLatin1);

  // ---------------------------------------------------------------- Headers

  const { Headers, guarded, guardedFromPairs, cloneHeaders, convertHeadersInit } = installWebHeaders(g, define, S);

  // ---------------------------------------------------------------- bodies

  // A body: {bytes?: Uint8Array, text?: string, wait?: Promise, streamCtrl?: StreamController}
  // — `wait` resolves (to a body) when a fetched body arrives after the head.
  const bodyBytes = (b) => (b.bytes ? b.bytes : (b.bytes = encoder.encode(toUSVString(b.text))));
  const bodyText = (b) => {
    if (b.text !== undefined) {
      const s = toUSVString(b.text);
      return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
    }
    return decoder.decode(b.bytes);
  };

  function requireBody(self, method) {
    if (!self || typeof self !== 'object' || !self[S] || (!self[S].isRequest && !self[S].isResponse)) {
      throw new TypeError(`Illegal invocation: Body.${method}`);
    }
    return self[S];
  }

  function consume(self, read, method) {
    let s;
    try {
      s = requireBody(self, method);
    } catch (e) {
      return Promise.reject(e);
    }
    if (s.body && s.body.streamCtrl) {
      const ctrl = s.body.streamCtrl;
      if (ctrl.disturbed) return Promise.reject(new TypeError('Body has already been read'));
      return ctrl.readAllBytes().then((bytes) => read({ bytes }));
    }
    if (s.used) return Promise.reject(new TypeError('Body already used'));
    if (s.body === null) return Promise.resolve({ bytes: new Uint8Array(0), text: '' }).then(read);
    s.used = true;
    const ready = s.body.wait ? s.body.wait : Promise.resolve(s.body);
    return ready.then(read);
  }

  const BodyMixin = {
    get bodyUsed() {
      const s = requireBody(this, 'bodyUsed');
      if (s.body && s.body.streamCtrl) return s.body.streamCtrl.disturbed;
      return s.used;
    },
    get body() {
      const s = requireBody(this, 'body');
      if (s.body === null) return null;
      if (s.body.streamCtrl) return s.body.streamCtrl.stream;
      throw UNSUPPORTED(`${s.isRequest ? 'Request' : 'Response'}.body (ReadableStream)`);
    },
    text() {
      return consume(this, bodyText, 'text');
    },
    json() {
      return consume(this, (b) => JSON.parse(bodyText(b)), 'json');
    },
    arrayBuffer() {
      return consume(this, (b) => bodyBytes(b).slice().buffer, 'arrayBuffer');
    },
    bytes() {
      return consume(this, (b) => bodyBytes(b).slice(), 'bytes');
    },
    blob() {
      let s;
      try {
        s = requireBody(this, 'blob');
      } catch (e) {
        return Promise.reject(e);
      }
      const mime = extractMimeType(s.headers.get('content-type'));
      const type = mime ? serializeMimeType(mime) : '';
      return consume(this, (b) => new g.Blob([bodyBytes(b)], { type }), 'blob');
    },
    formData() {
      let s;
      try {
        s = requireBody(this, 'formData');
      } catch (e) {
        return Promise.reject(e);
      }
      const contentType = s.headers.get('content-type');
      return consume(this, (b) => parseFormData(g, bodyBytes(b), contentType, utf8Decode), 'formData');
    },
  };
  function mixBody(C) {
    for (const k of Object.getOwnPropertyNames(BodyMixin))
      Object.defineProperty(C.prototype, k, Object.getOwnPropertyDescriptor(BodyMixin, k));
  }
  function cloneBody(b) {
    if (b === null) return null;
    if (b.wait) {
      const wait = b.wait.then((x) => ({ text: x.text, bytes: x.bytes && x.bytes.slice() }));
      wait.catch(() => {});
      return { wait };
    }
    return { text: b.text, bytes: b.bytes && b.bytes.slice() };
  }

  // ---------------------------------------------------------------- Request

  const NORMALIZED_METHODS = new Set(['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT']);
  const VALID_CREDENTIALS = new Set(['omit', 'same-origin', 'include']);
  const VALID_MODES = new Set(['same-origin', 'no-cors', 'cors']);
  const VALID_CACHES = new Set(['default', 'no-store', 'reload', 'no-cache', 'force-cache', 'only-if-cached']);
  const VALID_REDIRECTS = new Set(['follow', 'error', 'manual']);
  const VALID_REFERRER_POLICIES = new Set([
    '',
    'no-referrer',
    'no-referrer-when-downgrade',
    'same-origin',
    'origin',
    'strict-origin',
    'origin-when-cross-origin',
    'strict-origin-when-cross-origin',
    'unsafe-url',
  ]);

  const parseReferrer = (raw) => {
    const s = toUSVString(raw);
    if (s === '' || s === 'no-referrer') return '';
    if (s === 'client' || s === 'about:client') return 'about:client';
    try {
      return new URL(s).href;
    } catch {
      return s;
    }
  };

  const parseRequestURL = (input) => {
    try {
      const u = new URL(input);
      if (u.username || u.password)
        throw new TypeError(
          `Failed to construct 'Request': Request cannot be constructed from a URL that includes credentials: ${input}`,
        );
      return u.href;
    } catch (e) {
      if (e instanceof TypeError && /credentials|not supported on native targets/.test(e.message)) throw e;
      throw new TypeError(`Failed to construct 'Request': Failed to parse URL from ${input}`);
    }
  };

  function requireRequest(self, method) {
    if (!self || typeof self !== 'object' || !self[S] || !self[S].isRequest) {
      throw new TypeError(`Illegal invocation: Request.${method}`);
    }
    return self[S];
  }

  class Request {
    constructor(input, init = undefined) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to construct 'Request': 1 argument required, but only 0 present.");
      }
      if (init === undefined || init === null) {
        init = {};
      } else if (typeof init !== 'object' && typeof init !== 'function') {
        throw new TypeError("Failed to construct 'Request': The provided value is not of type 'RequestInit'.");
      }

      const base = input instanceof Request ? input[S] : null;
      const isSubclassInput = base !== null && input.constructor !== Request;

      const rawUrl = base ? (isSubclassInput ? input.url : base.url) : input;
      const url = base && rawUrl === base.url ? base.url : parseRequestURL(toStr(rawUrl));

      // Read each RequestInit dictionary member at most once.
      const initMethod = init.method;
      const initHeaders = init.headers;
      const initBody = init.body;
      const initRedirect = init.redirect;
      const initSignal = init.signal;
      const initCredentials = init.credentials;
      const initMode = init.mode;
      const initCache = init.cache;
      const initReferrer = init.referrer;
      const initReferrerPolicy = init.referrerPolicy;
      const initIntegrity = init.integrity;
      const initKeepalive = init.keepalive;
      const initWindow = init.window;

      if (initWindow !== undefined && initWindow !== null) {
        throw new TypeError("Failed to construct 'Request': 'window' option must be null.");
      }

      let method =
        initMethod !== undefined
          ? toStr(initMethod)
          : base
            ? toStr(isSubclassInput ? input.method : base.method)
            : 'GET';
      if (!isValidHttpToken(method)) {
        throw new TypeError(`Failed to construct 'Request': '${method}' is not a valid HTTP method.`);
      }
      const upper = asciiLowercase(method).toUpperCase();
      if (upper === 'CONNECT' || upper === 'TRACE' || upper === 'TRACK') {
        throw new TypeError(`Failed to construct 'Request': '${method}' HTTP method is unsupported.`);
      }
      if (NORMALIZED_METHODS.has(upper)) method = upper;

      const credentials =
        initCredentials !== undefined ? toStr(initCredentials) : base ? base.credentials : 'same-origin';
      if (!VALID_CREDENTIALS.has(credentials)) {
        throw new TypeError(
          `Failed to construct 'Request': The provided value '${credentials}' is not a valid enum value of type RequestCredentials.`,
        );
      }

      const mode = initMode !== undefined ? toStr(initMode) : base ? base.mode : 'cors';
      if (!VALID_MODES.has(mode)) {
        throw new TypeError(
          `Failed to construct 'Request': The provided value '${mode}' is not a valid enum value of type RequestMode.`,
        );
      }

      const cache = initCache !== undefined ? toStr(initCache) : base ? base.cache : 'default';
      if (!VALID_CACHES.has(cache)) {
        throw new TypeError(
          `Failed to construct 'Request': The provided value '${cache}' is not a valid enum value of type RequestCache.`,
        );
      }

      const redirect = initRedirect !== undefined ? toStr(initRedirect) : base ? base.redirect : 'follow';
      if (!VALID_REDIRECTS.has(redirect)) {
        throw new TypeError(
          `Failed to construct 'Request': The provided value '${redirect}' is not a valid enum value of type RequestRedirect.`,
        );
      }

      const referrerPolicy =
        initReferrerPolicy !== undefined ? toStr(initReferrerPolicy) : base ? base.referrerPolicy : '';
      if (!VALID_REFERRER_POLICIES.has(referrerPolicy)) {
        throw new TypeError(
          `Failed to construct 'Request': The provided value '${referrerPolicy}' is not a valid enum value of type ReferrerPolicy.`,
        );
      }

      const referrer = initReferrer !== undefined ? parseReferrer(initReferrer) : base ? base.referrer : 'about:client';

      if (cache === 'only-if-cached' && mode !== 'same-origin') {
        throw new TypeError("Failed to construct 'Request': 'only-if-cached' can be set only with 'same-origin' mode.");
      }
      if (mode === 'no-cors' && method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
        throw new TypeError(`Failed to construct 'Request': '${method}' is unsupported in no-cors mode.`);
      }

      const signal =
        initSignal !== undefined ? initSignal : base ? (isSubclassInput ? input.signal : base.signal) : null;
      if (signal !== null && signal !== undefined && !(signal instanceof g.AbortSignal)) {
        throw new TypeError("Failed to construct 'Request': member signal is not of type AbortSignal.");
      }

      const headersInit =
        initHeaders !== undefined ? initHeaders : base ? (isSubclassInput ? input.headers : base.headers) : undefined;
      const headers =
        initHeaders === undefined &&
        base &&
        headersInit === base.headers &&
        headersInit[Symbol.iterator] === Headers.prototype.entries
          ? cloneHeaders(base.headers, 'request')
          : guarded('request', headersInit);

      let body = null;
      if (initBody !== undefined && initBody !== null) {
        if (method === 'GET' || method === 'HEAD') {
          throw new TypeError("Failed to construct 'Request': Request with GET/HEAD method cannot have body.");
        }
        const ex = extractBody(g, initBody);
        body = ex.body;
        if (ex.type && !headers.has('content-type')) headers.append('content-type', ex.type);
      } else if (base && base.body !== null) {
        if (method === 'GET' || method === 'HEAD') {
          throw new TypeError("Failed to construct 'Request': Request with GET/HEAD method cannot have body.");
        }
        if (base.used) {
          throw new TypeError(
            "Failed to construct 'Request': Cannot construct a Request with a Request object whose body has already been read.",
          );
        }
        body = base.body;
        base.used = true;
      }

      this[S] = {
        isRequest: true,
        url,
        method,
        headers,
        body,
        used: false,
        redirect,
        signal: g.AbortSignal.any(signal ? [signal] : []),
        credentials,
        mode,
        cache,
        referrer,
        referrerPolicy,
        integrity: initIntegrity !== undefined ? toStr(initIntegrity) : base ? base.integrity : '',
        keepalive: initKeepalive !== undefined ? !!initKeepalive : base ? base.keepalive : false,
      };
    }
    get url() {
      return requireRequest(this, 'url').url;
    }
    get method() {
      return requireRequest(this, 'method').method;
    }
    get headers() {
      return requireRequest(this, 'headers').headers;
    }
    get signal() {
      return requireRequest(this, 'signal').signal;
    }
    get redirect() {
      return requireRequest(this, 'redirect').redirect;
    }
    get credentials() {
      return requireRequest(this, 'credentials').credentials;
    }
    get mode() {
      return requireRequest(this, 'mode').mode;
    }
    get cache() {
      return requireRequest(this, 'cache').cache;
    }
    get referrer() {
      return requireRequest(this, 'referrer').referrer;
    }
    get referrerPolicy() {
      return requireRequest(this, 'referrerPolicy').referrerPolicy;
    }
    get integrity() {
      return requireRequest(this, 'integrity').integrity;
    }
    get keepalive() {
      return requireRequest(this, 'keepalive').keepalive;
    }
    get destination() {
      requireRequest(this, 'destination');
      return '';
    }
    clone() {
      const s = requireRequest(this, 'clone');
      if (s.used) {
        throw new TypeError("Failed to execute 'clone' on 'Request': Body is disturbed or locked");
      }
      const r = Object.create(Request.prototype);
      r[S] = {
        ...s,
        headers: cloneHeaders(s.headers, 'request'),
        signal: g.AbortSignal.any([s.signal]),
        body: cloneBody(s.body),
        used: false,
      };
      return r;
    }
  }
  mixBody(Request);
  makeEnumerableProps(Request.prototype);
  Object.defineProperty(Request.prototype, Symbol.toStringTag, { value: 'Request', configurable: true });

  // ---------------------------------------------------------------- Response

  const REDIRECT = new Set([301, 302, 303, 307, 308]);

  function toUint16(v) {
    const n = +v;
    if (!Number.isFinite(n) || n === 0) return 0;
    const t = Math.trunc(n) % 65536;
    return t < 0 ? t + 65536 : t;
  }

  function isValidStatusText(s) {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (!(c === 0x09 || (c >= 0x20 && c <= 0x7e) || (c >= 0x80 && c <= 0xff))) return false;
    }
    return true;
  }

  function requireResponse(self, method) {
    if (!self || typeof self !== 'object' || !self[S] || !self[S].isResponse) {
      throw new TypeError(`Illegal invocation: Response.${method}`);
    }
    return self[S];
  }

  function convertResponseInit(init, label) {
    if (init === undefined || init === null) {
      return { headerPairs: undefined, rawStatus: undefined, status: 200, statusText: '' };
    }
    if (typeof init !== 'object' && typeof init !== 'function') {
      throw new TypeError(`${label}: The provided value is not of type 'ResponseInit'.`);
    }
    // WebIDL ResponseInit dictionary member order: headers, status, statusText.
    const initHeaders = init.headers;
    const headerPairs = initHeaders !== undefined ? convertHeadersInit(initHeaders) : undefined;
    const rawStatus = init.status;
    const status = rawStatus !== undefined ? toUint16(rawStatus) : 200;
    const initStatusText = init.statusText;
    const statusText = initStatusText !== undefined ? toByteString(initStatusText, label) : '';
    return { headerPairs, rawStatus, status, statusText };
  }

  class Response {
    constructor(body = null, init = undefined) {
      const { headerPairs, rawStatus, status, statusText } = convertResponseInit(
        init,
        "Failed to construct 'Response'",
      );
      if (status < 200 || status > 599) {
        throw new RangeError(
          `Failed to construct 'Response': The status provided (${rawStatus}) is outside the range [200, 599].`,
        );
      }
      if (!isValidStatusText(statusText)) {
        throw new TypeError("Failed to construct 'Response': Invalid statusText");
      }
      const headers = guardedFromPairs('none', headerPairs);
      let b = null;
      if (body !== null && body !== undefined) {
        if (NULL_BODY.has(status)) {
          throw new TypeError("Failed to construct 'Response': Response with null body status cannot have body");
        }
        const ex = extractBody(g, body);
        b = ex.body;
        if (ex.type && !headers.has('content-type')) headers.append('content-type', ex.type);
      }
      this[S] = {
        isResponse: true,
        status,
        statusText,
        headers,
        body: b,
        used: false,
        type: 'default',
        url: '',
        redirected: false,
      };
    }
    static error() {
      const r = Object.create(Response.prototype);
      r[S] = {
        isResponse: true,
        status: 0,
        statusText: '',
        headers: guarded('immutable'),
        body: null,
        used: false,
        type: 'error',
        url: '',
        redirected: false,
      };
      return r;
    }
    static json(data, init = undefined) {
      const { headerPairs, rawStatus, status, statusText } = convertResponseInit(
        init,
        "Failed to execute 'json' on 'Response'",
      );
      const text = JSON.stringify(data);
      if (text === undefined) {
        throw new TypeError("Failed to execute 'json' on 'Response': Value is not JSON serializable");
      }
      if (status < 200 || status > 599) {
        throw new RangeError(
          `Failed to execute 'json' on 'Response': The status provided (${rawStatus}) is outside the range [200, 599].`,
        );
      }
      if (!isValidStatusText(statusText)) {
        throw new TypeError("Failed to execute 'json' on 'Response': Invalid statusText");
      }
      const headers = guardedFromPairs('none', headerPairs);
      if (NULL_BODY.has(status)) {
        throw new TypeError("Failed to execute 'json' on 'Response': Response with null body status cannot have body");
      }
      if (!headers.has('content-type')) headers.set('content-type', 'application/json');
      const r = Object.create(Response.prototype);
      r[S] = {
        isResponse: true,
        status,
        statusText,
        headers,
        body: { text },
        used: false,
        type: 'default',
        url: '',
        redirected: false,
      };
      return r;
    }
    static redirect(url, status = 302) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'redirect' on 'Response': 1 argument required, but only 0 present.");
      }
      const urlStr = toUSVString(url);
      const code = status === undefined ? 302 : toUint16(status);
      const href = new URL(urlStr).href;
      if (!REDIRECT.has(code)) {
        throw new RangeError("Failed to execute 'redirect' on 'Response': Invalid status code");
      }
      const r = Object.create(Response.prototype);
      r[S] = {
        isResponse: true,
        status: code,
        statusText: '',
        headers: guarded('immutable', { location: href }),
        body: null,
        used: false,
        type: 'default',
        url: '',
        redirected: false,
      };
      return r;
    }
    get type() {
      return requireResponse(this, 'type').type;
    }
    get url() {
      return requireResponse(this, 'url').url;
    }
    get redirected() {
      return requireResponse(this, 'redirected').redirected;
    }
    get status() {
      return requireResponse(this, 'status').status;
    }
    get ok() {
      const st = requireResponse(this, 'ok').status;
      return st >= 200 && st <= 299;
    }
    get statusText() {
      return requireResponse(this, 'statusText').statusText;
    }
    get headers() {
      return requireResponse(this, 'headers').headers;
    }
    clone() {
      const s = requireResponse(this, 'clone');
      if (s.body && s.body.streamCtrl) {
        if (s.body.streamCtrl.disturbed || s.body.streamCtrl.stream.locked) {
          throw new TypeError("Failed to execute 'clone' on 'Response': Body is disturbed or locked");
        }
        const [left, right] = s.body.streamCtrl.tee();
        s.body = { streamCtrl: left };
        const r = Object.create(Response.prototype);
        r[S] = { ...s, headers: cloneHeaders(s.headers), body: { streamCtrl: right }, used: false };
        return r;
      }
      if (s.used) {
        throw new TypeError("Failed to execute 'clone' on 'Response': Body is disturbed or locked");
      }
      const r = Object.create(Response.prototype);
      r[S] = { ...s, headers: cloneHeaders(s.headers), body: cloneBody(s.body), used: false };
      return r;
    }
  }
  mixBody(Response);
  makeEnumerableProps(Response.prototype);
  Object.defineProperty(Response.prototype, Symbol.toStringTag, { value: 'Response', configurable: true });

  define('Request', Request);
  define('Response', Response);
  Object.defineProperty(g, FETCH_HELPERS, {
    value: { Request, Response, Headers, guarded, cloneHeaders },
    writable: true,
    configurable: true,
    enumerable: false,
  });

  // ---------------------------------------------------------------- fetch

  let nextId = 1;
  const inflight = new Map();

  function wireBody(b) {
    if (b === null) return null;
    if (b.text !== undefined) return { text: b.text };
    return { latin1: bytesToLatin1(b.bytes) };
  }
  function fromWire(b) {
    if (!b) return { text: '' };
    if (typeof b.text === 'string') return { text: b.text };
    return { bytes: latin1ToBytes(b.latin1 || '') };
  }

  function fetch(input, init) {
    return new Promise((resolve, reject) => {
      let request;
      try {
        request = new Request(input, init);
      } catch (e) {
        reject(e);
        return;
      }
      const r = request[S];
      const signal = r.signal;
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      if (!/^https?:$/.test(new URL(r.url).protocol)) {
        reject(
          new TypeError(
            `Failed to fetch: the URL scheme of ${r.url} is not supported on native targets (http and https only)`,
          ),
        );
        return;
      }
      if (r.redirect === 'manual') {
        reject(UNSUPPORTED("fetch with redirect: 'manual'"));
        return;
      }
      if (!post) {
        reject(
          new TypeError(
            'Failed to fetch: there is no network while the build-time snapshot is baked (fetch from an effect or an event, not during render)',
          ),
        );
        return;
      }
      if (r.body && r.body.wait) {
        reject(UNSUPPORTED('A streamed request body'));
        return;
      }
      if (r.body) r.used = true;
      const id = nextId++;
      const state = { request, resolve, reject, response: null, settleBody: null };
      const onAbort = () => {
        if (inflight.get(id) !== state) return;
        inflight.delete(id);
        post('net', JSON.stringify({ op: 'abort', id }));
        if (state.response) state.settleBody(false, signal.reason);
        else reject(signal.reason);
      };
      state.done = () => {
        inflight.delete(id);
        signal.removeEventListener('abort', onAbort);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      inflight.set(id, state);
      // fetch adds `Accept: */*` when the request has none (not visible in request.headers).
      const headers = [...r.headers];
      if (!r.headers.has('accept')) headers.push(['accept', '*/*']);
      post('net', JSON.stringify({ op: 'fetch', id, method: r.method, url: r.url, headers, body: wireBody(r.body) }));
    });
  }

  g.__bakeNet = (id, event) => {
    const state = inflight.get(id);
    if (!state) return true;
    if (event.type === 'head') {
      const r = state.request[S];
      if (r.redirect === 'error' && event.redirected) {
        state.done();
        post('net', JSON.stringify({ op: 'abort', id }));
        state.reject(new TypeError('Failed to fetch: the response was redirected and the request has redirect: error'));
        return true;
      }
      const response = new Response(null);
      let body = null;
      if (r.method !== 'HEAD' && !NULL_BODY.has(event.status)) {
        if (event.body) body = fromWire(event.body);
        else {
          let settle;
          const wait = new Promise((res, rej) => {
            settle = (ok, v) => (ok ? res(v) : rej(v));
          });
          wait.catch(() => {});
          body = { wait };
          state.settleBody = settle;
        }
      }
      response[S] = {
        isResponse: true,
        status: event.status,
        statusText: event.statusText || '',
        body,
        used: false,
        type: 'basic',
        url: stripUrlFragment(event.url || r.url),
        redirected: !!event.redirected,
        headers: guarded('immutable', event.headers || []),
      };
      state.response = response;
      if (!state.settleBody) state.done();
      else
        state.settleBody = ((settle) => (ok, v) => {
          state.done();
          settle(ok, v);
        })(state.settleBody);
      state.resolve(response);
    } else if (event.type === 'body') {
      if (state.settleBody) state.settleBody(true, fromWire(event.body));
      else state.done();
    } else {
      const error = new TypeError(event.message || 'Failed to fetch');
      if (state.settleBody) state.settleBody(false, error);
      else {
        state.done();
        state.reject(error);
      }
    }
    return true;
  };

  define('fetch', fetch);
}
