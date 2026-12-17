// WHATWG File API (Blob, File), XHR FormData, and Fetch multipart/urlencoded
// serialization & parsing for native targets (Hermes-safe, zero Node built-ins).
import { asciiLowercase, isValidHttpToken, makeEnumerableProps, toStr } from './web-headers.js';

const ITERATOR_PROTO = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
const NATIVE_EOL =
  (typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ === 'windows') ||
  (typeof globalThis !== 'undefined' && globalThis.__bnPlatform === 'windows') ||
  (typeof process !== 'undefined' && process?.platform === 'win32')
    ? '\r\n'
    : '\n';

export function toUSVString(v) {
  const s = toStr(v);
  let out = '';
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      if (i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          i++;
          continue;
        }
      }
      if (i > start) out += s.slice(start, i);
      out += '\ufffd';
      start = i + 1;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      if (i > start) out += s.slice(start, i);
      out += '\ufffd';
      start = i + 1;
    }
  }
  if (start === 0) return s;
  return start < s.length ? out + s.slice(start) : out;
}

export function normalizeBlobType(raw) {
  const s = toStr(raw);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return '';
  }
  return asciiLowercase(s);
}

export function isBufferSource(input) {
  return (
    input instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer === 'function' && input instanceof SharedArrayBuffer) ||
    ArrayBuffer.isView(input)
  );
}

export function bytesOf(input) {
  if (input instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && input instanceof SharedArrayBuffer)) {
    if (input.detached || input.byteLength === 0) return new Uint8Array(0);
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    if (input.buffer.detached || input.byteLength === 0) return new Uint8Array(0);
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('The provided value is not of type (ArrayBuffer or ArrayBufferView)');
}

function toClampedIndex(v, size) {
  const num = +v;
  if (Number.isNaN(num) || num === 0) return 0;
  if (num === Infinity) return size;
  if (num === -Infinity) return 0;
  const i = Math.trunc(num);
  return i < 0 ? Math.max(size + i, 0) : Math.min(i, size);
}

const TWO_POW_63 = 9223372036854775808;
const TWO_POW_64 = 18446744073709551616;

function toLongLong(v) {
  const num = +v;
  if (!Number.isFinite(num) || num === 0) return 0;
  const t = Math.trunc(num);
  if (t >= -TWO_POW_63 && t < TWO_POW_63) return t === 0 ? 0 : t;
  let x = t % TWO_POW_64;
  if (x < 0) x += TWO_POW_64;
  if (x >= TWO_POW_63) x -= TWO_POW_64;
  return x === 0 ? 0 : x;
}

function isObjectLike(v) {
  return v !== null && (typeof v === 'object' || typeof v === 'function');
}

