// Ported remaining Bun unit tests for Headers, Request, Response, Body, Blob, File,
// FormData, and FileReader against BakeNative's own installWebFetch(g, null) implementation.
// Sources in Bun repo:
// - test/js/web/fetch/headers.undici.test.ts
// - test/js/web/fetch/fetch_headers.test.js
// - test/js/web/fetch/request-cyclic-reference.test.ts (non-stream cyclic checks)
// - test/js/web/fetch/response-cyclic-reference.test.ts (non-stream cyclic checks)
// - test/js/web/fetch/blob-array-fast-path.test.ts
// - test/js/web/fetch/blob-cow.test.ts
// - test/js/web/fetch/blob-file-name-ownership.test.ts (non-GC name ownership checks)
// - test/js/web/fetch/form-data-boundary-crash.test.ts
// - test/js/web/fetch/latin1-text-as-utf8.test.ts
// - test/js/web/fetch/body.test.ts (non-ReadableStream / non-Bun.serve assertions)
// - test/js/web/html/FormData.test.ts & FormData-multipart-serialization.test.ts
import { describe, expect, test } from 'vitest';
import { installWebFetch } from './web-fetch.js';

function createEnv() {
  const g: any = { console, setTimeout };
  installWebFetch(g, null);
  return g;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

function expectedLatin1Utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes.push(unit);
    else bytes.push(0xc0 | (unit >> 6), 0x80 | (unit & 0x3f));
  }
  return new Uint8Array(bytes);
}

function jsonParseError(text: string): SyntaxError {
  try {
    JSON.parse(text);
  } catch (error) {
    return error as SyntaxError;
  }
  throw new Error(`JSON.parse accepted ${JSON.stringify(text)}`);
}

// ---------------------------------------------------------------------------
// 1. headers.undici.test.ts
// ---------------------------------------------------------------------------

