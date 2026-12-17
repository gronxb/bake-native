// WHATWG Fetch Headers implementation for native targets (Hermes-safe, zero RegExp
// prototype dependencies, live index-based WebIDL pair iteration).

const ITERATOR_PROTO = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));

// RFC 7230 / Fetch HTTP token characters: !#$%&'*+-.^_`|~0-9A-Za-z
const TOKEN_TABLE = new Uint8Array(128);
for (let c = 0x30; c <= 0x39; c++) TOKEN_TABLE[c] = 1; // 0-9
for (let c = 0x41; c <= 0x5a; c++) TOKEN_TABLE[c] = 1; // A-Z
for (let c = 0x61; c <= 0x7a; c++) TOKEN_TABLE[c] = 1; // a-z
for (const ch of "!#$%&'*+-.^_`|~") TOKEN_TABLE[ch.charCodeAt(0)] = 1;

export function toStr(v) {
  return `${v}`;
}

export function makeEnumerableProps(proto) {
  const names = Object.getOwnPropertyNames(proto);
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    if (key === 'constructor') continue;
    const desc = Object.getOwnPropertyDescriptor(proto, key);
    if (desc && !desc.enumerable) {
      Object.defineProperty(proto, key, { ...desc, enumerable: true });
    }
  }
}

export function isValidHttpToken(s) {
  if (s.length === 0) return false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 128 || !TOKEN_TABLE[c]) return false;
  }
  return true;
}

export function asciiLowercase(s) {
  let out = '';
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x41 && c <= 0x5a) {
      if (i > start) out += s.slice(start, i);
      out += String.fromCharCode(c | 0x20);
      start = i + 1;
    }
  }
  if (start === 0) return s;
  return start < s.length ? out + s.slice(start) : out;
}

export function toByteString(v, context) {
  const s = toStr(v);
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) > 0xff) {
      throw new TypeError(
        `${context}: Cannot convert argument to a ByteString because the character at index ${i} has a value greater than 255.`,
      );
    }
  }
  return s;
}

function isHttpWhitespace(c) {
  return c === 0x09 || c === 0x0a || c === 0x0d || c === 0x20;
}

export function normalizeHeaderName(name) {
  const s = toStr(name);
  if (!isValidHttpToken(s)) {
    throw new TypeError(`Invalid header name: '${s}'`);
  }
  return asciiLowercase(s);
}

export function normalizeHeaderValue(value, name) {
  const msg = name !== undefined ? `Header '${name}' has invalid value` : 'Header value is not valid.';
  const s = toByteString(value, msg);
  let start = 0;
  let end = s.length;
  while (start < end && isHttpWhitespace(s.charCodeAt(start))) start++;
  while (end > start && isHttpWhitespace(s.charCodeAt(end - 1))) end--;
  for (let i = start; i < end; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x00 || c === 0x0a || c === 0x0d) {
      throw new TypeError(msg);
    }
  }
  return start === 0 && end === s.length ? s : s.slice(start, end);
}

const FORBIDDEN_REQUEST_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

function isForbiddenRequestHeader(name) {
  return FORBIDDEN_REQUEST_HEADERS.has(name) || name.startsWith('proxy-') || name.startsWith('sec-');
}

function isObjectLike(v) {
  return v !== null && (typeof v === 'object' || typeof v === 'function');
}