export function installWebFiles(g, define, deps) {
  const { S, encoder, decoder, unsupported } = deps;
  const FILE_S = Symbol('bake.file');
  const FORM_S = Symbol('bake.formdata');
  const FORM_ITER = Symbol('bake.formdata.iter');

  function requireBlob(self, method) {
    if (!self || typeof self !== 'object' || !self[S] || !self[S].isBlob) {
      throw new TypeError(`Illegal invocation: Blob.${method}`);
    }
    return self[S];
  }

  class Blob {
    constructor(parts = undefined, options = undefined) {
      if (options !== undefined && options !== null && !isObjectLike(options)) {
        throw new TypeError("Failed to construct 'Blob': The provided value is not of type 'BlobPropertyBag'.");
      }
      let endings = 'transparent';
      let type = '';
      if (options != null) {
        const optEndings = options.endings;
        if (optEndings !== undefined) {
          endings = toStr(optEndings);
          if (endings !== 'transparent' && endings !== 'native') {
            throw new TypeError(
              `Failed to construct 'Blob': The provided value '${endings}' is not a valid enum value of type EndingType.`,
            );
          }
        }
        const optType = options.type;
        if (optType !== undefined) {
          type = normalizeBlobType(optType);
        }
      }

      const chunks = Object.create(null);
      let chunkCount = 0;
      let totalSize = 0;
      if (parts !== undefined) {
        if (!isObjectLike(parts) || typeof parts[Symbol.iterator] !== 'function') {
          throw new TypeError("Failed to construct 'Blob': The provided value cannot be converted to a sequence.");
        }
        for (const p of parts) {
          let chunk;
          if (p instanceof g.Blob || (p && typeof p === 'object' && p[S] && p[S].isBlob)) {
            chunk = p[S].bytes;
          } else if (isBufferSource(p)) {
            // Snapshot immediately before later parts can run user toString() / transfer().
            chunk = bytesOf(p).slice();
          } else {
            let str = toUSVString(p);
            if (endings === 'native') str = str.replace(/\r\n|\r|\n/g, NATIVE_EOL);
            chunk = encoder.encode(str);
          }
          chunks[chunkCount++] = chunk;
          totalSize += chunk.length;
        }
      }

      const bytes = new Uint8Array(totalSize);
      let at = 0;
      for (let i = 0; i < chunkCount; i++) {
        bytes.set(chunks[i], at);
        at += chunks[i].length;
      }
      this[S] = { isBlob: true, bytes, type };
    }
    get size() {
      return requireBlob(this, 'size').bytes.length;
    }
    get type() {
      return requireBlob(this, 'type').type;
    }
    slice(start = undefined, end = undefined, contentType = undefined) {
      const state = requireBlob(this, 'slice');
      const n = state.bytes.length;
      const s = start === undefined ? 0 : toClampedIndex(start, n);
      const e = end === undefined ? n : toClampedIndex(end, n);
      const span = Math.max(e - s, 0);
      const type = contentType === undefined ? '' : normalizeBlobType(contentType);
      const b = new Blob();
      b[S] = { isBlob: true, bytes: state.bytes.slice(s, s + span), type };
      return b;
    }
    text() {
      let state;
      try {
        state = requireBlob(this, 'text');
      } catch (e) {
        return Promise.reject(e);
      }
      return Promise.resolve(decoder.decode(state.bytes));
    }
    arrayBuffer() {
      let state;
      try {
        state = requireBlob(this, 'arrayBuffer');
      } catch (e) {
        return Promise.reject(e);
      }
      return Promise.resolve(state.bytes.slice().buffer);
    }
    bytes() {
      let state;
      try {
        state = requireBlob(this, 'bytes');
      } catch (e) {
        return Promise.reject(e);
      }
      return Promise.resolve(state.bytes.slice());
    }
    stream() {
      requireBlob(this, 'stream');
      throw unsupported('Blob.stream() (ReadableStream)');
    }
  }
  makeEnumerableProps(Blob.prototype);
  Object.defineProperty(Blob.prototype, Symbol.toStringTag, { value: 'Blob', configurable: true });
  define('Blob', Blob);

  function requireFile(self, method) {
    if (!self || typeof self !== 'object' || !self[FILE_S]) {
      throw new TypeError(`Illegal invocation: File.${method}`);
    }
    return self[FILE_S];
  }

  class File extends g.Blob {
    constructor(parts, name, options = undefined) {
      if (arguments.length < 2) {
        throw new TypeError(`Failed to construct 'File': 2 arguments required, but only ${arguments.length} present.`);
      }
      const fileName = toUSVString(name);
      if (options !== undefined && options !== null && !isObjectLike(options)) {
        throw new TypeError("Failed to construct 'File': The provided value is not of type 'FilePropertyBag'.");
      }
      let normalizedOpts;
      let lastModified;
      if (options != null) {
        let endings = 'transparent';
        const optEndings = options.endings;
        if (optEndings !== undefined) {
          endings = toStr(optEndings);
          if (endings !== 'transparent' && endings !== 'native') {
            throw new TypeError(
              `Failed to construct 'File': The provided value '${endings}' is not a valid enum value of type EndingType.`,
            );
          }
        }
        const optType = options.type;
        const type = optType !== undefined ? normalizeBlobType(optType) : '';
        const optLastModified = options.lastModified;
        lastModified = optLastModified !== undefined ? toLongLong(optLastModified) : Date.now();
        normalizedOpts = { endings, type };
      } else {
        lastModified = Date.now();
      }
      super(parts, normalizedOpts);
      this[FILE_S] = { name: fileName, lastModified };
    }
    get name() {
      return requireFile(this, 'name').name;
    }
    get lastModified() {
      return requireFile(this, 'lastModified').lastModified;
    }
    get webkitRelativePath() {
      requireFile(this, 'webkitRelativePath');
      return '';
    }
  }
  makeEnumerableProps(File.prototype);
  Object.defineProperty(File.prototype, Symbol.toStringTag, { value: 'File', configurable: true });
  define('File', File);

  function requireFormData(self, method) {
    if (!self || typeof self !== 'object' || !self[FORM_S]) {
      throw new TypeError(`Illegal invocation: FormData.${method}`);
    }
    return self[FORM_S];
  }

  function coerceEntry(value, hasThirdArg, filename, method) {
    if (!(value instanceof g.Blob)) {
      if (hasThirdArg) {
        throw new TypeError(`Failed to execute '${method}' on 'FormData': parameter 2 is not of type 'Blob'.`);
      }
      return toUSVString(value);
    }
    if (value instanceof g.File && filename === undefined) return value;
    return new g.File([value], filename === undefined ? 'blob' : toUSVString(filename), {
      type: value.type,
      lastModified: value instanceof g.File ? value.lastModified : undefined,
    });
  }

  const FormDataIteratorPrototype = Object.create(ITERATOR_PROTO);
  FormDataIteratorPrototype.next = function next() {
    const it = this && this[FORM_ITER];
    if (!it) throw new TypeError('FormDataIterator.next called on incompatible receiver');
    if (it.done) return { value: undefined, done: true };
    const list = it.state.list;
    if (it.index >= list.length) {
      it.done = true;
      return { value: undefined, done: true };
    }
    const pair = list[it.index++];
    const value = it.kind === 'key' ? pair[0] : it.kind === 'value' ? pair[1] : [pair[0], pair[1]];
    return { value, done: false };
  };
  Object.defineProperty(FormDataIteratorPrototype, Symbol.toStringTag, {
    value: 'FormData Iterator',
    configurable: true,
  });

  function createFormIterator(state, kind) {
    const it = Object.create(FormDataIteratorPrototype);
    it[FORM_ITER] = { state, kind, index: 0, done: false };
    return it;
  }

  class FormData {
    constructor(form = undefined) {
      if (arguments.length > 0 && form !== undefined) {
        throw new TypeError("Failed to construct 'FormData': parameter 1 is not of type 'HTMLFormElement'.");
      }
      this[FORM_S] = { list: [] };
    }
    append(name, value, filename = undefined) {
      const state = requireFormData(this, 'append');
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'append' on 'FormData': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      state.list.push([toUSVString(name), coerceEntry(value, arguments.length >= 3, filename, 'append')]);
    }
    set(name, value, filename = undefined) {
      const state = requireFormData(this, 'set');
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'set' on 'FormData': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      name = toUSVString(name);
      const item = [name, coerceEntry(value, arguments.length >= 3, filename, 'set')];
      const list = state.list;
      const index = list.findIndex(([key]) => key === name);
      if (index < 0) list.push(item);
      else {
        list[index] = item;
        state.list = list.filter(([key], i) => i <= index || key !== name);
      }
    }
    delete(name) {
      const state = requireFormData(this, 'delete');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'delete' on 'FormData': 1 argument required, but only 0 present.");
      }
      name = toUSVString(name);
      state.list = state.list.filter(([key]) => key !== name);
    }
    get(name) {
      const state = requireFormData(this, 'get');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'get' on 'FormData': 1 argument required, but only 0 present.");
      }
      name = toUSVString(name);
      const found = state.list.find(([key]) => key === name);
      return found ? found[1] : null;
    }
    getAll(name) {
      const state = requireFormData(this, 'getAll');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'getAll' on 'FormData': 1 argument required, but only 0 present.");
      }
      name = toUSVString(name);
      const out = [];
      for (let i = 0; i < state.list.length; i++) {
        if (state.list[i][0] === name) {
          Object.defineProperty(out, out.length, {
            value: state.list[i][1],
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
      return out;
    }
    has(name) {
      const state = requireFormData(this, 'has');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'has' on 'FormData': 1 argument required, but only 0 present.");
      }
      name = toUSVString(name);
      return state.list.some(([key]) => key === name);
    }
    entries() {
      return createFormIterator(requireFormData(this, 'entries'), 'entry');
    }
    keys() {
      return createFormIterator(requireFormData(this, 'keys'), 'key');
    }
    values() {
      return createFormIterator(requireFormData(this, 'values'), 'value');
    }
    forEach(callback, thisArg = undefined) {
      const state = requireFormData(this, 'forEach');
      if (arguments.length < 1 || typeof callback !== 'function') {
        throw new TypeError("Failed to execute 'forEach' on 'FormData': parameter 1 is not of type 'Function'.");
      }
      for (let i = 0; i < state.list.length; i++) {
        const pair = state.list[i];
        callback.call(thisArg, pair[1], pair[0], this);
      }
    }
  }
  makeEnumerableProps(FormData.prototype);
  Object.defineProperty(FormData.prototype, Symbol.iterator, {
    value: FormData.prototype.entries,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(FormData.prototype, Symbol.toStringTag, { value: 'FormData', configurable: true });
  define('FormData', FormData);
}

// ------------------------------------------------------------------ multipart serialization

const crlf = (s) => s.replace(/\r\n|\r|\n/g, '\r\n');
const escapeParameter = (s) => s.replace(/\r/g, '%0D').replace(/\n/g, '%0A').replace(/"/g, '%22');

export function multipartBody(g, form) {
  const nonce = g.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  // All-lowercase boundary so Blob({ type }) lowercasing preserves exact case-sensitive boundary matching.
  const boundary = '----bakenative' + asciiLowercase(String(nonce));
  const parts = [];
  for (const [key, value] of form) {
    let header = `--${boundary}\r\nContent-Disposition: form-data; name="${escapeParameter(crlf(key))}"`;
    if (typeof value === 'string') {
      parts.push(header + '\r\n\r\n', crlf(value));
    } else {
      header += `; filename="${escapeParameter(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}`;
      parts.push(header + '\r\n\r\n', value);
    }
    parts.push('\r\n');
  }
  parts.push(`--${boundary}--\r\n`);
  return { blob: new g.Blob(parts), type: 'multipart/form-data; boundary=' + boundary };
}

// ------------------------------------------------------------------ MIME & FormData parsing

function trimOWS(s) {
  let start = 0;
  let end = s.length;
  while (start < end && (s.charCodeAt(start) === 0x20 || s.charCodeAt(start) === 0x09)) start++;
  while (end > start && (s.charCodeAt(end - 1) === 0x20 || s.charCodeAt(end - 1) === 0x09)) end--;
  return s.slice(start, end);
}

function trimHttpWS(s) {
  let start = 0;
  let end = s.length;
  while (start < end) {
    const c = s.charCodeAt(start);
    if (c === 0x09 || c === 0x0a || c === 0x0d || c === 0x20) start++;
    else break;
  }
  while (end > start) {
    const c = s.charCodeAt(end - 1);
    if (c === 0x09 || c === 0x0a || c === 0x0d || c === 0x20) end--;
    else break;
  }
  return s.slice(start, end);
}

function isHttpQuotedStringTokenCodePoint(c) {
  return c === 0x09 || (c >= 0x20 && c <= 0x7e) || (c >= 0x80 && c <= 0xff);
}

function hasOnlyHttpQuotedStringTokens(s) {
  for (let i = 0; i < s.length; i++) {
    if (!isHttpQuotedStringTokenCodePoint(s.charCodeAt(i))) return false;
  }
  return true;
}

// WHATWG MIME Sniffing §4.4 "parse a MIME type".
export function parseMimeType(input) {
  if (input == null) return null;
  const s = trimHttpWS(String(input));
  const slash = s.indexOf('/');
  if (slash <= 0) return null;
  const rawType = s.slice(0, slash);
  if (!isValidHttpToken(rawType)) return null;
  const semi = s.indexOf(';', slash + 1);
  const rawSubtype = trimTrailingHttpWS(semi < 0 ? s.slice(slash + 1) : s.slice(slash + 1, semi));
  if (!isValidHttpToken(rawSubtype)) return null;
  const type = asciiLowercase(rawType);
  const subtype = asciiLowercase(rawSubtype);
  const essence = `${type}/${subtype}`;
  const params = new Map();
  if (semi >= 0) {
    let i = semi + 1;
    while (i < s.length) {
      while (i < s.length && isHttpWSChar(s.charCodeAt(i))) i++;
      if (i >= s.length) break;
      const pStart = i;
      while (i < s.length && s[i] !== ';' && s[i] !== '=') i++;
      const name = asciiLowercase(s.slice(pStart, i));
      if (i < s.length && s[i] === ';') {
        i++;
        continue;
      }
      if (i >= s.length) break;
      i++; // skip '='
      let val = '';
      if (i < s.length && s[i] === '"') {
        i++;
        while (i < s.length) {
          const ch = s[i++];
          if (ch === '"') break;
          if (ch === '\\') {
            if (i < s.length) val += s[i++];
            else val += '\\';
          } else {
            val += ch;
          }
        }
        const afterSemi = s.indexOf(';', i);
        i = afterSemi < 0 ? s.length : afterSemi + 1;
      } else {
        const nextSemi = s.indexOf(';', i);
        const end = nextSemi < 0 ? s.length : nextSemi;
        val = trimTrailingHttpWS(s.slice(i, end));
        i = nextSemi < 0 ? s.length : nextSemi + 1;
        if (val.length === 0) continue;
      }
      if (name.length > 0 && isValidHttpToken(name) && hasOnlyHttpQuotedStringTokens(val) && !params.has(name)) {
        params.set(name, val);
      }
    }
  }
  return { type, subtype, essence, params };
}

function isHttpWSChar(c) {
  return c === 0x09 || c === 0x0a || c === 0x0d || c === 0x20;
}

function trimTrailingHttpWS(s) {
  let end = s.length;
  while (end > 0 && isHttpWSChar(s.charCodeAt(end - 1))) end--;
  return end === s.length ? s : s.slice(0, end);
}

// WHATWG Fetch §2.2.2 "get, decode, and split" on a combined header value string.
function splitHeaderValues(raw) {
  const out = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < raw.length) {
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(trimHttpWS(raw.slice(start, i)));
      start = i + 1;
    }
  }
  out.push(trimHttpWS(raw.slice(start)));
  return out;
}

// WHATWG Fetch §2.2.4 "extract a MIME type".
export function extractMimeType(headerValue) {
  if (headerValue == null || headerValue === '') return null;
  const values = splitHeaderValues(String(headerValue));
  let charset = null;
  let essence = null;
  let mimeType = null;
  for (let i = 0; i < values.length; i++) {
    const temporaryMimeType = parseMimeType(values[i]);
    if (!temporaryMimeType || temporaryMimeType.essence === '*/*') continue;
    mimeType = temporaryMimeType;
    if (mimeType.essence !== essence) {
      charset = mimeType.params.has('charset') ? mimeType.params.get('charset') : null;
      essence = mimeType.essence;
    } else if (!mimeType.params.has('charset') && charset !== null) {
      mimeType.params.set('charset', charset);
    }
  }
  return mimeType;
}

// WHATWG MIME Sniffing §4.5 "serialize a MIME type".
export function serializeMimeType(mime) {
  let out = mime.essence;
  for (const [name, value] of mime.params) {
    out += ';' + name + '=';
    if (value.length === 0 || !isValidHttpToken(value)) {
      out += '"' + value.replace(/["\\]/g, '\\$&') + '"';
    } else {
      out += value;
    }
  }
  return out;
}

function unescapeFormParam(s) {
  return s
    .replace(/%0[Dd]/g, '\r')
    .replace(/%0[Aa]/g, '\n')
    .replace(/%22/g, '"');
}

function decodeRfc5987(raw, utf8Decode) {
  const q1 = raw.indexOf("'");
  if (q1 < 0) return null;
  const q2 = raw.indexOf("'", q1 + 1);
  if (q2 < 0) return null;
  const charset = asciiLowercase(raw.slice(0, q1));
  const isUtf8 = charset === 'utf-8' || charset === 'utf8';
  const isLatin1 = charset === 'iso-8859-1' || charset === 'latin1' || charset === 'us-ascii' || charset === 'ascii';
  if (!isUtf8 && !isLatin1) return null;
  const encoded = raw.slice(q2 + 1);
  const out = [];
  for (let i = 0; i < encoded.length; i++) {
    let c = encoded.charCodeAt(i);
    if (c === 0x25 && i + 2 < encoded.length) {
      const hi = hexVal(encoded.charCodeAt(i + 1));
      const lo = hexVal(encoded.charCodeAt(i + 2));
      if (hi >= 0 && lo >= 0) {
        out.push((hi << 4) | lo);
        i += 2;
        continue;
      }
    }
    if (!isUtf8 || c < 0x80) {
      out.push(c & 0xff);
    } else {
      if (c >= 0xd800 && c <= 0xdbff && i + 1 < encoded.length) {
        const d = encoded.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
          i++;
        } else c = 0xfffd;
      } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
      if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
  }
  const bytes = new Uint8Array(out);
  if (isUtf8) return utf8Decode(bytes, false);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function parseContentDisposition(raw, utf8Decode) {
  let i = 0;
  const len = raw.length;
  const skipOWS = () => {
    while (i < len && (raw.charCodeAt(i) === 0x20 || raw.charCodeAt(i) === 0x09)) i++;
  };
  skipOWS();
  const typeStart = i;
  while (i < len && raw[i] !== ';' && raw.charCodeAt(i) !== 0x20 && raw.charCodeAt(i) !== 0x09) i++;
  const dispType = asciiLowercase(raw.slice(typeStart, i));
  if (dispType !== 'form-data') {
    throw new TypeError("Failed to parse body as FormData: Content-Disposition must be 'form-data'.");
  }
  skipOWS();
  if (i < len) {
    if (raw[i] !== ';') throw new TypeError('Failed to parse body as FormData: malformed Content-Disposition.');
    i++;
  }
  let name = null;
  let filename = null;
  let filenameStar = null;
  let hasFilename = false;
  while (i < len) {
    skipOWS();
    if (i >= len) break;
    if (raw[i] === ';') {
      i++;
      continue;
    }
    const pStart = i;
    while (i < len && raw[i] !== '=' && raw[i] !== ';' && raw.charCodeAt(i) !== 0x20 && raw.charCodeAt(i) !== 0x09) {
      i++;
    }
    const pName = asciiLowercase(raw.slice(pStart, i));
    if (!pName || !isValidHttpToken(pName)) {
      throw new TypeError('Failed to parse body as FormData: malformed Content-Disposition parameter.');
    }
    skipOWS();
    if (i >= len || raw[i] !== '=') {
      throw new TypeError('Failed to parse body as FormData: missing = in Content-Disposition parameter.');
    }
    i++;
    skipOWS();
    let val = '';
    if (i < len && raw[i] === '"') {
      i++;
      let closed = false;
      while (i < len) {
        const ch = raw[i++];
        if (ch === '"') {
          closed = true;
          break;
        }
        val += ch;
      }
      if (!closed) {
        throw new TypeError('Failed to parse body as FormData: unterminated quoted-string in Content-Disposition.');
      }
    } else {
      const vStart = i;
      while (i < len && raw[i] !== ';') i++;
      val = trimOWS(raw.slice(vStart, i));
    }
    if (pName === 'filename*') {
      const decodedStar = decodeRfc5987(val, utf8Decode);
      if (decodedStar !== null) {
        filenameStar = decodedStar;
        hasFilename = true;
      }
    } else {
      const decoded = unescapeFormParam(val);
      if (pName === 'name') name = decoded;
      else if (pName === 'filename') {
        filename = decoded;
        hasFilename = true;
      }
    }
    skipOWS();
    if (i < len) {
      if (raw[i] !== ';') throw new TypeError('Failed to parse body as FormData: malformed Content-Disposition.');
      i++;
    }
  }
  if (name === null) {
    throw new TypeError("Failed to parse body as FormData: Content-Disposition missing 'name' parameter.");
  }
  return { name, hasFilename, filename: filenameStar !== null ? filenameStar : filename };
}

function indexOfBytes(haystack, needle, fromIndex) {
  const nLen = needle.length;
  const limit = haystack.length - nLen;
  outer: for (let i = fromIndex; i <= limit; i++) {
    for (let j = 0; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function asciiBytes(s) {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0x7f) return null;
    out[i] = c;
  }
  return out;
}

function hasControlChar(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

function hexVal(b) {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x41 && b <= 0x46) return b - 0x37;
  if (b >= 0x61 && b <= 0x66) return b - 0x57;
  return -1;
}

function decodeFormComponent(bytes, start, end, utf8Decode) {
  const out = [];
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0x2b) {
      out.push(0x20);
    } else if (b === 0x25 && i + 2 < end) {
      const hi = hexVal(bytes[i + 1]);
      const lo = hexVal(bytes[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push((hi << 4) | lo);
        i += 2;
        continue;
      }
      out.push(b);
    } else {
      out.push(b);
    }
  }
  return utf8Decode(new Uint8Array(out), false);
}

const CRLF2 = new Uint8Array([0x0d, 0x0a, 0x0d, 0x0a]);

export function parseFormData(g, bytes, contentType, utf8Decode) {
  const mime = extractMimeType(contentType);
  if (!mime) {
    throw new TypeError(
      'Failed to parse body as FormData: Content-Type is not supported on native targets (expected multipart/form-data or application/x-www-form-urlencoded).',
    );
  }

  if (mime.essence === 'application/x-www-form-urlencoded') {
    const form = new g.FormData();
    let i = 0;
    while (i < bytes.length) {
      let amp = i;
      while (amp < bytes.length && bytes[amp] !== 0x26) amp++;
      if (amp > i) {
        let eq = i;
        while (eq < amp && bytes[eq] !== 0x3d) eq++;
        const name = decodeFormComponent(bytes, i, eq, utf8Decode);
        const value = eq < amp ? decodeFormComponent(bytes, eq + 1, amp, utf8Decode) : '';
        form.append(name, value);
      }
      i = amp + 1;
    }
    return form;
  }

  if (mime.essence !== 'multipart/form-data') {
    throw new TypeError(
      `Failed to parse body as FormData: Content-Type '${mime.essence}' is not supported on native targets (expected multipart/form-data or application/x-www-form-urlencoded).`,
    );
  }

  const boundary = mime.params.get('boundary');
  if (!boundary || boundary.length > 70) {
    throw new TypeError('Failed to parse body as FormData: invalid or missing multipart boundary.');
  }
  const delim = asciiBytes('--' + boundary);
  const crlfDelim = asciiBytes('\r\n--' + boundary);
  if (!delim || !crlfDelim) {
    throw new TypeError('Failed to parse body as FormData: invalid multipart boundary.');
  }

  const form = new g.FormData();
  let cursor = -1;
  let searchFrom = 0;
  while (searchFrom <= bytes.length - delim.length) {
    const idx = indexOfBytes(bytes, delim, searchFrom);
    if (idx < 0) break;
    if (idx === 0 || (idx >= 2 && bytes[idx - 2] === 0x0d && bytes[idx - 1] === 0x0a)) {
      let after = idx + delim.length;
      if (after + 1 < bytes.length && bytes[after] === 0x2d && bytes[after + 1] === 0x2d) {
        return form; // Empty multipart body (--boundary--)
      }
      while (after < bytes.length && (bytes[after] === 0x20 || bytes[after] === 0x09)) after++;
      if (after + 1 < bytes.length && bytes[after] === 0x0d && bytes[after + 1] === 0x0a) {
        cursor = after + 2;
        break;
      }
    }
    searchFrom = idx + 1;
  }
  if (cursor < 0) {
    throw new TypeError('Failed to parse body as FormData: missing multipart boundary.');
  }

  while (true) {
    const headerEnd = indexOfBytes(bytes, CRLF2, cursor);
    if (headerEnd < 0) {
      throw new TypeError('Failed to parse body as FormData: malformed part headers.');
    }
    const headerStr = utf8Decode(bytes.subarray(cursor, headerEnd), false);
    const bodyStart = headerEnd + 4;

    let bodyEnd = -1;
    let nextCursor = -1;
    let isFinal = false;
    let scan = bodyStart;
    while (scan <= bytes.length - crlfDelim.length) {
      const idx = indexOfBytes(bytes, crlfDelim, scan);
      if (idx < 0) break;
      let after = idx + crlfDelim.length;
      if (after + 1 < bytes.length && bytes[after] === 0x2d && bytes[after + 1] === 0x2d) {
        bodyEnd = idx;
        isFinal = true;
        break;
      }
      while (after < bytes.length && (bytes[after] === 0x20 || bytes[after] === 0x09)) after++;
      if (after + 1 < bytes.length && bytes[after] === 0x0d && bytes[after + 1] === 0x0a) {
        bodyEnd = idx;
        nextCursor = after + 2;
        break;
      }
      scan = idx + 1;
    }
    if (bodyEnd < 0) {
      throw new TypeError('Failed to parse body as FormData: missing closing boundary.');
    }

    let disposition = null;
    let partContentType = null;
    let hadContentTypeHeader = false;
    const headerLines = headerStr.split('\r\n');
    for (let i = 0; i < headerLines.length; i++) {
      const line = headerLines[i];
      const colon = line.indexOf(':');
      if (colon <= 0) {
        throw new TypeError('Failed to parse body as FormData: malformed part header line.');
      }
      const hName = asciiLowercase(trimOWS(line.slice(0, colon)));
      const hVal = trimOWS(line.slice(colon + 1));
      if (hName === 'content-disposition') {
        disposition = parseContentDisposition(hVal, utf8Decode);
      } else if (hName === 'content-type') {
        hadContentTypeHeader = true;
        partContentType = hasControlChar(hVal) ? '' : hVal;
      }
    }
    if (!disposition) {
      throw new TypeError('Failed to parse body as FormData: missing Content-Disposition header.');
    }

    const partBytes = bytes.subarray(bodyStart, bodyEnd);
    if (disposition.hasFilename) {
      const fileType = hadContentTypeHeader ? partContentType : 'text/plain';
      form.append(disposition.name, new g.File([partBytes], disposition.filename, { type: fileType }));
    } else {
      // RFC 7578 / Fetch: multipart non-file parts use "UTF-8 decode without BOM".
      form.append(disposition.name, utf8Decode(partBytes, false));
    }

    if (isFinal) break;
    cursor = nextCursor;
  }

  return form;
}