describe('Bun headers.undici.test.ts', () => {
  describe('Headers initialization', () => {
    test('allows undefined and empty inits', () => {
      const { Headers } = createEnv();
      const h1 = new Headers();
      const h2 = new Headers({});
      const h3 = new Headers(undefined);
      expect([...h1.entries()].length).toBe(0);
      expect([...h2.entries()].length).toBe(0);
      expect([...h3.entries()].length).toBe(0);
    });

    test('validates array-based init', () => {
      const { Headers } = createEnv();
      expect(() => new Headers([['undici', 'fetch'], ['fetch']])).toThrow(TypeError);
      expect(() => new Headers(['undici', 'fetch', 'fetch'])).toThrow(TypeError);
      expect(() => new Headers([0, 1, 2])).toThrow(TypeError);
      expect(() => new Headers(['undici', 'fetch', 'fetch', 'undici'])).toThrow(TypeError);
      expect(
        () =>
          new Headers([
            ['undici', 'fetch'],
            ['fetch', 'undici'],
          ]),
      ).not.toThrow();
    });

    test('accepts object, boxed primitives, functions, and rejects primitives', () => {
      const { Headers } = createEnv();
      expect(() => new Headers({ undici: 'fetch', fetch: 'undici' })).not.toThrow();
      expect(() => new Headers(new Number())).not.toThrow();
      expect(() => new Headers(new Boolean())).not.toThrow();
      expect(() => new Headers(new String())).not.toThrow();
      expect(() => new Headers(function () {})).not.toThrow();
      expect(() => new Headers(Function)).not.toThrow();
      expect(() => new Headers(1)).toThrow(TypeError);
      expect(() => new Headers('1')).toThrow(TypeError);
      expect(() => new Headers(0)).toThrow(TypeError);
    });

    test('allows myriad header values and objects with array values', () => {
      const { Headers } = createEnv();
      expect(
        () =>
          new Headers([
            ['a', ['b', 'c']],
            ['d', ['e', 'f']],
          ]),
      ).not.toThrow();
      expect(() => new Headers([['key', null]])).not.toThrow();
      expect(() => new Headers([['key']])).toThrow(TypeError);
      expect(() => new Headers([['key', 'value', 'value2']])).toThrow(TypeError);

      const headers = new Headers({
        c: '5',
        b: ['3', '4'],
        a: ['1', '2'],
      });
      expect([...headers.entries()]).toEqual([
        ['a', '1,2'],
        ['b', '3,4'],
        ['c', '5'],
      ]);
    });
  });

  describe('Headers methods & return values', () => {
    test('append, get, has, set, delete return values and validation', () => {
      const { Headers } = createEnv();
      const headers = new Headers();
      expect(headers.append('undici', 'fetch1')).toBeUndefined();
      expect(headers.get('undici')).toBe('fetch1');
      headers.append('undici', 'fetch2');
      headers.append('undici', 'fetch3');
      expect(headers.get('undici')).toBe('fetch1, fetch2, fetch3');
      expect(headers.has('undici')).toBe(true);
      expect(headers.has('not-undici')).toBe(false);
      expect(headers.get('not-undici')).toBeNull();

      // delete non-matching does not mutate; delete returns undefined.
      expect(headers.delete('not-undici')).toBeUndefined();
      expect(headers.get('undici')).toBe('fetch1, fetch2, fetch3');
      expect(headers.delete('undici')).toBeUndefined();
      expect(headers.get('undici')).toBeNull();

      // set overwrites and returns undefined (never Map).
      expect(headers.set('a', ['b', 'c'])).toBeUndefined();
      expect(headers.get('a')).toBe('b,c');
      expect(headers.set('b', null)).toBeUndefined();
      expect(headers.get('b')).toBe('null');
      expect(() => headers.set('c', 'd', 'e')).not.toThrow();
      expect(headers.get('c')).toBe('d');
      expect((headers.set('x', 'y') as any) instanceof Map).toBe(false);

      // Missing / invalid arguments throw TypeError.
      expect(() => headers.append()).toThrow(TypeError);
      expect(() => headers.append('undici')).toThrow(TypeError);
      expect(() => headers.append('invalid @ header ? name', 'valid value')).toThrow(TypeError);
      expect(() => headers.delete()).toThrow(TypeError);
      expect(() => headers.delete('invalid @ header ? name')).toThrow(TypeError);
      expect(() => headers.get()).toThrow(TypeError);
      expect(() => headers.get('invalid @ header ? name')).toThrow(TypeError);
      expect(() => headers.has()).toThrow(TypeError);
      expect(() => headers.has('invalid @ header ? name')).toThrow(TypeError);
      expect(() => headers.set()).toThrow(TypeError);
      expect(() => headers.set('undici')).toThrow(TypeError);
      expect(() => headers.set('invalid @ header ? name', 'valid value')).toThrow(TypeError);
      expect(() => headers.forEach()).toThrow(TypeError);
      expect(() => headers.forEach(1)).toThrow(TypeError);
    });

    test('prototype receiver validation and toString', () => {
      const { Headers } = createEnv();
      expect(Object.prototype.toString.call(Headers.prototype)).toBe('[object Headers]');
      expect(Headers.prototype[Symbol.toStringTag]).toBe('Headers');
      expect(Headers.prototype.toString).toBe(Object.prototype.toString);
      expect(Headers.prototype.toString.call(null)).toBe('[object Null]');
      expect(Headers.prototype.entries).toBe(Headers.prototype[Symbol.iterator]);

      for (const m of [
        'append',
        'delete',
        'get',
        'has',
        'set',
        'forEach',
        'entries',
        'keys',
        'values',
        'getSetCookie',
      ]) {
        expect(() => Headers.prototype[m].call(null)).toThrow(TypeError);
      }
    });

    test('WebIDL function.length across Headers, Request, Response, Blob, File, FormData, FileReader', () => {
      const { Headers, Request, Response, Blob, File, FormData, FileReader } = createEnv();

      expect(Headers.length).toBe(0);
      expect(Headers.prototype.constructor.length).toBe(0);
      expect(Headers.prototype.append.length).toBe(2);
      expect(Headers.prototype.delete.length).toBe(1);
      expect(Headers.prototype.entries.length).toBe(0);
      expect(Headers.prototype.forEach.length).toBe(1);
      expect(Headers.prototype.get.length).toBe(1);
      expect(Headers.prototype.getSetCookie.length).toBe(0);
      expect(Headers.prototype.has.length).toBe(1);
      expect(Headers.prototype.keys.length).toBe(0);
      expect(Headers.prototype.set.length).toBe(2);
      expect(Headers.prototype.values.length).toBe(0);
      expect(Headers.prototype[Symbol.iterator].length).toBe(0);
      expect(Headers.prototype.toString.length).toBe(0);

      expect(Request.length).toBe(1);
      expect(Response.length).toBe(0);
      expect(Response.error.length).toBe(0);
      expect(Response.json.length).toBe(1);
      expect(Response.redirect.length).toBe(1);

      expect(Blob.length).toBe(0);
      expect(Blob.prototype.slice.length).toBe(0);
      expect(File.length).toBe(2);

      expect(FormData.length).toBe(0);
      expect(FormData.prototype.append.length).toBe(2);
      expect(FormData.prototype.set.length).toBe(2);
      expect(FormData.prototype.delete.length).toBe(1);
      expect(FormData.prototype.get.length).toBe(1);
      expect(FormData.prototype.getAll.length).toBe(1);
      expect(FormData.prototype.has.length).toBe(1);
      expect(FormData.prototype.forEach.length).toBe(1);

      expect(FileReader.prototype.readAsText.length).toBe(1);
      expect(FileReader.prototype.addEventListener.length).toBe(2);
      expect(FileReader.prototype.removeEventListener.length).toBe(2);
    });
  });

  describe('Headers iteration, sorting, shared iterator, and cache', () => {
    test('mutating while iterating follows live index-based WebIDL semantics', () => {
      const { Headers } = createEnv();
      const headers = new Headers([
        ['foo', '123'],
        ['bar', '456'],
      ]);
      for (const [key, val] of headers) {
        headers.delete(key);
        headers.set(`x-${key}`, val);
      }
      expect([...headers]).toEqual([
        ['foo', '123'],
        ['x-x-bar', '456'],
      ]);
    });

    test('combined and sorted entries/keys/values/forEach/for-of and append ordering', () => {
      const { Headers } = createEnv();
      const init = [
        ['a', '1'],
        ['b', '2'],
        ['c', '3'],
        ['abc', '4'],
        ['b', '5'],
        ['d', ['6', '7']],
      ];
      const expected = [
        ['a', '1'],
        ['abc', '4'],
        ['b', '2, 5'],
        ['c', '3'],
        ['d', '6,7'],
      ];
      const headers = new Headers(init);
      const ctx = { a: 42 };
      const viaForEach: [string, string][] = [];
      headers.forEach(function (this: unknown, value: string, key: string, inst: unknown) {
        expect(this).toBe(ctx);
        expect(inst).toBe(headers);
        viaForEach.push([key, value]);
      }, ctx);
      expect(viaForEach).toEqual(expected);
      expect([...headers.entries()]).toEqual(expected);
      expect([...headers.keys()]).toEqual(['a', 'abc', 'b', 'c', 'd']);
      expect([...headers.values()]).toEqual(['1', '4', '2, 5', '3', '6,7']);
      expect([...headers]).toEqual(expected);

      // Append ordering
      const h2 = new Headers([
        ['b', '2'],
        ['c', '3'],
        ['e', '5'],
      ]);
      h2.append('d', '4');
      h2.append('a', '1');
      h2.append('f', '6');
      h2.append('c', '7');
      h2.append('abc', '8');
      expect([...h2]).toEqual([
        ['a', '1'],
        ['abc', '8'],
        ['b', '2'],
        ['c', '3, 7'],
        ['d', '4'],
        ['e', '5'],
        ['f', '6'],
      ]);

      // Updating after iteration updates results.
      const h3 = new Headers([
        ['a', 'a'],
        ['b', 'b'],
        ['c', 'c'],
      ]);
      expect([...h3]).toEqual([
        ['a', 'a'],
        ['b', 'b'],
        ['c', 'c'],
      ]);
      h3.append('d', 'd');
      expect([...h3]).toEqual([
        ['a', 'a'],
        ['b', 'b'],
        ['c', 'c'],
        ['d', 'd'],
      ]);
    });

    test('always uses the same iterator prototype next()', () => {
      const { Headers } = createEnv();
      const HeadersIteratorNext = Function.call.bind(new Headers()[Symbol.iterator]().next);
      const init = [
        ['a', '1'],
        ['b', '2'],
      ];
      const headers = new Headers(init);
      const iterator = headers[Symbol.iterator]();
      expect(HeadersIteratorNext(iterator)).toEqual({ value: init[0], done: false });
      expect(HeadersIteratorNext(iterator)).toEqual({ value: init[1], done: false });
      expect(HeadersIteratorNext(iterator)).toEqual({ value: undefined, done: true });
    });

    test('Symbol.iterator is accessed once and invalid iterators throw TypeError', () => {
      const { Headers } = createEnv();
      let called = 0;
      const dict = new Proxy(
        {},
        {
          get() {
            called++;
            return function* () {};
          },
        },
      );
      new Headers(dict);
      expect(called).toBe(1);

      expect(() => new Headers({ [Symbol.iterator]: null })).toThrow(TypeError);
      expect(() => new Headers({ [Symbol.iterator]: undefined })).toThrow(TypeError);
      expect(() => new Headers({ [Symbol.iterator]: 123 })).toThrow(TypeError);
      expect(
        () =>
          new Headers([
            {
              [Symbol.iterator]() {
                return null;
              },
            },
          ]),
      ).toThrow(TypeError);
    });
  });

  describe('Invalid headers, ReDoS resistance, and Set-Cookie cloning', () => {
    test('token characters, delimiters, whitespace, control bytes, and Symbol values', () => {
      const { Headers } = createEnv();
      expect(() => new Headers({ "abcdefghijklmnopqrstuvwxyz0123456789!#$%&'*+-.^_`|~": 'test' })).not.toThrow();

      for (const char of '"(),/:;<=>?@[\\]{}') {
        expect(() => new Headers({ [char]: 'test' })).toThrow(TypeError);
      }
      for (const badName of ['\r', '\n', '\t', ' ', String.fromCharCode(128), '']) {
        expect(() => new Headers().set(badName, 'test')).toThrow(TypeError);
      }
      for (const badInterior of ['\0', '\r', '\n']) {
        expect(() => new Headers().set('a', `a${badInterior}b`)).toThrow(TypeError);
      }
      // Standalone HTTP whitespace is trimmed to empty string and valid.
      const h = new Headers();
      expect(() => h.set('a', '\r')).not.toThrow();
      expect(h.get('a')).toBe('');
      expect(() => h.set('a', '\n')).not.toThrow();
      expect(h.get('a')).toBe('');
      expect(() => new Headers().set('a', Symbol('symbol'))).toThrow(TypeError);
    });

    test('linear-time normalization resists ReDoS with 500k tabs', () => {
      const { Headers } = createEnv();
      const headers = new Headers();
      const attack = 'a' + '\t'.repeat(500_000) + '\ta';
      expect(() => headers.append('fhqwhgads', attack)).not.toThrow();
      expect(headers.get('fhqwhgads')).toBe(attack);
    });

    test('getSetCookie returns defensive copy and cloning preserves cookies', () => {
      const { Headers, Response } = createEnv();
      const h = new Headers([
        ['set-cookie', 'a=b'],
        ['set-cookie', 'c=d'],
      ]);
      const old = h.getSetCookie();
      h.getSetCookie().push('oh=no');
      expect(h.getSetCookie()).toEqual(old);
      expect([...h]).toEqual([...new Headers(h)]);

      // Response.clone preserves single and multiple Set-Cookie entries.
      const r1 = new Response('Hello', { headers: [['Set-Cookie', 'test=onetwo']] });
      expect(r1.clone().headers.getSetCookie()).toEqual(['test=onetwo']);
      expect('set-cookie' in Object.fromEntries(r1.clone().headers.entries())).toBe(true);

      const r2 = new Response('Hello', {
        headers: [
          ['Set-Cookie', 'test=onetwo'],
          ['Set-Cookie', 'test=onetwothree'],
        ],
      });
      expect(r2.clone().headers.getSetCookie()).toEqual(['test=onetwo', 'test=onetwothree']);
    });
  });
});