export function installWebHeaders(g, define, S) {
  const ITER = Symbol('bake.headers.iter');

  function requireHeaders(self, method) {
    if (!self || typeof self !== 'object' || !self[S] || !self[S].isHeaders) {
      throw new TypeError(`Can only call Headers.${method} on instances of Headers`);
    }
    return self[S];
  }

  function allowed(state, name) {
    const guard = state.guard;
    if (guard === 'immutable') throw new TypeError('Headers are immutable');
    if (guard === 'request' && isForbiddenRequestHeader(name)) return false;
    if (guard === 'response' && (name === 'set-cookie' || name === 'set-cookie2')) return false;
    return true;
  }

  function sortedPairs(state) {
    const m = state.map;
    const names = [...m.keys()].sort();
    const pairs = [];
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      const v = m.get(n);
      if (n === 'set-cookie') {
        for (let j = 0; j < v.length; j++) pairs.push([n, v[j]]);
      } else {
        pairs.push([n, v.join(', ')]);
      }
    }
    return pairs;
  }

  // WebIDL pair iterator prototype: directly inherits from %IteratorPrototype%,
  // with configurable/enumerable/writable `next`.
  const HeadersIteratorPrototype = Object.create(ITERATOR_PROTO);
  HeadersIteratorPrototype.next = function next() {
    const it = this && this[ITER];
    if (!it) throw new TypeError('HeadersIterator.next called on incompatible receiver');
    if (it.done) return { value: undefined, done: true };
    const pairs = sortedPairs(it.state);
    if (it.index >= pairs.length) {
      it.done = true;
      return { value: undefined, done: true };
    }
    const pair = pairs[it.index++];
    const value = it.kind === 'key' ? pair[0] : it.kind === 'value' ? pair[1] : pair;
    return { value, done: false };
  };
  Object.defineProperty(HeadersIteratorPrototype, Symbol.toStringTag, {
    value: 'Headers Iterator',
    configurable: true,
  });

  function createIterator(state, kind) {
    const it = Object.create(HeadersIteratorPrototype);
    it[ITER] = { state, kind, index: 0, done: false };
    return it;
  }

  function convertHeadersInit(init) {
    if (init === undefined) return [];
    if (!isObjectLike(init)) {
      throw new TypeError(
        "Failed to construct 'Headers': The provided value is not of type '(record<ByteString, ByteString> or sequence<sequence<ByteString>>)'.",
      );
    }
    const iterMethod = init[Symbol.iterator];
    const pairs = [];
    if (iterMethod !== undefined && iterMethod !== null) {
      if (typeof iterMethod !== 'function') {
        throw new TypeError("Failed to construct 'Headers': Iterator method is not callable.");
      }
      const iterator = iterMethod.call(init);
      if (!isObjectLike(iterator)) {
        throw new TypeError("Failed to construct 'Headers': Iterator result is not an object.");
      }
      while (true) {
        const step = iterator.next();
        if (step.done) break;
        const item = step.value;
        if (!isObjectLike(item)) {
          throw new TypeError("Failed to construct 'Headers': Value is not a sequence.");
        }
        const pairIterMethod = item[Symbol.iterator];
        if (typeof pairIterMethod !== 'function') {
          throw new TypeError("Failed to construct 'Headers': Value is not a sequence.");
        }
        const pairIter = pairIterMethod.call(item);
        if (!isObjectLike(pairIter)) {
          throw new TypeError("Failed to construct 'Headers': Value is not a sequence.");
        }
        const tuple = [];
        while (true) {
          const pStep = pairIter.next();
          if (pStep.done) break;
          tuple.push(pStep.value);
          if (tuple.length > 2) {
            throw new TypeError("Failed to construct 'Headers': Sequence initializer must only contain pair elements.");
          }
        }
        if (tuple.length !== 2) {
          throw new TypeError("Failed to construct 'Headers': Sequence initializer must only contain pair elements.");
        }
        pairs.push([
          toByteString(tuple[0], "Failed to construct 'Headers'"),
          toByteString(tuple[1], "Failed to construct 'Headers'"),
        ]);
      }
      return pairs;
    }

    // WebIDL record<ByteString, ByteString>: own enumerable keys, interleaved Get + conversion.
    const keys = Reflect.ownKeys(init);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const desc = Object.getOwnPropertyDescriptor(init, key);
      if (!desc || !desc.enumerable) continue;
      const k = toByteString(key, "Failed to construct 'Headers'");
      const v = toByteString(init[key], "Failed to construct 'Headers'");
      pairs.push([k, v]);
    }
    return pairs;
  }

  function fillHeaders(h, init) {
    if (init === undefined) return;
    const pairs = convertHeadersInit(init);
    for (let i = 0; i < pairs.length; i++) {
      h.append(pairs[i][0], pairs[i][1]);
    }
  }

  class Headers {
    constructor(init = undefined) {
      this[S] = { isHeaders: true, map: new Map(), guard: 'none' };
      if (init !== undefined) fillHeaders(this, init);
    }
    append(name, value) {
      const state = requireHeaders(this, 'append');
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'append' on 'Headers': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const rawName = toStr(name);
      name = normalizeHeaderName(rawName);
      value = normalizeHeaderValue(value, rawName);
      if (!allowed(state, name)) return;
      const m = state.map;
      if (m.has(name)) m.get(name).push(value);
      else m.set(name, [value]);
    }
    delete(name) {
      const state = requireHeaders(this, 'delete');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'delete' on 'Headers': 1 argument required, but only 0 present.");
      }
      name = normalizeHeaderName(name);
      if (!allowed(state, name)) return;
      state.map.delete(name);
    }
    get(name) {
      const state = requireHeaders(this, 'get');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'get' on 'Headers': 1 argument required, but only 0 present.");
      }
      const v = state.map.get(normalizeHeaderName(name));
      return v ? v.join(', ') : null;
    }
    getSetCookie() {
      const state = requireHeaders(this, 'getSetCookie');
      const v = state.map.get('set-cookie');
      return v ? v.slice() : [];
    }
    has(name) {
      const state = requireHeaders(this, 'has');
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'has' on 'Headers': 1 argument required, but only 0 present.");
      }
      return state.map.has(normalizeHeaderName(name));
    }
    set(name, value) {
      const state = requireHeaders(this, 'set');
      if (arguments.length < 2) {
        throw new TypeError(
          `Failed to execute 'set' on 'Headers': 2 arguments required, but only ${arguments.length} present.`,
        );
      }
      const rawName = toStr(name);
      name = normalizeHeaderName(rawName);
      value = normalizeHeaderValue(value, rawName);
      if (!allowed(state, name)) return;
      state.map.set(name, [value]);
    }
    forEach(callback, thisArg = undefined) {
      const state = requireHeaders(this, 'forEach');
      if (arguments.length < 1 || typeof callback !== 'function') {
        throw new TypeError("Failed to execute 'forEach' on 'Headers': parameter 1 is not of type 'Function'.");
      }
      for (let i = 0; ; i++) {
        const pairs = sortedPairs(state);
        if (i >= pairs.length) break;
        const pair = pairs[i];
        callback.call(thisArg, pair[1], pair[0], this);
      }
    }
    entries() {
      return createIterator(requireHeaders(this, 'entries'), 'entry');
    }
    keys() {
      return createIterator(requireHeaders(this, 'keys'), 'key');
    }
    values() {
      return createIterator(requireHeaders(this, 'values'), 'value');
    }
  }
  makeEnumerableProps(Headers.prototype);
  Object.defineProperty(Headers.prototype, Symbol.iterator, {
    value: Headers.prototype.entries,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(Headers.prototype, Symbol.toStringTag, { value: 'Headers', configurable: true });

  function guardedFromPairs(guard, pairs) {
    const h = new Headers();
    h[S].guard = guard === 'immutable' ? 'none' : guard;
    if (pairs) {
      for (let i = 0; i < pairs.length; i++) {
        h.append(pairs[i][0], pairs[i][1]);
      }
    }
    h[S].guard = guard;
    return h;
  }

  function guarded(guard, init) {
    const h = new Headers();
    h[S].guard = guard === 'immutable' ? 'none' : guard;
    if (init !== undefined) fillHeaders(h, init);
    h[S].guard = guard;
    return h;
  }

  function cloneHeaders(src, guardOverride) {
    const h = new Headers();
    const state = src[S];
    for (const [k, v] of state.map) {
      h[S].map.set(k, v.slice());
    }
    h[S].guard = guardOverride !== undefined ? guardOverride : state.guard;
    return h;
  }

  define('Headers', Headers);
  return { Headers, guarded, guardedFromPairs, fillHeaders, cloneHeaders, convertHeadersInit };
}