// ---------------------------------------------------------------------------
// 2. fetch_headers.test.js
// ---------------------------------------------------------------------------

describe('Bun fetch_headers.test.js', () => {
  test('header names and values validation, Latin-1 16-bit strings, numeric names, repro 1602', () => {
    const { Headers, Request, TextEncoder, TextDecoder } = createEnv();

    expect(() => new Headers({ 'a\tb:c': 'foo' })).toThrow("Invalid header name: 'a\tb:c'");
    expect(() => new Headers({ '❤️': 'foo' })).toThrow(TypeError);
    expect(() => new Headers().set('❤️', 'foo')).toThrow("Invalid header name: '❤️'");
    expect(() => new Headers({ 'x-test': '\0' })).toThrow(TypeError);
    expect(() => new Headers({ 'x-test': '❤️' })).toThrow(TypeError);

    // Latin-1 range in 16-bit NFC-normalized and JSON.parse strings.
    const eightBit = 'Operação realizada com sucesso!';
    const sixteenBit = 'Operac\u0327a\u0303o realizada com sucesso!'.normalize('NFC');
    expect(sixteenBit).toBe(eightBit);

    const headers = new Headers();
    expect(() => headers.set('message-summary', sixteenBit)).not.toThrow();
    expect(headers.get('message-summary')).toBe(eightBit);
    expect(() => new Headers({ 'message-summary': sixteenBit })).not.toThrow();

    const parsed = JSON.parse(JSON.stringify({ v: eightBit })).v;
    expect(() => headers.set('x-parsed', parsed)).not.toThrow();
    expect(headers.get('x-parsed')).toBe(eightBit);

    // Characters > 0xFF stay invalid in either representation.
    expect(() => headers.set('x-test', 'okĀ')).toThrow(TypeError);
    expect(() => headers.set('x-test', 'okĀ'.normalize('NFC'))).toThrow(TypeError);

    // Invalid header value names the header and NEVER leaks the secret value in the error message.
    const cases: [() => void, string, string][] = [
      [() => new Headers({ Authorization: 'Bearer secret\0token' }), 'Authorization', 'secret'],
      [() => new Headers().set('X-Api-Key', 'secret-token\0'), 'X-Api-Key', 'secret-token'],
      [
        () => new Headers().append('authorization', 'Bearer secret-token\r\nX-Injected: 1'),
        'authorization',
        'secret-token',
      ],
      [() => new Request('http://example.com', { headers: { Cookie: 'session=secret\ntoken' } }), 'Cookie', 'secret'],
      [() => new Headers({ location: 'a\nb' }), 'location', 'a\nb'],
      [() => new Headers({ 'content-type': '\0' }), 'content-type', '\0'],
    ];
    for (const [fn, expectedHeader, secret] of cases) {
      let err: any;
      try {
        fn();
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(TypeError);
      expect(err.message).toContain(expectedHeader);
      expect(err.message).not.toContain(secret);
    }

    // Repro 1602: sliced surrogate-pair string round-trips cleanly.
    const origString = '😂1234'.slice(3);
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const roundTripString = decoder.decode(encoder.encode(origString));
    expect(roundTripString).toBe(origString);
    headers.set('x-repro', origString);
    expect(headers.get('x-repro')).toBe('234');

    // Numeric string header names.
    headers.append('52782', 'text/xml');
    expect(headers.get('52782')).toBe('text/xml');
  });
});

// ---------------------------------------------------------------------------
// 3. request-cyclic-reference.test.ts & response-cyclic-reference.test.ts
// ---------------------------------------------------------------------------

describe('Request and Response cyclic JS references (non-stream)', () => {
  test('cyclic properties on Request and Response do not break clone or reading', async () => {
    const { Request, Response } = createEnv();

    const req1: any = new Request('http://localhost:1337', { method: 'POST', body: 'hello-req' });
    req1.self = req1;
    const reqClone = req1.clone();
    expect(await req1.text()).toBe('hello-req');
    expect(await reqClone.text()).toBe('hello-req');

    const res1: any = new Response('hello-res');
    res1.self = res1;
    const resClone = res1.clone();
    expect(await res1.text()).toBe('hello-res');
    expect(await resClone.text()).toBe('hello-res');
  });
});

// ---------------------------------------------------------------------------
// 4. blob-array-fast-path.test.ts
// ---------------------------------------------------------------------------

describe('Bun blob-array-fast-path.test.ts', () => {
  test('basic, large (10k), mixed, empty, derived, frozen, Int32, non-ASCII arrays', async () => {
    const { Blob } = createEnv();

    expect(await new Blob(['hello', ' ', 'world']).text()).toBe('hello world');

    const largeParts = Array.from({ length: 10_000 }, (_, i) => `${i},`);
    expect(await new Blob(largeParts).text()).toBe(largeParts.join(''));

    const innerBlob = new Blob(['inner']);
    expect(await new Blob(['start-', new Uint8Array([65, 66, 67]), innerBlob, '-end']).text()).toBe(
      'start-ABCinner-end',
    );

    const empty = new Blob([]);
    expect(empty.size).toBe(0);
    expect(await empty.text()).toBe('');

    class MyArray extends Array {}
    expect(await new Blob(MyArray.from(['hello', ' ', 'derived'])).text()).toBe('hello derived');

    expect(await new Blob(Object.freeze(['frozen', '-', 'array'])).text()).toBe('frozen-array');
    expect(await new Blob([1, 2, 3]).text()).toBe('123');
    expect(await new Blob(['日本語', 'テスト']).text()).toBe('日本語テスト');
  });

  test('sparse array follows WHATWG sequence<BlobPart> and consults Array.prototype getters', async () => {
    const { Blob } = createEnv();

    // Per WebIDL / WHATWG File API (matching Node & Chromium), array holes yield undefined -> "undefined".
    const sparse: any[] = [];
    sparse[0] = 'first';
    sparse[100] = 'last';
    expect(await new Blob(sparse).text()).toBe('first' + 'undefined'.repeat(99) + 'last');

    // Hole + Array.prototype indexed getter consults prototype.
    let calls = 0;
    Object.defineProperty(Array.prototype, 1, {
      get() {
        calls++;
        return 'intercepted';
      },
      configurable: true,
    });
    try {
      // eslint-disable-next-line no-sparse-arrays
      const arr = ['x', , 'z'];
      const blob = new Blob(arr);
      expect(await blob.text()).toBe('xinterceptedz');
      expect(calls).toBe(1);
    } finally {
      delete (Array.prototype as any)[1];
    }

    // Array mutated mid-iteration via toString side effect is observed cleanly.
    const dynamic: any[] = ['a'];
    dynamic.push({
      toString() {
        dynamic.push('added');
        return 'b';
      },
    });
    expect(await new Blob(dynamic).text()).toBe('abadded');
  });
});

// ---------------------------------------------------------------------------
// 5. blob-cow.test.ts
// ---------------------------------------------------------------------------

describe('Bun blob-cow.test.ts', () => {
  test('Blob.arrayBuffer copy-on-write is not shared across reads or slices', async () => {
    const { Blob } = createEnv();
    const bytes = new Uint8Array(1024 * 1024 * 2); // 2 MiB
    bytes.fill(42);
    bytes[bytes.length - 100] = 43;
    const blob = new Blob([bytes]);
    bytes.fill(8);

    const buf = new Uint8Array(await blob.arrayBuffer());
    expect(buf.length).toBe(blob.size);
    expect(buf[0]).toBe(42);
    expect(buf[buf.length - 1]).toBe(42);
    buf[0] = 0;

    const buf2 = new Uint8Array(await blob.arrayBuffer());
    expect(buf2[0]).toBe(42);
    buf2[0] = 1;
    expect(buf2[buf2.length - 1]).toBe(42);

    const buf3 = new Uint8Array(await blob.slice(0, 1).arrayBuffer());
    expect(buf3[0]).toBe(42);
    buf3[0] = 2;
    expect(buf3.length).toBe(1);

    const buf4 = new Uint8Array(await blob.slice(blob.size - 100).arrayBuffer());
    expect(buf4[0]).toBe(43);
    buf4[0] = 3;
    expect(buf4.length).toBe(100);

    expect(buf[0]).toBe(0);
    expect(buf2[0]).toBe(1);
    expect(buf3[0]).toBe(2);
    expect(buf4[0]).toBe(3);
  });

  test('Response/Request arrayBuffer() and bytes() from a Blob body are not shared with the Blob', async () => {
    const { Blob, Request, Response, TextDecoder } = createEnv();

    // Response.arrayBuffer
    {
      const blob = new Blob(['hello world']);
      const buf = new Uint8Array(await new Response(blob).arrayBuffer());
      expect(new TextDecoder().decode(buf)).toBe('hello world');
      buf.fill(120);
      expect(await blob.text()).toBe('hello world');
    }

    // Response.bytes
    {
      const blob = new Blob(['hello world']);
      const buf = await new Response(blob).bytes();
      expect(new TextDecoder().decode(buf)).toBe('hello world');
      buf.fill(120);
      expect(await blob.text()).toBe('hello world');
    }

    // Request.arrayBuffer
    {
      const blob = new Blob(['hello world']);
      const request = new Request('http://localhost/', { method: 'POST', body: blob });
      const buf = new Uint8Array(await request.arrayBuffer());
      expect(new TextDecoder().decode(buf)).toBe('hello world');
      buf.fill(120);
      expect(await blob.text()).toBe('hello world');
    }

    // Response.bytes after Blob.text()
    {
      const blob = new Blob(['hello world']);
      const text = await blob.text();
      const buf = await new Response(blob).bytes();
      buf.fill(120);
      expect(text).toBe('hello world');
      expect(await blob.text()).toBe('hello world');
    }
  });
});

// ---------------------------------------------------------------------------
// 6. blob-file-name-ownership.test.ts (non-GC name preservation)
// ---------------------------------------------------------------------------

describe('Bun blob-file-name-ownership.test.ts', () => {
  test('long File names remain intact across repeated construction and copying', async () => {
    const { File } = createEnv();
    const longName = 'owned-name-' + 'x'.repeat(512) + '.bin';
    for (let i = 0; i < 200; i++) {
      const f = new File(['payload-' + i], longName, { type: 'application/octet-stream' });
      const copy = new File([f], f.name, { type: f.type, lastModified: f.lastModified });
      expect(copy.name).toBe(longName);
      expect(copy.size).toBe(f.size);
    }
    const finalFile = new File(['final'], longName, { type: 'text/plain' });
    expect(finalFile.name).toBe(longName);
    expect(await finalFile.text()).toBe('final');
  });
});

// ---------------------------------------------------------------------------
// 7. form-data-boundary-crash.test.ts
// ---------------------------------------------------------------------------

describe('Bun form-data-boundary-crash.test.ts', () => {
  test('Response.formData() and Request.formData() reject malformed quoted boundaries without crashing', async () => {
    const { Request, Response } = createEnv();
    const badContentTypes = [
      'multipart/form-data; boundary="',
      'multipart/form-data; boundary="abc',
      'multipart/form-data; boundary="; charset=utf-8',
      'multipart/form-data; boundary="   "',
    ];
    for (const ct of badContentTypes) {
      await expect(new Response('body', { headers: { 'content-type': ct } }).formData()).rejects.toThrow(TypeError);
      await expect(
        new Request('http://example.com', {
          method: 'POST',
          body: 'body',
          headers: { 'content-type': ct },
        }).formData(),
      ).rejects.toThrow(TypeError);
    }
  });
});

// ---------------------------------------------------------------------------
// 8. latin1-text-as-utf8.test.ts
// ---------------------------------------------------------------------------

describe('Bun latin1-text-as-utf8.test.ts', () => {
  test('every Latin-1 code unit encodes to exact UTF-8 bytes across Response, Blob, TextEncoder, Response.json', async () => {
    const { Blob, Response, TextEncoder } = createEnv();
    const every = String.fromCharCode(...Array.from({ length: 256 }, (_, unit) => unit));
    expect(await new Response(every).bytes()).toEqual(expectedLatin1Utf8Bytes(every));

    const encoder = new TextEncoder();
    const different: string[] = [];
    function compare(sender: string, text: string, bytes: Uint8Array, expected: Uint8Array) {
      if (!bytesEqual(bytes, expected)) {
        different.push(`${sender} of ${JSON.stringify(text)}: ${toHex(bytes)}, not ${toHex(expected)}`);
      }
    }

    for (const unit of [0x80, 0xa0, 0xbf, 0xc0, 0xe9, 0xff]) {
      for (const before of [...Array(18).keys(), 31, 32, 33, 47, 48, 63, 64, 65]) {
        for (const after of [0, 1, 15, 16, 17, 63, 64, 65]) {
          const text =
            'a'.repeat(before) + String.fromCharCode(unit) + 'b'.repeat(after) + String.fromCharCode(unit, unit);
          const expected = expectedLatin1Utf8Bytes(text);
          compare('Response', text, await new Response(text).bytes(), expected);
          compare('Blob', text, await new Blob([text]).bytes(), expected);
          compare('TextEncoder', text, encoder.encode(text), expected);
          compare(
            'Response.json',
            text,
            await Response.json(text).bytes(),
            expectedLatin1Utf8Bytes(JSON.stringify(text)),
          );
        }
      }
    }
    expect(different.slice(0, 20)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 9. body.test.ts (all non-ReadableStream / non-Bun.serve assertions)
// ---------------------------------------------------------------------------

describe('Bun body.test.ts (Request & Response)', () => {
  const utf8Fixtures = [
    { string: '', buffer: new Uint8Array(0) },
    {
      string: 'Hello world',
      buffer: new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x77, 0x6f, 0x72, 0x6c, 0x64]),
    },
    { string: '🫠', buffer: new Uint8Array([0xf0, 0x9f, 0xab, 0xa0]) },
    { string: '⁉️', buffer: new Uint8Array([0xe2, 0x81, 0x89, 0xef, 0xb8, 0x8f]) },
  ];

  const bufferCtors: Array<new (len: number) => any> = [
    ArrayBuffer,
    ...(typeof SharedArrayBuffer === 'function' ? [SharedArrayBuffer] : []),
    Uint8Array,
    Uint8ClampedArray,
    Uint16Array,
    Uint32Array,
    Int8Array,
    Int16Array,
    Int32Array,
    ...(typeof (globalThis as any).Float16Array === 'function' ? [(globalThis as any).Float16Array] : []),
    Float32Array,
    Float64Array,
  ];

  function filledBuffer(Ctor: new (len: number) => any, length: number) {
    const buf = new Ctor(length);
    const view =
      buf instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && buf instanceof SharedArrayBuffer)
        ? new Uint8Array(buf)
        : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    for (let i = 0; i < view.length; i++) view[i] = (i * 131 + 17) & 0xff;
    return buf;
  }

  function expectedBytesOf(buf: any): Uint8Array {
    if (buf instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && buf instanceof SharedArrayBuffer)) {
      return new Uint8Array(buf).slice();
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
  }

  for (const kind of ['Request', 'Response'] as const) {
    describe(kind, () => {
      const makeEnvAndFn = () => {
        const g = createEnv();
        const fn = (body?: any, headers?: any) =>
          kind === 'Request'
            ? new g.Request('http://example.com/', { method: 'POST', body, headers })
            : new g.Response(body, { headers });
        return { g, fn };
      };

      test('constructor with undefined, null, UTF-8 strings, and Uint8Array', async () => {
        const { fn } = makeEnvAndFn();
        expect(fn().body).toBeNull();
        expect(fn(null).body).toBeNull();
        expect(await fn().arrayBuffer()).toEqual(new ArrayBuffer(0));
        expect(await fn(null).arrayBuffer()).toEqual(new ArrayBuffer(0));
        expect(await fn().bytes()).toEqual(new Uint8Array(0));
        expect(await fn(null).bytes()).toEqual(new Uint8Array(0));
        expect(await fn().text()).toBe('');
        expect(await fn(null).text()).toBe('');

        for (const { string, buffer } of utf8Fixtures) {
          expect(await fn(string).text()).toBe(string);
          expect(new Uint8Array(await fn(string).arrayBuffer())).toEqual(buffer);
          expect(await fn(string).bytes()).toEqual(buffer);
          expect(await fn(buffer).text()).toBe(string);
        }
      });

      test('constructor with all BufferSource types including SharedArrayBuffer and Float16Array', async () => {
        const { fn } = makeEnvAndFn();
        for (const Ctor of bufferCtors) {
          for (const len of [0, 1_000, 16_384]) {
            const actual = len === 0 ? new Ctor(0) : filledBuffer(Ctor, len);
            const got = new Uint8Array(await fn(actual).arrayBuffer());
            expect(got).toEqual(expectedBytesOf(actual));
          }
        }
      });

      test('constructor with Blob and FormData bodies', async () => {
        const { g, fn } = makeEnvAndFn();
        const blobs = [
          new g.Blob(),
          new g.Blob(['hello']),
          new g.Blob(['hello', 'world', new g.Blob(['!'])]),
          new g.Blob(['{}'], { type: 'application/json' }),
        ];
        for (const actual of blobs) {
          const got = await fn(actual).blob();
          expect(got.size).toBe(actual.size);
          expect(got.type).toBe(actual.type);
          expect(await got.text()).toBe(await actual.text());
        }

        // Empty FormData
        const emptyForm = new g.FormData();
        expect([...(await fn(emptyForm).formData())]).toEqual([]);

        // Text FormData
        const textForm = new g.FormData();
        textForm.set('value', 'true');
        expect([...(await fn(textForm).formData())]).toEqual([['value', 'true']]);

        // File FormData
        const fileForm = new g.FormData();
        fileForm.set('first', new g.Blob([]), 'first.txt');
        fileForm.set('second', new g.Blob(['[]'], { type: 'application/json' }), 'second.json');
        const parsed = await fn(fileForm).formData();
        expect(parsed.get('first').name).toBe('first.txt');
        expect(parsed.get('first').size).toBe(0);
        expect(parsed.get('second').name).toBe('second.json');
        expect(parsed.get('second').type).toBe('application/json');
        expect(await parsed.get('second').text()).toBe('[]');
      });

      test('json() valid and invalid inputs match native JSON.parse SyntaxError', async () => {
        const { fn } = makeEnvAndFn();
        const validTests: [string, unknown][] = [
          ['true', true],
          ['1234', 1234],
          ['"hello"', 'hello'],
          ['null', null],
          ['["abc",123]', ['abc', 123]],
          ['{}', {}],
          ['[[[[[[]]]]]]', [[[[[[]]]]]]],
          ['{"a":1}', { a: 1 }],
          ['{"emoji":"😀"}', { emoji: '😀' }],
          ['{}\n', {}],
          ['\n[]\n', []],
          ['\ttrue\n', true],
          ['\r\n{"hello":1}\r\n', { hello: 1 }],
        ];
        for (const [actual, expected] of validTests) {
          expect(await fn(actual).json()).toStrictEqual(expected);
        }

        const invalidTests = [
          '',
          ' ',
          'undefined',
          'Infinity',
          'NaN',
          '10n',
          '{',
          '[',
          '{{}}',
          '()',
          '[[]',
          '{a:1}',
          '{1:"a"}',
          '{"a":1,}',
          '[1,2,]',
          "'hello'",
          '"hello',
          '😀',
        ];
        for (const actual of invalidTests) {
          const err: any = await fn(actual)
            .json()
            .catch((e: unknown) => e);
          expect(err).toBeInstanceOf(SyntaxError);
          if (actual !== '') {
            expect(err.message).toBe(jsonParseError(actual).message);
          }
        }
      });

      test('formData() valid multipart/urlencoded/RFC5987 and invalid bodies', async () => {
        const { g, fn } = makeEnvAndFn();
        await expect(fn().formData()).rejects.toThrow(TypeError);
        await expect(fn(null).formData()).rejects.toThrow(TypeError);

        // Multipart with no entries (no trailing CRLF).
        expect([
          ...(await fn('--def456--', { 'Content-Type': 'multipart/form-data; boundary=def456' }).formData()),
        ]).toEqual([]);

        // Multipart with text entry.
        const textBody = [
          '--abc123',
          'Content-Disposition: form-data; name="metadata"',
          '',
          '{"ok":true}\n',
          '--abc123--',
          '',
        ].join('\r\n');
        expect(
          (await fn(textBody, { 'Content-Type': 'multipart/form-data; boundary=abc123' }).formData()).get('metadata'),
        ).toBe('{"ok":true}\n');

        // Multipart with file entry and boundary starting with --.
        const fileBody = [
          '----456789',
          'Content-Disposition: form-data; name="file"; filename="index.html"',
          'Content-Type: text/html;charset=utf-8',
          '',
          '<html><body><h1>Hello</h1></body></html>\n',
          '----456789--',
          '',
        ].join('\r\n');
        const fileFd = await fn(fileBody, { 'Content-Type': 'multipart/form-data; boundary=--456789' }).formData();
        const file = fileFd.get('file');
        expect(file).toBeInstanceOf(g.File);
        expect(file.name).toBe('index.html');
        expect(file.type).toBe('text/html;charset=utf-8');
        expect(await file.text()).toBe('<html><body><h1>Hello</h1></body></html>\n');

        // Multipart with RFC 5987 UTF-8 filename* (alone and taking precedence over filename).
        for (const disp of [
          'Content-Disposition: form-data; name="emoji"; filename*=UTF-8\'\'%F0%9F%9A%80.js',
          'Content-Disposition: form-data; name="emoji"; filename="fallback.js"; filename*=UTF-8\'\'%F0%9F%9A%80.js',
          'Content-Disposition: form-data; name="emoji"; filename*=utf-8\'en\'%F0%9F%9A%80.js; filename="fallback.js"',
        ]) {
          const rfcBody = [
            '----abcdefg',
            disp,
            'Content-Type: application/javascript;charset=utf-8',
            '',
            'console.log("🚀");\n',
            '----abcdefg--',
            '',
          ].join('\r\n');
          const rfcFd = await fn(rfcBody, { 'Content-Type': 'multipart/form-data; boundary=--abcdefg' }).formData();
          const emojiFile = rfcFd.get('emoji');
          expect(emojiFile).toBeInstanceOf(g.File);
          expect(emojiFile.name).toBe('🚀.js');
          expect(emojiFile.type).toBe('application/javascript;charset=utf-8');
          expect(await emojiFile.text()).toBe('console.log("🚀");\n');
        }

        // RFC 5987 ISO-8859-1 filename*.
        const latinBody = [
          '--b',
          'Content-Disposition: form-data; name="rates"; filename*=iso-8859-1\'en\'%A3%20rates.txt',
          '',
          'data',
          '--b--',
          '',
        ].join('\r\n');
        const latinFd = await fn(latinBody, { 'Content-Type': 'multipart/form-data; boundary=b' }).formData();
        expect(latinFd.get('rates').name).toBe('£ rates.txt');

        // Multipart with unquoted name.
        const unquotedBody = [
          '----123456',
          'Content-Disposition: form-data; name=value',
          'Content-Type: text/plain',
          '',
          'goodbye',
          '----123456--',
          '',
        ].join('\r\n');
        expect(
          (await fn(unquotedBody, { 'Content-Type': 'multipart/form-data; boundary=--123456' }).formData()).get(
            'value',
          ),
        ).toBe('goodbye');

        // URL-encoded: empty, basic, UTF-8 emoji.
        expect([...(await fn('', { 'Content-Type': 'application/x-www-form-urlencoded' }).formData())]).toEqual([]);
        expect([
          ...(await fn('ok=true&name=bun', { 'Content-Type': 'application/x-www-form-urlencoded' }).formData()),
        ]).toEqual([
          ['ok', 'true'],
          ['name', 'bun'],
        ]);
        expect(
          (
            await fn('emoji=%F0%9F%8F%B3%EF%B8%8F%E2%80%8D%F0%9F%8C%88', {
              'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
            }).formData()
          ).get('emoji'),
        ).toBe('🏳️‍🌈');

        // Invalid Content-Type / boundary cases.
        const invalidCases: [string, Record<string, string>][] = [
          ['', { 'Content-Type': 'application/octet-stream' }],
          ['how are you?', { 'Content-Type': 'text/plain' }],
          [
            ['--abc123', 'Content-Disposition: form-data; name="value"', '', 'hello', '--abc123--', ''].join('\r\n'),
            { 'Content-Type': 'multipart/form-data' },
          ],
          [
            ['--', 'Content-Disposition: form-data; name="value"', '', '{"ok":true}\n', '----', ''].join('\r\n'),
            { 'Content-Type': 'multipart/form-data; boundary=abc123' },
          ],
        ];
        for (const [body, headers] of invalidCases) {
          await expect(fn(body, headers).formData()).rejects.toThrow(TypeError);
        }
      });

      test('bodyUsed transitions for empty, non-empty, null, and zero-length bodies', async () => {
        const { g, fn } = makeEnvAndFn();

        // Null/undefined bodies never mark bodyUsed.
        for (const method of ['text', 'arrayBuffer', 'bytes', 'blob'] as const) {
          for (const init of [undefined, null]) {
            const owner = fn(init);
            expect(owner.bodyUsed).toBe(false);
            await owner[method]();
            expect(owner.bodyUsed).toBe(false);
          }
        }

        // Zero-length bodies ARE bodies: consuming them sets bodyUsed = true.
        for (const makeZero of [() => '', () => new Uint8Array(0), () => new g.Blob([])]) {
          const owner = fn(makeZero(), { 'content-type': 'text/x-custom' });
          expect(owner.bodyUsed).toBe(false);
          const blob = await owner.blob();
          expect(blob.size).toBe(0);
          expect(blob.type).toBe('text/x-custom');
          expect(owner.bodyUsed).toBe(true);
          await expect(owner.text()).rejects.toThrow(TypeError);
          expect(() => owner.clone()).toThrow(TypeError);
        }

        // Non-empty bodies mark bodyUsed synchronously on method invocation; clone() does not.
        const cloneCheck = fn('bun');
        cloneCheck.clone();
        expect(cloneCheck.bodyUsed).toBe(false);

        const fdOwner = fn(new g.FormData());
        expect(fdOwner.bodyUsed).toBe(false);
        const p = fdOwner.formData();
        expect(fdOwner.bodyUsed).toBe(true);
        await p;
      });

      test('Content-Type stays in headers after every body read method and FormData boundary matches wire body', async () => {
        const { g, fn } = makeEnvAndFn();
        const urlencoded = 'application/x-www-form-urlencoded;custom=1';
        const makeForm = () => {
          const form = new g.FormData();
          form.append('a', '1');
          return form;
        };

        const bodies: [() => any, unknown][] = [
          [() => new g.Blob(['a=1'], { type: urlencoded }), urlencoded],
          [() => new g.URLSearchParams('a=1'), 'application/x-www-form-urlencoded;charset=UTF-8'],
          [makeForm, expect.stringMatching(/^multipart\/form-data; boundary=./)],
        ];
        const reads = ['text', 'arrayBuffer', 'bytes', 'blob', 'formData', 'json'] as const;

        for (const [makeBody, expectedType] of bodies) {
          for (const method of reads) {
            const owner = fn(makeBody());
            await owner[method]().catch(() => {});
            expect(owner.headers.get('content-type')).toEqual(expectedType);
          }
        }

        // FormData boundary in Content-Type matches the serialized body's first boundary line.
        const owner = fn(makeForm());
        const text = await owner.text();
        expect(owner.headers.get('content-type')).toBe(
          'multipart/form-data; boundary=' + text.slice(2, text.indexOf('\r\n')),
        );
      });
    });
  }

  test('Response.redirect(), Response.error(), and Response copying preserve null-body and Content-Type', async () => {
    const { Blob, FormData, Response, URLSearchParams } = createEnv();

    for (const response of [Response.redirect('http://a/'), Response.error()]) {
      expect(await response.text()).toBe('');
      expect(response.body).toBeNull();
      expect(response.bodyUsed).toBe(false);
      expect(await response.text()).toBe('');
      expect(() => response.clone()).not.toThrow();
    }

    const urlencoded = 'application/x-www-form-urlencoded;custom=1';
    for (const [makeBody, expectedType] of [
      [() => new Blob(['a=1'], { type: urlencoded }), urlencoded],
      [() => new URLSearchParams('a=1'), 'application/x-www-form-urlencoded;charset=UTF-8'],
      [
        () => {
          const f = new FormData();
          f.append('a', '1');
          return f;
        },
        expect.stringMatching(/^multipart\/form-data; boundary=./),
      ],
    ] as const) {
      expect(new Response('x', new Response(makeBody())).headers.get('content-type')).toEqual(expectedType);
      expect(new Response(null, new Response(makeBody())).headers.get('content-type')).toEqual(expectedType);
    }
  });

  test('WebIDL async body/blob methods return rejected Promises (never throw synchronously) on invalid receiver', async () => {
    const { Blob, Request, Response } = createEnv();

    for (const Ctor of [Request, Response]) {
      for (const method of ['text', 'json', 'arrayBuffer', 'bytes', 'blob', 'formData']) {
        const promise = Ctor.prototype[method].call({});
        expect(promise).toBeInstanceOf(Promise);
        await expect(promise).rejects.toThrow(TypeError);
      }
    }

    for (const method of ['text', 'arrayBuffer', 'bytes']) {
      const promise = Blob.prototype[method].call({});
      expect(promise).toBeInstanceOf(Promise);
      await expect(promise).rejects.toThrow(TypeError);
    }
  });
});

// ---------------------------------------------------------------------------
// 10. FormData.test.ts & FormData-multipart-serialization.test.ts
// ---------------------------------------------------------------------------

describe('Bun FormData.test.ts & FormData-multipart-serialization.test.ts', () => {
  test('reading a file entry preserves File identity and creates stable File wrapper for Blob / rename', async () => {
    const { Blob, File, FormData } = createEnv();

    const file = new File(['a'], 'a.txt');
    const form = new FormData();
    form.append('appended', file);
    form.set('set', file);
    expect(form.get('appended')).toBe(file);
    expect(form.get('set')).toBe(file);
    expect(form.getAll('appended')).toEqual([file]);
    expect(form.getAll('appended')[0]).toBe(file);
    expect([...form.values()].every((v) => v === file)).toBe(true);
    expect([...form.entries()].every(([, v]) => v === file)).toBe(true);
    const seen: unknown[] = [];
    form.forEach((v: unknown) => seen.push(v));
    expect(seen.every((v) => v === file)).toBe(true);

    const blob = new Blob(['a']);
    const form2 = new FormData();
    form2.append('blob', blob);
    const entry = form2.get('blob');
    expect(entry).toBeInstanceOf(File);
    expect(entry).not.toBe(blob);
    expect(entry.name).toBe('blob');
    expect(form2.get('blob')).toBe(entry);
    expect(form2.getAll('blob')[0]).toBe(entry);

    const file2 = new File(['a'], 'a.txt', { type: 'text/plain' });
    form2.append('renamed', file2, 'other.txt');
    const renamed = form2.get('renamed');
    expect(renamed).not.toBe(file2);
    expect(form2.get('renamed')).toBe(renamed);
    expect([renamed.name, renamed.type, await renamed.text()]).toEqual(['other.txt', 'text/plain', 'a']);
    expect(file2.name).toBe('a.txt');
  });

  test('raw multipart fixtures parse and roundtrip through both Response and Request', async () => {
    const { Blob, FormData, Request, Response } = createEnv();
    const fixtures = [
      {
        name: 'simple',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n',
        expected: { foo: 'bar' },
      },
      {
        name: 'simple with trailing CRLF',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n\r\n',
        expected: { foo: 'bar' },
      },
      {
        name: 'simple with trailing CRLF and extra CRLF',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo--\r\n\r\n\r\n',
        expected: { foo: 'bar' },
      },
      {
        name: 'advanced',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="baz"\r\n\r\nqux\r\n--foo--\r\n',
        expected: { foo: 'bar', baz: 'qux' },
      },
      {
        name: 'advanced with multiple values',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n',
        expected: { foo: ['bar', 'baz'] },
      },
      {
        name: 'advanced with multiple values and trailing CRLF',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
        expected: { foo: ['bar', 'baz'] },
      },
      {
        name: 'extremely advanced',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n--foo\r\nContent-Disposition: form-data; name="baz"\r\n\r\nqux\r\n--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbaz\r\n--foo--\r\n',
        expected: { foo: ['bar', 'baz'], baz: 'qux' },
      },
      {
        name: 'with name and filename',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n',
        expected: { foo: new Blob(['baz']) },
      },
      {
        name: 'with name and filename and trailing CRLF',
        body: '--foo\r\nContent-Disposition: form-data; name="foo"; filename="bar"\r\n\r\nbaz\r\n--foo--\r\n\r\n',
        expected: { foo: new Blob(['baz']) },
      },
    ];
    const headers = { 'Content-Type': 'multipart/form-data; boundary=foo' };

    for (const { body, expected: expectedMap } of fixtures) {
      for (const Ctor of [Response, Request]) {
        const owner =
          Ctor === Response
            ? new Response(body, { headers })
            : new Request('http://hello.com', { method: 'POST', headers, body });
        const fd = await owner.formData();
        expect(fd).toBeInstanceOf(FormData);

        const actual: Record<string, any> = {};
        const expected: Record<string, any> = { ...expectedMap };
        for (const key of fd.keys()) {
          const vals = fd.getAll(key);
          if (vals.length > 1) {
            actual[key] = vals;
          } else if (vals[0] instanceof Blob) {
            expect(expected[key]).toBeInstanceOf(Blob);
            actual[key] = await vals[0].text();
            expected[key] = await expected[key].text();
          } else {
            actual[key] = vals[0];
          }
        }
        expect(actual).toEqual(expected);

        // Roundtrip through new Response(fd).formData()
        const roundtripped = await new Response(fd).formData();
        expect([...roundtripped.keys()]).toEqual([...fd.keys()]);
        for (const key of fd.keys()) {
          const aVals = fd.getAll(key);
          const bVals = roundtripped.getAll(key);
          for (let i = 0; i < aVals.length; i++) {
            if (aVals[i] instanceof Blob) {
              expect(bVals[i]).toBeInstanceOf(Blob);
              expect(await aVals[i].text()).toBe(await bVals[i].text());
            } else {
              expect(aVals[i]).toBe(bVals[i]);
            }
          }
        }
      }
    }
  });

  test('multipart Content-Disposition preserves literal backslashes and rejects backslash-escaped quotes', async () => {
    const { File, Response } = createEnv();

    const winPathBody = [
      '--B',
      'Content-Disposition: form-data; name="f"; filename="C:\\b.png\\a.html"',
      'Content-Type: text/html',
      '',
      '<p>ok</p>',
      '--B--',
      '',
    ].join('\r\n');
    const fd = await new Response(winPathBody, {
      headers: { 'Content-Type': 'multipart/form-data; boundary=B' },
    }).formData();
    const f = fd.get('f');
    expect(f).toBeInstanceOf(File);
    expect(f.name).toBe('C:\\b.png\\a.html');
    expect(f.type).toBe('text/html');

    // Backslash does not escape quote in multipart Content-Disposition (RFC 7578 uses %22).
    const badQuote = ['--B', 'Content-Disposition: form-data; name="f"; filename="a\\"b"', '', 'hi', '--B--', ''].join(
      '\r\n',
    );
    await expect(
      new Response(badQuote, { headers: { 'Content-Type': 'multipart/form-data; boundary=B' } }).formData(),
    ).rejects.toThrow(TypeError);
  });

  test('multipart part Content-Type before or after Content-Disposition, case normalization, empty, and control char drop', async () => {
    const { File, Response } = createEnv();

    for (const order of ['after', 'before'] as const) {
      for (const [filename, declared, expectedType] of [
        ['banner', 'image/webp', 'image/webp'],
        ['a.txt', 'text/plain', 'text/plain'],
        ['a.html', 'Text/HTML; Charset=X', 'text/html; charset=x'],
        ['a.xml', 'application/atom+xml; a=b', 'application/atom+xml; a=b'],
        ['a.webm', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp8,opus'],
        ['blob', '', ''],
        ['evil.bin', 'image/png\nX-Injected-Header: injected-value', ''],
      ] as const) {
        const lines = [
          `Content-Disposition: form-data; name="file"; filename="${filename}"`,
          'X-Other: 1',
          `Content-Type: ${declared}`,
        ];
        if (order === 'before') lines.reverse();
        const fd = await new Response(`--b\r\n${lines.join('\r\n')}\r\n\r\ncontent\r\n--b--\r\n`, {
          headers: { 'Content-Type': 'multipart/form-data; boundary=b' },
        }).formData();
        const file = fd.get('file');
        expect(file).toBeInstanceOf(File);
        expect(file.name).toBe(filename);
        expect(file.type).toBe(expectedType);
        expect(await file.text()).toBe('content');
      }
    }
  });

  test('multipart serialization normalizes newlines in large 4 KiB+ string values', async () => {
    const { FormData, Response } = createEnv();
    const run = 'a'.repeat(4096);
    const formData = new FormData();
    formData.append('big', `${run}\r${run}\n${run}\r\n${run}`);

    const response = new Response(formData);
    const ct = response.headers.get('Content-Type')!;
    const boundary = ct.slice(ct.indexOf('boundary=') + 'boundary='.length);
    expect(await response.text()).toBe(
      `--${boundary}\r\nContent-Disposition: form-data; name="big"\r\n\r\n` +
        `${run}\r\n${run}\r\n${run}\r\n${run}\r\n` +
        `--${boundary}--\r\n`,
    );
  });

  test('FormData.getAll() runs no setter on Array.prototype', () => {
    const { FormData } = createEnv();
    const form = new FormData();
    for (const value of ['1', '2', '3']) form.append('a', value);

    Object.defineProperty(Array.prototype, 2, {
      set() {
        throw new Error('Array.prototype[2] setter called');
      },
      configurable: true,
    });
    let result: unknown;
    try {
      result = form.getAll('a');
    } finally {
      delete (Array.prototype as any)[2];
    }
    expect(result).toEqual(['1', '2', '3']);
  });

  test('FormData USVString conversion of lone surrogates and valid surrogate pairs', async () => {
    const { Blob, File, FormData } = createEnv();
    const loneHigh = 'a\uD800b';
    const loneLow = 'a\uDC00b';
    const replaced = 'a\uFFFDb';

    const fd = new FormData();
    fd.append(loneHigh, '1');
    fd.append(loneHigh, '2');
    expect([...fd.keys()]).toEqual([replaced, replaced]);
    expect(fd.has(loneHigh)).toBe(true);
    expect(fd.get(loneHigh)).toBe('1');
    expect(fd.getAll(loneHigh)).toEqual(['1', '2']);
    expect(fd.get(replaced)).toBe('1');
    expect(fd.getAll(replaced)).toEqual(['1', '2']);

    const fd2 = new FormData();
    fd2.append(loneLow, 'low');
    expect(fd2.get(loneLow)).toBe('low');
    expect(fd2.get(loneHigh)).toBe('low');

    // Blob with lone surrogate filename argument and File with lone surrogate name.
    const fd3 = new FormData();
    fd3.append(loneHigh, new Blob(['bar']), 'mynameis.txt');
    const entry = fd3.get(loneHigh);
    expect(entry).toBeInstanceOf(File);
    expect(entry.name).toBe('mynameis.txt');
    expect(await entry.text()).toBe('bar');

    fd3.set('lone-fn', new Blob(['x']), '\uD800');
    expect(fd3.get('lone-fn').name).toBe('\uFFFD');

    // Valid surrogate pairs stay untouched.
    const fd4 = new FormData();
    fd4.append('\u{1F600}', 'emoji');
    expect(fd4.get('\u{1F600}')).toBe('emoji');
    expect(fd4.getAll('\u{1F600}')).toEqual(['emoji']);
    expect(fd4.get('\uFFFD')).toBeNull();
  });

  test('FormData Content-Type header propagation on Request and Request subclass', async () => {
    const { Blob, FormData, Request } = createEnv();

    class CustomRequest extends Request {
      constructor(input: any, init?: any) {
        super(input, init);
      }
    }

    const fd = new FormData();
    fd.append('key', 'value');
    fd.append('foo', new Blob(['bar']));

    const req = new Request('https://example.com/api/endpoint', { method: 'POST', body: fd });
    expect(req.headers.get('Content-Type')?.startsWith('multipart/form-data; boundary=')).toBe(true);

    const subReq = new CustomRequest('https://example.com/api/endpoint', { method: 'POST', body: fd });
    expect(subReq.headers.get('Content-Type')?.startsWith('multipart/form-data; boundary=')).toBe(true);
    const subBlob = await subReq.blob();
    expect(subBlob.type.startsWith('multipart/form-data; boundary=')).toBe(true);
    const reparsed = await new Request('https://example.com/api', { method: 'POST', body: subBlob }).formData();
    expect(reparsed.get('key')).toBe('value');
    expect(reparsed.get('foo').size).toBe(3);
  });

  test('URLSearchParams and FileReader with SharedArrayBuffer-backed Blob', async () => {
    const { Blob, FileReader, FormData, Response, TextDecoder, URLSearchParams } = createEnv();

    const sp = new URLSearchParams('foo=bar&baz=qux');
    const res = new Response(sp);
    expect(res.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded;charset=UTF-8');
    const fd = await res.formData();
    expect(fd).toBeInstanceOf(FormData);
    expect(fd.get('foo')).toBe('bar');
    expect(fd.get('baz')).toBe('qux');

    if (typeof SharedArrayBuffer === 'function') {
      const sab = new SharedArrayBuffer(4);
      new Uint8Array(sab).set([0x41, 0x42, 0x43, 0x44]);
      expect(new TextDecoder().decode(sab)).toBe('ABCD');
      const sabBlob = new Blob([sab], { type: 'text/plain' });
      const reader = new FileReader();
      const text = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsText(sabBlob);
      });
      expect(text).toBe('ABCD');
    }
  });
});
