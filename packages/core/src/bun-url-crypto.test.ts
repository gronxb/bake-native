// Ported Node-in-Bun & Bun WPT conformance tests for URL, URLSearchParams, WebCrypto, and WebSocket.
// Every test exercises BakeNative's own implementations installed onto fresh mock globals, never Node built-ins.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { MAX_RANDOM_BYTES, installWebCrypto } from './web-crypto.js';
import { blobBytes, installWebFetch } from './web-fetch.js';
import { installWebSocket } from './web-socket.js';
import { BakeURL, BakeURLSearchParams, installWebUrl } from './web-url.js';

function freshUrlGlobal() {
  const g: any = {};
  installWebUrl(g, { force: true });
  return g as { URL: typeof BakeURL; URLSearchParams: typeof BakeURLSearchParams };
}

function freshCryptoGlobal(words = (n: number) => [...new Uint32Array(randomBytes(n * 4).buffer)]) {
  const calls: number[] = [];
  const g: any = {
    __bakeRandomWords: (n: number) => {
      calls.push(n);
      return words(n);
    },
  };
  installWebCrypto(g);
  return { g, calls };
}

function freshWebSocketGlobal() {
  const calls: any[] = [];
  const g: any = {
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    __bnHostListeners: {},
    __bn: {
      invokeModule(name: string, method: string, args: any[]) {
        calls.push([name, method, args]);
        return true;
      },
    },
  };
  installWebUrl(g, { force: true });
  installWebFetch(g, null);
  installWebSocket(g, blobBytes);
  const emit = (id: number, type: string, data?: any, code?: number, reason?: string) =>
    g.__bnHostListeners.WebSocket[0]({ id, type, data, code, reason });
  return { g, calls, emit };
}

// ------------------------------------------------------------------ test-whatwg-url-custom-global.js

describe('test-whatwg-url-custom-global', () => {
  test('global descriptors for URL and URLSearchParams match WebIDL', () => {
    const g = freshUrlGlobal();
    assert.deepStrictEqual(Object.getOwnPropertyDescriptor(g, 'URL'), {
      value: g.URL,
      writable: true,
      configurable: true,
      enumerable: false,
    });
    assert.deepStrictEqual(Object.getOwnPropertyDescriptor(g, 'URLSearchParams'), {
      value: g.URLSearchParams,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  });
});

// ------------------------------------------------------------------ test-whatwg-url-canparse.js

describe('test-whatwg-url-canparse', () => {
  const { URL } = freshUrlGlobal();

  test('requires at least one argument and handles single-arg & base-arg overloads', () => {
    assert.throws(() => (URL as any).canParse(), TypeError);
    assert.throws(() => (URL as any).parse(), TypeError);

    assert.strictEqual(URL.canParse('https://example.org'), true);
    const runFastPaths = () => {
      assert.strictEqual(URL.canParse('https://www.example.com/path/?query=param#hash'), true);
      assert.strictEqual(URL.canParse('/', 'http://n'), true);
      assert.strictEqual(URL.parse('/', 'http://n')?.href, 'http://n/');
    };
    runFastPaths();
    runFastPaths();
  });

  test('propagates WebIDL ToUSVString errors from Symbol and throwing toString instead of swallowing them', () => {
    const sym = Symbol('x');
    const throwing = {
      toString() {
        throw new Error('boom');
      },
    };
    for (const fn of ['canParse', 'parse'] as const) {
      assert.throws(() => (URL as any)[fn](sym), TypeError);
      assert.throws(() => (URL as any)[fn](throwing), /^Error: boom$/);
      assert.throws(() => (URL as any)[fn]('https://example.com', sym), TypeError);
      assert.throws(() => (URL as any)[fn]('https://example.com', throwing), /^Error: boom$/);
    }
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-parsing.js

describe('test-whatwg-url-custom-parsing', () => {
  const { URL } = freshUrlGlobal();

  test('rejects invalid inputs, non-string types, and invalid bases (including about:blank against invalid base)', () => {
    const typeFailures: { input: any; base?: any }[] = [
      { input: '' },
      { input: 'test' },
      { input: undefined },
      { input: 0 },
      { input: true },
      { input: false },
      { input: null },
      { input: new Date() },
      { input: new RegExp('') },
      { input: 'test', base: null },
      { input: 'http://nodejs.org', base: null },
      { input: () => {} },
    ];

    const invalidInputs = [
      'http://example .org',
      'http://[1:2:3:4:5:6:7:8:9]/',
      'http://::1/',
      'http://256.0.0.1/',
      'http://1.2.3.4.5/',
      'http://example.com:65536/',
      'http://example.com:-1/',
      'http://example.com:abc/',
      'http://GOO\u00a0\u3000goo.com',
      'http://a.b.c.xn--pokxncvks',
      'http://10.0.0.xn--pokxncvks',
      'http://a.b.c.XN--pokxncvks',
      'http://a.b.c.Xn--pokxncvks',
      'http://10.0.0.XN--pokxncvks',
      'http://10.0.0.xN--pokxncvks',
      'http://\uff05\uff14\uff11.com',
      'http://%ef%bc%85%ef%bc%94%ef%bc%91.com',
      'http://\uff05\uff10\uff10.com',
      'http://%ef%bc%85%ef%bc%90%ef%bc%90.com',
      'https:///',
      'http://user@',
      'file://user:pass@host/path',
      'file://host:80/path',
    ];

    const aboutBlankFailures = invalidInputs.map((base) => ({ input: 'about:blank', base }));
    const allFailures = [...typeFailures, ...invalidInputs.map((input) => ({ input })), ...aboutBlankFailures];

    for (const item of allFailures) {
      assert.throws(
        () => ('base' in item ? new URL(item.input, item.base) : new URL(item.input)),
        (err: any) => err instanceof TypeError && err.code === 'ERR_INVALID_URL',
        JSON.stringify(item),
      );
      assert.strictEqual(
        'base' in item ? URL.canParse(item.input, item.base) : URL.canParse(item.input),
        false,
        JSON.stringify(item),
      );
    }

    assert.throws(() => new (URL as any)(), TypeError);
  });

  test('url-tests-additional.js: surrogate pairs and unpaired surrogates in URL pathname', () => {
    const additionalTests = [
      { url: 'https://github.com/nodejs/\uD83D\uDE00node', protocol: 'https:', pathname: '/nodejs/%F0%9F%98%80node' },
      { url: 'https://github.com/nodejs/\uD83D', protocol: 'https:', pathname: '/nodejs/%EF%BF%BD' },
      { url: 'https://github.com/nodejs/\uD83Dnode', protocol: 'https:', pathname: '/nodejs/%EF%BF%BDnode' },
      { url: 'https://github.com/nodejs/\uDE00', protocol: 'https:', pathname: '/nodejs/%EF%BF%BD' },
      { url: 'https://github.com/nodejs/\uDE00node', protocol: 'https:', pathname: '/nodejs/%EF%BF%BDnode' },
    ];
    for (const tc of additionalTests) {
      const url = new URL(tc.url);
      assert.strictEqual(url.protocol, tc.protocol);
      assert.strictEqual(url.pathname, tc.pathname);
    }
  });

  test('URL subclass toString() override is respected by WebIDL ToUSVString while href override is not', () => {
    class SubToString extends URL {
      toString() {
        return 'https://override.example/';
      }
    }
    class SubHref extends URL {
      get href() {
        return 'https://href-override.example/';
      }
    }
    assert.strictEqual(new URL(new SubToString('https://orig.example/') as any).href, 'https://override.example/');
    assert.strictEqual(new URL(new SubHref('https://orig.example/') as any).href, 'https://orig.example/');
    assert.strictEqual(
      new URL('/x', new SubToString('https://orig.example/') as any).href,
      'https://override.example/x',
    );
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-properties.js

describe('test-whatwg-url-custom-properties', () => {
  const { URL } = freshUrlGlobal();

  test('enumerable properties, writability, delete semantics, readonly attributes, and special origins', () => {
    const url = new URL('http://user:pass@foo.bar.com:21/aaa/zzz?l=24#test');
    const oldParams = url.searchParams;

    const props: string[] = [];
    for (const prop in url) {
      props.push(prop);
    }
    const expected = [
      'toString',
      'href',
      'origin',
      'protocol',
      'username',
      'password',
      'host',
      'hostname',
      'port',
      'pathname',
      'search',
      'searchParams',
      'hash',
      'toJSON',
    ].sort();
    assert.deepStrictEqual(props.sort(), expected);

    // href is writable and stringifier
    assert.strictEqual(url.toString(), url.href);
    url.href = 'http://user:pass@foo.bar.com:21/aaa/zzz?l=25#test';
    assert.strictEqual(url.href, 'http://user:pass@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(url.toString(), url.href);
    assert.strictEqual(delete (url as any).href, true);
    assert.strictEqual(url.href, 'http://user:pass@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(url.searchParams, oldParams);

    // origin is readonly
    assert.throws(() => {
      (url as any).origin = 'http://foo.bar.com:22';
    }, TypeError);
    assert.strictEqual(url.origin, 'http://foo.bar.com:21');
    assert.strictEqual(url.toString(), 'http://user:pass@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).origin, true);
    assert.strictEqual(url.origin, 'http://foo.bar.com:21');

    // writable attributes
    url.protocol = 'https:';
    assert.strictEqual(url.protocol, 'https:');
    assert.strictEqual(url.toString(), 'https://user:pass@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).protocol, true);
    assert.strictEqual(url.protocol, 'https:');

    url.username = 'user2';
    assert.strictEqual(url.username, 'user2');
    assert.strictEqual(url.toString(), 'https://user2:pass@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).username, true);
    assert.strictEqual(url.username, 'user2');

    url.password = 'pass2';
    assert.strictEqual(url.password, 'pass2');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.com:21/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).password, true);
    assert.strictEqual(url.password, 'pass2');

    url.host = 'foo.bar.net:22';
    assert.strictEqual(url.host, 'foo.bar.net:22');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.net:22/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).host, true);
    assert.strictEqual(url.host, 'foo.bar.net:22');

    url.hostname = 'foo.bar.org';
    assert.strictEqual(url.hostname, 'foo.bar.org');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:22/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).hostname, true);
    assert.strictEqual(url.hostname, 'foo.bar.org');

    url.port = '23';
    assert.strictEqual(url.port, '23');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:23/aaa/zzz?l=25#test');
    assert.strictEqual(delete (url as any).port, true);
    assert.strictEqual(url.port, '23');

    url.pathname = '/aaa/bbb';
    assert.strictEqual(url.pathname, '/aaa/bbb');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:23/aaa/bbb?l=25#test');
    assert.strictEqual(delete (url as any).pathname, true);
    assert.strictEqual(url.pathname, '/aaa/bbb');

    url.search = '?k=99';
    assert.strictEqual(url.search, '?k=99');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:23/aaa/bbb?k=99#test');
    assert.strictEqual(delete (url as any).search, true);
    assert.strictEqual(url.search, '?k=99');

    url.hash = '#abcd';
    assert.strictEqual(url.hash, '#abcd');
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:23/aaa/bbb?k=99#abcd');
    assert.strictEqual(delete (url as any).hash, true);
    assert.strictEqual(url.hash, '#abcd');

    // searchParams is readonly
    assert.throws(() => {
      (url as any).searchParams = '?k=88';
    }, TypeError);
    assert.strictEqual(url.searchParams, oldParams);
    assert.strictEqual(url.toString(), 'https://user2:pass2@foo.bar.org:23/aaa/bbb?k=99#abcd');
    assert.strictEqual(delete (url as any).searchParams, true);
    assert.strictEqual(url.searchParams, oldParams);

    // special origins
    for (const tc of [
      { expected: 'https://whatwg.org', url: 'blob:https://whatwg.org/d0360e2f-caee-469f-9a2f-87d5b0456f6f' },
      { expected: 'ftp://example.org', url: 'ftp://example.org/foo' },
      { expected: 'http://example.org', url: 'http://example.org/foo' },
      { expected: 'https://example.org', url: 'https://example.org/foo' },
      { expected: 'ws://example.org', url: 'ws://example.org/foo' },
      { expected: 'wss://example.org', url: 'wss://example.org/foo' },
      { expected: 'null', url: 'gopher://gopher.quux.org/1/' },
      { expected: 'null', url: 'file:///tmp/mock/path' },
      { expected: 'null', url: 'npm://nodejs/rules' },
    ]) {
      assert.strictEqual(new URL(tc.url).origin, tc.expected);
    }
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-setters.js

describe('test-whatwg-url-custom-setters', () => {
  const { URL } = freshUrlGlobal();

  test('url-setter-tests-additional.js: surrogate pairs and unpaired surrogates on all setters', () => {
    const additionalTestCases: Record<string, { href: string; new_value: string; expected: Record<string, string> }[]> =
      {
        username: [
          {
            href: 'https://github.com/',
            new_value: '\uD83D\uDE00',
            expected: { href: 'https://%F0%9F%98%80@github.com/', username: '%F0%9F%98%80' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83D',
            expected: { href: 'https://%EF%BF%BD@github.com/', username: '%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83Dnode',
            expected: { href: 'https://%EF%BF%BDnode@github.com/', username: '%EF%BF%BDnode' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00',
            expected: { href: 'https://%EF%BF%BD@github.com/', username: '%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00node',
            expected: { href: 'https://%EF%BF%BDnode@github.com/', username: '%EF%BF%BDnode' },
          },
        ],
        password: [
          {
            href: 'https://github.com/',
            new_value: '\uD83D\uDE00',
            expected: { href: 'https://:%F0%9F%98%80@github.com/', password: '%F0%9F%98%80' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83D',
            expected: { href: 'https://:%EF%BF%BD@github.com/', password: '%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83Dnode',
            expected: { href: 'https://:%EF%BF%BDnode@github.com/', password: '%EF%BF%BDnode' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00',
            expected: { href: 'https://:%EF%BF%BD@github.com/', password: '%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00node',
            expected: { href: 'https://:%EF%BF%BDnode@github.com/', password: '%EF%BF%BDnode' },
          },
        ],
        pathname: [
          {
            href: 'https://github.com/',
            new_value: '/\uD83D\uDE00',
            expected: { href: 'https://github.com/%F0%9F%98%80', pathname: '/%F0%9F%98%80' },
          },
          {
            href: 'https://github.com/',
            new_value: '/\uD83D',
            expected: { href: 'https://github.com/%EF%BF%BD', pathname: '/%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '/\uD83Dnode',
            expected: { href: 'https://github.com/%EF%BF%BDnode', pathname: '/%EF%BF%BDnode' },
          },
          {
            href: 'https://github.com/',
            new_value: '/\uDE00',
            expected: { href: 'https://github.com/%EF%BF%BD', pathname: '/%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '/\uDE00node',
            expected: { href: 'https://github.com/%EF%BF%BDnode', pathname: '/%EF%BF%BDnode' },
          },
        ],
        search: [
          {
            href: 'https://github.com/',
            new_value: '\uD83D\uDE00',
            expected: { href: 'https://github.com/?%F0%9F%98%80', search: '?%F0%9F%98%80' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83D',
            expected: { href: 'https://github.com/?%EF%BF%BD', search: '?%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83Dnode',
            expected: { href: 'https://github.com/?%EF%BF%BDnode', search: '?%EF%BF%BDnode' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00',
            expected: { href: 'https://github.com/?%EF%BF%BD', search: '?%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00node',
            expected: { href: 'https://github.com/?%EF%BF%BDnode', search: '?%EF%BF%BDnode' },
          },
        ],
        hash: [
          {
            href: 'https://github.com/',
            new_value: '\uD83D\uDE00',
            expected: { href: 'https://github.com/#%F0%9F%98%80', hash: '#%F0%9F%98%80' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83D',
            expected: { href: 'https://github.com/#%EF%BF%BD', hash: '#%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uD83Dnode',
            expected: { href: 'https://github.com/#%EF%BF%BDnode', hash: '#%EF%BF%BDnode' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00',
            expected: { href: 'https://github.com/#%EF%BF%BD', hash: '#%EF%BF%BD' },
          },
          {
            href: 'https://github.com/',
            new_value: '\uDE00node',
            expected: { href: 'https://github.com/#%EF%BF%BDnode', hash: '#%EF%BF%BDnode' },
          },
        ],
      };

    for (const [attr, cases] of Object.entries(additionalTestCases)) {
      for (const tc of cases) {
        const url = new URL(tc.href);
        (url as any)[attr] = tc.new_value;
        for (const [k, v] of Object.entries(tc.expected)) {
          assert.strictEqual((url as any)[k], v);
        }
      }
    }
  });

  test('every URL setter converts USVString via toString before mutating or early-returning', () => {
    const obj = {
      toString() {
        throw new Error('toString');
      },
      valueOf() {
        throw new Error('valueOf');
      },
    };
    const sym = Symbol();

    for (const initial of ['http://example.com/keep/path', 'mailto:user@example.com', 'file:///keep/path']) {
      const url = new URL(initial);
      const props = Object.getOwnPropertyDescriptors(Object.getPrototypeOf(url));
      for (const [name, { set }] of Object.entries(props)) {
        if (!set) continue;
        assert.throws(() => ((url as any)[name] = obj), /^Error: toString$/, `${initial}.${name} = obj`);
        assert.throws(() => ((url as any)[name] = sym), TypeError, `${initial}.${name} = Symbol()`);
        // Failing ToUSVString must not wipe pathname or any other component
        assert.strictEqual(url.href, initial);
      }
    }
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-href-side-effect.js

describe('test-whatwg-url-custom-href-side-effect', () => {
  const { URL } = freshUrlGlobal();

  test('failed href setter leaves URL instance untouched', () => {
    const ref = new URL('http://example.com/path');
    const url = new URL('http://example.com/path');
    assert.throws(() => {
      url.href = '';
    }, TypeError);
    assert.deepStrictEqual(url, ref);
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-tostringtag.js

describe('test-whatwg-url-custom-tostringtag', () => {
  const { URL } = freshUrlGlobal();

  test('Symbol.toStringTag on URL, URLSearchParams, URLSearchParams Iterator, and their prototypes', () => {
    const toString = Object.prototype.toString;
    const url = new URL('http://example.org');
    const sp = url.searchParams;
    const entriesIter = sp.entries();
    const keysIter = sp.keys();
    const valuesIter = sp.values();

    const cases: [any, string][] = [
      [url, 'URL'],
      [sp, 'URLSearchParams'],
      [entriesIter, 'URLSearchParams Iterator'],
      [keysIter, 'URLSearchParams Iterator'],
      [valuesIter, 'URLSearchParams Iterator'],
      [Object.getPrototypeOf(url), 'URL'],
      [Object.getPrototypeOf(sp), 'URLSearchParams'],
      [Object.getPrototypeOf(entriesIter), 'URLSearchParams Iterator'],
    ];

    for (const [obj, expected] of cases) {
      assert.strictEqual(obj[Symbol.toStringTag], expected);
      assert.strictEqual(toString.call(obj), `[object ${expected}]`);
    }
    // entries/keys/values share the same iterator prototype
    assert.strictEqual(Object.getPrototypeOf(entriesIter), Object.getPrototypeOf(keysIter));
    assert.strictEqual(Object.getPrototypeOf(entriesIter), Object.getPrototypeOf(valuesIter));
  });
});

// ------------------------------------------------------------------ test-whatwg-url-invalidthis.js

describe('test-whatwg-url-invalidthis', () => {
  const { URL } = freshUrlGlobal();

  test('all URL.prototype methods, getters, and setters reject non-URL receivers with TypeError', () => {
    for (const method of ['toString', 'toJSON'] as const) {
      assert.throws(() => Reflect.apply(URL.prototype[method], {}, []), TypeError);
      assert.throws(() => Reflect.apply(URL.prototype[method], { href: 'http://spoofed/' }, []), TypeError);
      assert.throws(() => Reflect.apply(URL.prototype[method], undefined, []), TypeError);
    }

    for (const prop of [
      'href',
      'search',
      'protocol',
      'username',
      'password',
      'host',
      'hostname',
      'port',
      'pathname',
      'hash',
    ]) {
      assert.throws(() => Reflect.get(URL.prototype, prop, {}), TypeError, `get ${prop}`);
      assert.throws(() => Reflect.set(URL.prototype, prop, null, {}), TypeError, `set ${prop}`);
    }

    for (const prop of ['origin', 'searchParams']) {
      assert.throws(() => Reflect.get(URL.prototype, prop, {}), TypeError, `get ${prop}`);
    }
  });
});

// ------------------------------------------------------------------ test-whatwg-url-override-hostname.js

describe('test-whatwg-url-override-hostname', () => {
  const { URL } = freshUrlGlobal();

  test('overriding hostname getter on URL subclass does not affect href, toString, toJSON, host, or origin', () => {
    class CustomURL extends URL {
      get hostname() {
        return 'bar.com';
      }
    }
    const url = new CustomURL('http://foo.com/');
    assert.strictEqual(url.href, 'http://foo.com/');
    assert.strictEqual(url.toString(), 'http://foo.com/');
    assert.strictEqual(url.toJSON(), 'http://foo.com/');
    assert.strictEqual(url.hash, '');
    assert.strictEqual(url.host, 'foo.com');
    assert.strictEqual(url.hostname, 'bar.com');
    assert.strictEqual(url.origin, 'http://foo.com');
    assert.strictEqual(url.password, '');
    assert.strictEqual(url.protocol, 'http:');
    assert.strictEqual(url.username, '');
    assert.strictEqual(url.search, '');
    assert.strictEqual(url.searchParams.toString(), '');
  });
});

// ------------------------------------------------------------------ test-whatwg-url-custom-searchparams*.js (all 13 files)

describe('test-whatwg-url-custom-searchparams (all 13 Node-in-Bun suites)', () => {
  const { URL, URLSearchParams } = freshUrlGlobal();

  test('test-whatwg-url-custom-searchparams: full lifecycle, URL sync, forEach, and all 42 fixture cases', () => {
    const serialized =
      'a=a&a=1&a=true&a=undefined&a=null&a=%EF%BF%BD' +
      '&a=%EF%BF%BD&a=%F0%9F%98%80&a=%EF%BF%BD%EF%BF%BD' +
      '&a=%5Bobject+Object%5D';
    const values: any[] = ['a', 1, true, undefined, null, '\uD83D', '\uDE00', '\uD83D\uDE00', '\uDE00\uD83D', {}];
    const normalizedValues = [
      'a',
      '1',
      'true',
      'undefined',
      'null',
      '\uFFFD',
      '\uFFFD',
      '\uD83D\uDE00',
      '\uFFFD\uFFFD',
      '[object Object]',
    ];

    const m = new URL('http://example.org');
    const ownSymbolsBefore = Object.getOwnPropertySymbols(m);
    const sp = m.searchParams;
    assert.deepStrictEqual(Object.getOwnPropertySymbols(m), ownSymbolsBefore);

    assert(sp);
    assert.strictEqual(sp.toString(), '');
    assert.strictEqual(m.search, '');

    assert(!sp.has('a'));
    values.forEach((i) => sp.set('a', i));
    assert(sp.has('a'));
    assert.strictEqual(sp.get('a'), '[object Object]');
    sp.delete('a');
    assert(!sp.has('a'));

    m.search = '';
    assert.strictEqual(sp.toString(), '');

    values.forEach((i) => sp.append('a', i));
    assert(sp.has('a'));
    assert.strictEqual(sp.getAll('a').length, values.length);
    assert.strictEqual(sp.get('a'), 'a');
    assert.strictEqual(sp.toString(), serialized);
    assert.strictEqual(m.search, `?${serialized}`);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    assert.strictEqual(m.href, `http://example.org/?${serialized}`);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    assert.strictEqual(m.toString(), `http://example.org/?${serialized}`);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    assert.strictEqual(m.toJSON(), `http://example.org/?${serialized}`);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    m.href = 'http://example.org';
    assert.strictEqual(m.href, 'http://example.org/');
    assert.strictEqual(sp.size, 0);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    m.search = '';
    assert.strictEqual(m.href, 'http://example.org/');
    assert.strictEqual(sp.size, 0);

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    m.pathname = '/test';
    assert.strictEqual(m.href, `http://example.org/test?${serialized}`);
    m.pathname = '';

    sp.delete('a');
    values.forEach((i) => sp.append('a', i));
    m.hash = '#test';
    assert.strictEqual(m.href, `http://example.org/?${serialized}#test`);
    m.hash = '';

    assert.strictEqual(sp[Symbol.iterator], sp.entries);

    let n = 0;
    for (const [key, val] of sp) {
      assert.strictEqual(key, 'a');
      assert.strictEqual(val, normalizedValues[n]);
      n++;
    }
    n = 0;
    for (const key of sp.keys()) {
      assert.strictEqual(key, 'a');
      n++;
    }
    n = 0;
    for (const val of sp.values()) {
      assert.strictEqual(val, normalizedValues[n]);
      n++;
    }
    n = 0;
    sp.forEach(function (this: any, val, key, obj) {
      assert.strictEqual(this, undefined);
      assert.strictEqual(key, 'a');
      assert.strictEqual(val, normalizedValues[n]);
      assert.strictEqual(obj, sp);
      n++;
    });
    sp.forEach(function (this: any) {
      assert.strictEqual(this, m);
    }, m);

    assert.throws(() => (sp as any).forEach(), TypeError);
    assert.throws(() => (sp as any).forEach(1), TypeError);

    m.search = '?a=a&b=b';
    assert.strictEqual(sp.toString(), 'a=a&b=b');

    // All 42 cases from fixtures/url-searchparams.js
    const fixtureCases: [string, string, [string, string][]][] = [
      ['', '', []],
      ['foo=918854443121279438895193', 'foo=918854443121279438895193', [['foo', '918854443121279438895193']]],
      ['foo=bar', 'foo=bar', [['foo', 'bar']]],
      [
        'foo=bar&foo=quux',
        'foo=bar&foo=quux',
        [
          ['foo', 'bar'],
          ['foo', 'quux'],
        ],
      ],
      [
        'foo=1&bar=2',
        'foo=1&bar=2',
        [
          ['foo', '1'],
          ['bar', '2'],
        ],
      ],
      [
        "my%20weird%20field=q1!2%22'w%245%267%2Fz8)%3F",
        'my+weird+field=q1%212%22%27w%245%267%2Fz8%29%3F',
        [['my weird field', 'q1!2"\'w$5&7/z8)?']],
      ],
      ['foo%3Dbaz=bar', 'foo%3Dbaz=bar', [['foo=baz', 'bar']]],
      ['foo=baz=bar', 'foo=baz%3Dbar', [['foo', 'baz=bar']]],
      [
        'str=foo&arr=1&somenull&arr=2&undef=&arr=3',
        'str=foo&arr=1&somenull=&arr=2&undef=&arr=3',
        [
          ['str', 'foo'],
          ['arr', '1'],
          ['somenull', ''],
          ['arr', '2'],
          ['undef', ''],
          ['arr', '3'],
        ],
      ],
      [' foo = bar ', '+foo+=+bar+', [[' foo ', ' bar ']]],
      ['foo=%zx', 'foo=%25zx', [['foo', '%zx']]],
      ['foo=%EF%BF%BD', 'foo=%EF%BF%BD', [['foo', '\ufffd']]],
      [
        'foo&bar=baz',
        'foo=&bar=baz',
        [
          ['foo', ''],
          ['bar', 'baz'],
        ],
      ],
      [
        'a=b&c&d=e',
        'a=b&c=&d=e',
        [
          ['a', 'b'],
          ['c', ''],
          ['d', 'e'],
        ],
      ],
      [
        'a=b&c=&d=e',
        'a=b&c=&d=e',
        [
          ['a', 'b'],
          ['c', ''],
          ['d', 'e'],
        ],
      ],
      [
        'a=b&=c&d=e',
        'a=b&=c&d=e',
        [
          ['a', 'b'],
          ['', 'c'],
          ['d', 'e'],
        ],
      ],
      [
        'a=b&=&d=e',
        'a=b&=&d=e',
        [
          ['a', 'b'],
          ['', ''],
          ['d', 'e'],
        ],
      ],
      ['&&foo=bar&&', 'foo=bar', [['foo', 'bar']]],
      ['&', '', []],
      ['&&&&', '', []],
      ['&=&', '=', [['', '']]],
      [
        '&=&=',
        '=&=',
        [
          ['', ''],
          ['', ''],
        ],
      ],
      ['=', '=', [['', '']]],
      ['+', '+=', [[' ', '']]],
      ['+=', '+=', [[' ', '']]],
      ['+&', '+=', [[' ', '']]],
      ['=+', '=+', [['', ' ']]],
      ['+=&', '+=', [[' ', '']]],
      [
        'a&&b',
        'a=&b=',
        [
          ['a', ''],
          ['b', ''],
        ],
      ],
      [
        'a=a&&b=b',
        'a=a&b=b',
        [
          ['a', 'a'],
          ['b', 'b'],
        ],
      ],
      ['&a', 'a=', [['a', '']]],
      ['&=', '=', [['', '']]],
      [
        'a&a&',
        'a=&a=',
        [
          ['a', ''],
          ['a', ''],
        ],
      ],
      [
        'a&a&a&',
        'a=&a=&a=',
        [
          ['a', ''],
          ['a', ''],
          ['a', ''],
        ],
      ],
      [
        'a&a&a&a&',
        'a=&a=&a=&a=',
        [
          ['a', ''],
          ['a', ''],
          ['a', ''],
          ['a', ''],
        ],
      ],
      [
        'a=&a=value&a=',
        'a=&a=value&a=',
        [
          ['a', ''],
          ['a', 'value'],
          ['a', ''],
        ],
      ],
      ['foo%20bar=baz%20quux', 'foo+bar=baz+quux', [['foo bar', 'baz quux']]],
      ['+foo=+bar', '+foo=+bar', [[' foo', ' bar']]],
      ['a+', 'a+=', [['a ', '']]],
      ['=a+', '=a+', [['', 'a ']]],
      ['a+&', 'a+=', [['a ', '']]],
      ['=a+&', '=a+', [['', 'a ']]],
      ['%20+', '++=', [['  ', '']]],
      ['=%20+', '=++', [['', '  ']]],
      ['%20+&', '++=', [['  ', '']]],
      ['=%20+&', '=++', [['', '  ']]],
      [
        'foo=%\u00a9ar&baz=%A\u00a9uux&xyzzy=%\u00a9ud',
        'foo=%25%C2%A9ar&baz=%25A%C2%A9uux&xyzzy=%25%C2%A9ud',
        [
          ['foo', '%\u00a9ar'],
          ['baz', '%A\u00a9uux'],
          ['xyzzy', '%\u00a9ud'],
        ],
      ],
      [
        'a=1&b=2&a=3',
        'a=1&b=2&a=3',
        [
          ['a', '1'],
          ['b', '2'],
          ['a', '3'],
        ],
      ],
      ['?a', '%3Fa=', [['?a', '']]],
    ];

    for (const [input, expected, parsed] of fixtureCases) {
      if (input[0] !== '?') {
        const direct = new URLSearchParams(input);
        assert.strictEqual(String(direct), expected);
        assert.deepStrictEqual(Array.from(direct), parsed);

        m.search = input;
        assert.strictEqual(String(m.searchParams), expected);
        assert.deepStrictEqual(Array.from(m.searchParams), parsed);
      }

      const prefixed = new URLSearchParams(`?${input}`);
      assert.strictEqual(String(prefixed), expected);
      assert.deepStrictEqual(Array.from(prefixed), parsed);

      m.search = `?${input}`;
      assert.strictEqual(String(m.searchParams), expected);
      assert.deepStrictEqual(Array.from(m.searchParams), parsed);
    }
  });

  test('append, set, delete, get, getAll, has, forEach, toString: invalid this, missing args, toString & Symbol errors', () => {
    const params = new URLSearchParams();
    const obj = {
      toString() {
        throw new Error('toString');
      },
      valueOf() {
        throw new Error('valueOf');
      },
    };
    const sym = Symbol();

    // Invalid `this` across all methods
    for (const method of ['append', 'delete', 'forEach', 'get', 'getAll', 'has', 'set', 'sort', 'toString'] as const) {
      assert.throws(() => (params[method] as any).call(undefined), TypeError, `${method}.call(undefined)`);
    }
    assert.throws(() => Reflect.get(URLSearchParams.prototype, 'size', {}), TypeError);

    // Missing args
    for (const method of ['delete', 'get', 'getAll', 'has', 'forEach'] as const) {
      assert.throws(() => (params as any)[method](), TypeError, `${method}()`);
    }
    for (const method of ['append', 'set'] as const) {
      assert.throws(() => (params as any)[method](), TypeError, `${method}()`);
      assert.throws(() => (params as any)[method]('a'), TypeError, `${method}('a')`);
    }

    // Throwing toString & Symbol coercion
    for (const method of ['append', 'set'] as const) {
      assert.throws(() => (params as any)[method](obj, 'b'), /^Error: toString$/);
      assert.throws(() => (params as any)[method]('a', obj), /^Error: toString$/);
      assert.throws(() => (params as any)[method](sym, 'b'), TypeError);
      assert.throws(() => (params as any)[method]('a', sym), TypeError);
    }
    for (const method of ['delete', 'get', 'getAll', 'has'] as const) {
      assert.throws(() => (params as any)[method](obj), /^Error: toString$/);
      assert.throws(() => (params as any)[method](sym), TypeError);
    }
    for (const method of ['delete', 'has'] as const) {
      assert.throws(() => (params as any)[method]('a', obj), /^Error: toString$/);
      assert.throws(() => (params as any)[method]('a', sym), TypeError);
    }
  });

  test('test-whatwg-url-custom-searchparams-delete: emptying searchParams while iterating keys clears URL query', () => {
    const url = new URL('http://domain?var=1&var=2&var=3');
    for (const param of url.searchParams.keys()) {
      url.searchParams.delete(param);
    }
    assert.strictEqual(url.searchParams.toString(), '');
    assert.strictEqual(url.search, '');
    assert.strictEqual(url.href, 'http://domain/');
  });

  test('test-whatwg-url-custom-searchparams-entries/keys/values: iterator protocol and synchronous invalid-this errors', () => {
    const params = new URLSearchParams('a=b&c=d');

    const entries = params.entries();
    assert.strictEqual(typeof entries[Symbol.iterator], 'function');
    assert.strictEqual(entries[Symbol.iterator](), entries);
    assert.deepStrictEqual(entries.next(), { value: ['a', 'b'], done: false });
    assert.deepStrictEqual(entries.next(), { value: ['c', 'd'], done: false });
    assert.deepStrictEqual(entries.next(), { value: undefined, done: true });
    assert.deepStrictEqual(entries.next(), { value: undefined, done: true });
    assert.throws(() => entries.next.call(undefined), TypeError);
    assert.throws(() => params.entries.call(undefined), TypeError);

    const keys = params.keys();
    assert.strictEqual(typeof keys[Symbol.iterator], 'function');
    assert.strictEqual(keys[Symbol.iterator](), keys);
    assert.deepStrictEqual(keys.next(), { value: 'a', done: false });
    assert.deepStrictEqual(keys.next(), { value: 'c', done: false });
    assert.deepStrictEqual(keys.next(), { value: undefined, done: true });
    assert.deepStrictEqual(keys.next(), { value: undefined, done: true });
    assert.throws(() => keys.next.call(undefined), TypeError);
    assert.throws(() => params.keys.call(undefined), TypeError);

    const values = params.values();
    assert.strictEqual(typeof values[Symbol.iterator], 'function');
    assert.strictEqual(values[Symbol.iterator](), values);
    assert.deepStrictEqual(values.next(), { value: 'b', done: false });
    assert.deepStrictEqual(values.next(), { value: 'd', done: false });
    assert.deepStrictEqual(values.next(), { value: undefined, done: true });
    assert.deepStrictEqual(values.next(), { value: undefined, done: true });
    assert.throws(() => values.next.call(undefined), TypeError);
    assert.throws(() => params.values.call(undefined), TypeError);

    // Exhausted iterator stays done even if new params are later appended
    params.append('e', 'f');
    assert.deepStrictEqual(entries.next(), { value: undefined, done: true });
  });

  test('test-whatwg-url-custom-searchparams-sort: large shuffled input and empty-key sort', () => {
    const pairs: [string, string][] = [];
    const expectedLarge: [string, string][] = [];
    for (let i = 10; i < 120; i++) {
      pairs.push([`a${i}`, `v${i}`]);
      expectedLarge.push([`a${i}`, `v${i}`]);
    }
    // Deterministic Fisher-Yates shuffle
    let seed = 1337;
    for (let i = pairs.length - 1; i > 0; i--) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const j = seed % (i + 1);
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    // Sort expected by UTF-16 code unit order
    expectedLarge.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    const tests = [
      { input: pairs.map((p) => p.join('=')).join('&'), output: expectedLarge },
      {
        input: 'z=a&=b&c=d',
        output: [
          ['', 'b'],
          ['c', 'd'],
          ['z', 'a'],
        ],
      },
    ];

    for (const tc of tests) {
      const sp = new URLSearchParams(tc.input);
      sp.sort();
      assert.deepStrictEqual([...sp], tc.output);

      const url = new URL(`?${tc.input}`, 'https://example/');
      url.searchParams.sort();
      assert.deepStrictEqual([...new URLSearchParams(url.search)], tc.output);
    }
  });

  test('test-whatwg-url-custom-searchparams-stringifier: URL search vs form-urlencoded ~ encoding', () => {
    const myUrl = new URL('https://example.org?foo=~bar');
    assert.strictEqual(myUrl.search, '?foo=~bar');
    myUrl.searchParams.sort();
    assert.strictEqual(myUrl.search, '?foo=%7Ebar');
  });
});

// ------------------------------------------------------------------ WPT toascii.json (all 87 cases) & url-wpt-constructor IDNA/NFKC/Bidi/Joiner cases

describe('WPT toascii.json (all 87 cases) & WPT url-constructor IDNA/NFKC/base edge cases', () => {
  const { URL } = freshUrlGlobal();

  const toAsciiCases: [string, string | null][] = [
    ['aa--', 'aa--'],
    ['a\u2020--', 'xn--a---kp0a'],
    ['ab--c', 'ab--c'],
    ['-x', '-x'],
    ['-\u2020', 'xn----xhn'],
    ['-x.xn--zca', '-x.xn--zca'],
    ['-x.\u00df', '-x.xn--zca'],
    ['x-.xn--zca', 'x-.xn--zca'],
    ['x-.\u00df', 'x-.xn--zca'],
    ['x..xn--zca', 'x..xn--zca'],
    ['x..\u00df', 'x..xn--zca'],
    ['xn--a', null],
    ['xn--a.xn--zca', null],
    ['xn--a.\u00df', null],
    ['xn--ls8h=', null],
    ['xn--te\u0161la', null],
    ['xn--zca.xn--zca', 'xn--zca.xn--zca'],
    ['xn--zca.\u00df', 'xn--zca.xn--zca'],
    ['ab--c.xn--zca', 'ab--c.xn--zca'],
    ['ab--c.\u00df', 'ab--c.xn--zca'],
    ['\u200d.example', null],
    ['xn--1ug.example', null],
    ['\u064aa', null],
    ['xn--a-yoc', null],
    ['\u0dc1\u0dca\u200d\u0dbb\u0dd3', 'xn--10cl1a0b660p'],
    ['\u0646\u0627\u0645\u0647\u200c\u0627\u06cc', 'xn--mgba3gch31f060k'],
    ['\ufffd.com', null],
    ['xn--zn7c.com', null],
    [
      'x01234567890123456789012345678901234567890123456789012345678901x',
      'x01234567890123456789012345678901234567890123456789012345678901x',
    ],
    [
      'x01234567890123456789012345678901234567890123456789012345678901\u2020',
      'xn--x01234567890123456789012345678901234567890123456789012345678901-6963b',
    ],
    [
      'x01234567890123456789012345678901234567890123456789012345678901x.xn--zca',
      'x01234567890123456789012345678901234567890123456789012345678901x.xn--zca',
    ],
    [
      'x01234567890123456789012345678901234567890123456789012345678901x.\u00df',
      'x01234567890123456789012345678901234567890123456789012345678901x.xn--zca',
    ],
    [
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.x',
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.x',
    ],
    [
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.xn--zca',
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.xn--zca',
    ],
    [
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.\u00df',
      '01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.01234567890123456789012345678901234567890123456789.0123456789012345678901234567890123456789012345678.xn--zca',
    ],
    ['a\u00adb', 'ab'],
    ['\u2260', 'xn--1ch'],
    ['\u226e', 'xn--gdh'],
    ['\u226f', 'xn--hdh'],
    ['=\u0338', 'xn--1ch'],
    ['<\u0338', 'xn--gdh'],
    ['>\u0338', 'xn--hdh'],
    ['=\u00ad\u0338', 'xn--1ch'],
    ['<\u00ad\u0338', 'xn--gdh'],
    ['>\u00ad\u0338', 'xn--hdh'],
    ['fa\u00df.de', 'xn--fa-hia.de'],
    ['\u03b2\u03cc\u03bb\u03bf\u03c2.com', 'xn--nxasmm1c.com'],
    ['\u0dc1\u0dca\u200d\u0dbb\u0dd3.com', 'xn--10cl1a0b660p.com'],
    ['\u0646\u0627\u0645\u0647\u200c\u0627\u06cc.com', 'xn--mgba3gch31f060k.com'],
    ['www.loo\u0138out.net', 'www.xn--looout-5bb.net'],
    ['\u15ef\u15ef\u15ef.lookout.net', 'xn--1qeaa.lookout.net'],
    ['www.lookout.\u0441\u043e\u043c', 'www.lookout.xn--l1adi'],
    ['www\u2025lookout.net', null],
    ['www.lookout\u2027net', 'www.xn--lookoutnet-406e'],
    ['www.lookout.net\u2a7480', null],
    ['www\u00a0.lookout.net', null],
    ['\u1680lookout.net', null],
    ['\u001flookout.net', null],
    ['look\u06ddout.net', null],
    ['look\u180eout.net', 'lookout.net'],
    ['look\u2060out.net', 'lookout.net'],
    ['look\ufeffout.net', 'lookout.net'],
    ['look\u{1fffe}out.net', null],
    ['look\ufffaout.net', null],
    ['look\u2ff0out.net', null],
    ['look\u0341out.net', 'xn--looout-kp7b.net'],
    ['look\u202eout.net', null],
    ['look\u206bout.net', 'lookout.net'],
    ['look\u{e0001}out.net', null],
    ['look\u{e0020}out.net', null],
    ['look\u05beout.net', null],
    ['B\u00fccher.de', 'xn--bcher-kva.de'],
    ['\u2665.net', 'xn--g6h.net'],
    ['\u0378.net', null],
    ['\u04c0.com', 'xn--s5a.com'],
    ['\u{2f868}.com', 'xn--snl.com'],
    ['\u2183.com', 'xn--r5g.com'],
    ['look\u034fout.net', 'lookout.net'],
    ['gOoGle.com', 'google.com'],
    ['\u09dc.com', 'xn--15b8c.com'],
    ['\u1e9e.com', 'xn--zca.com'],
    ['\u1e9e.foo.com', 'xn--zca.foo.com'],
    ['-foo.bar.com', '-foo.bar.com'],
    ['foo-.bar.com', 'foo-.bar.com'],
    ['ab--cd.com', 'ab--cd.com'],
    ['xn--0.com', null],
    ['foo\u0300.bar.com', 'xn--fo-3ja.bar.com'],
  ];

  test('all 87 WPT toascii.json cases pass via constructor, url.host setter, and url.hostname setter', () => {
    for (const [input, output] of toAsciiCases) {
      if (output !== null) {
        const url = new URL(`https://${input}/x`);
        assert.strictEqual(url.host, output, input);
        assert.strictEqual(url.hostname, output, input);
        assert.strictEqual(url.pathname, '/x', input);
        assert.strictEqual(url.href, `https://${output}/x`, input);
      } else {
        assert.throws(() => new URL(`https://${input}/x`), TypeError, input);
      }

      for (const prop of ['host', 'hostname'] as const) {
        const u = new URL('https://x/x');
        u[prop] = input;
        assert.strictEqual(u[prop], output !== null ? output : 'x', `${input} (${prop})`);
      }
    }
  });

  test('WPT NFKC compatibility mapping (fullwidth ASCII, IPv4, mathematical bold localhost, disallowed compatibility punycode)', () => {
    assert.strictEqual(new URL('http://\uff27\uff4f.com', 'http://other.com/').href, 'http://go.com/');
    assert.strictEqual(
      new URL('http://\uff10\uff38\uff43\uff10\uff0e\uff10\uff12\uff15\uff10\uff0e\uff10\uff11', 'http://other.com/')
        .href,
      'http://192.168.0.1/',
    );
    assert.strictEqual(
      new URL('file://loC\u{1d400}\u{1d40b}\u{1d407}\u{1d428}\u{1d42c}\u{1d42d}/usr/bin').href,
      'file:///usr/bin',
    );

    for (const bad of [
      'http://GOO\u00a0\u3000goo.com',
      'http://a.b.c.xn--pokxncvks',
      'http://10.0.0.xn--pokxncvks',
      'http://\uff05\uff14\uff11.com',
      'http://%ef%bc%85%ef%bc%94%ef%bc%91.com',
      'http://\uff05\uff10\uff10.com',
    ]) {
      assert.throws(() => new URL(bad), TypeError, bad);
      assert.strictEqual(URL.canParse(bad), false, bad);
    }
  });

  test('Bun url.test.ts: repeated, alternating, and invalid string bases + href/toString/toJSON agreement', () => {
    const a = 'https://a.example/dir/page';
    const b = 'http://b.example:8080/x/y/';
    for (let i = 0; i < 3; i++) {
      expect(new URL('rel', a).href).toBe('https://a.example/dir/rel');
      expect(new URL('../up', b).href).toBe('http://b.example:8080/x/up');
      expect(URL.canParse('?q', a)).toBe(true);
      expect(URL.parse('#f', b)!.href).toBe('http://b.example:8080/x/y/#f');
      expect(() => new URL('rel', 'not a url')).toThrow(TypeError);
      expect(URL.canParse('rel', 'https://xn--a.example/')).toBe(false);
      expect(URL.parse('rel', '')).toBeNull();
      expect(new URL('rel', `${a}\u00e9/`).href).toBe('https://a.example/dir/page%C3%A9/rel');
      expect(new URL('rel', 'HTTPS://A.example/dir/page').href).toBe('https://a.example/dir/rel');
    }

    const s = 'https://example.com/a?b#c';
    const u = new URL(s);
    expect(u.href).toBe(s);
    expect(u.toString()).toBe(s);
    expect(u.toJSON()).toBe(s);
    expect(`${u}`).toBe(s);
    u.pathname = '/z';
    expect(u.href).toBe('https://example.com/z?b#c');
    expect(u.toString()).toBe(u.href);
    u.searchParams.append('d', '1');
    expect(u.toJSON()).toBe('https://example.com/z?b=&d=1#c');
    u.href = 'http://other/';
    expect([u.href, String(u), JSON.stringify(u)]).toEqual(['http://other/', 'http://other/', '"http://other/"']);
  });

  // Ported from Bun web/url/url.windows.test.js (all 6 file: URL cases)
  test('Bun url.windows.test.js: all 6 Windows file: URL cases', () => {
    const cases: [string, Record<string, string>][] = [
      [
        'file://C:/Users/windo/Code/Test/hello.mjs',
        {
          href: 'file:///C:/Users/windo/Code/Test/hello.mjs',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: '',
          hostname: '',
          port: '',
          pathname: '/C:/Users/windo/Code/Test/hello.mjs',
          search: '',
          hash: '',
        },
      ],
      [
        'file:///C:/Users/windo/Code/Test/hello.mjs',
        {
          href: 'file:///C:/Users/windo/Code/Test/hello.mjs',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: '',
          hostname: '',
          port: '',
          pathname: '/C:/Users/windo/Code/Test/hello.mjs',
          search: '',
          hash: '',
        },
      ],
      [
        'file:////C:/Users/windo/Code/Test/hello.mjs',
        {
          href: 'file:////C:/Users/windo/Code/Test/hello.mjs',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: '',
          hostname: '',
          port: '',
          pathname: '//C:/Users/windo/Code/Test/hello.mjs',
          search: '',
          hash: '',
        },
      ],
      [
        'file:///C:/Users/windo\\Code//Test/hello.mjs',
        {
          href: 'file:///C:/Users/windo/Code//Test/hello.mjs',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: '',
          hostname: '',
          port: '',
          pathname: '/C:/Users/windo/Code//Test/hello.mjs',
          search: '',
          hash: '',
        },
      ],
      [
        'file://server/share',
        {
          href: 'file://server/share',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: 'server',
          hostname: 'server',
          port: '',
          pathname: '/share',
          search: '',
          hash: '',
        },
      ],
      [
        'file://server/share/etc',
        {
          href: 'file://server/share/etc',
          origin: 'null',
          protocol: 'file:',
          username: '',
          password: '',
          host: 'server',
          hostname: 'server',
          port: '',
          pathname: '/share/etc',
          search: '',
          hash: '',
        },
      ],
    ];
    for (const [input, spec] of cases) {
      const url = new URL(input);
      for (const [k, v] of Object.entries(spec)) {
        expect((url as any)[k], `${input}.${k}`).toBe(v);
      }
    }
  });

  // Ported from Bun test-whatwg-url-custom-deepequal.js
  test('test-whatwg-url-custom-deepequal: resolved relative URLs match direct URLs', () => {
    const a1 = new URL('./foo', 'https://example.com/');
    const b1 = new URL('https://example.com/foo');
    assert.deepStrictEqual(a1, b1);
    assert.strictEqual(a1.href, b1.href);
    assert.strictEqual(a1.origin, b1.origin);
    assert.strictEqual(a1.pathname, b1.pathname);

    const a2 = new URL('./foo', 'https://user:pass@example.com/');
    const b2 = new URL('https://user:pass@example.com/foo');
    assert.deepStrictEqual(a2, b2);
    assert.strictEqual(a2.href, b2.href);
    assert.strictEqual(a2.username, b2.username);
    assert.strictEqual(a2.password, b2.password);
  });
});

// ------------------------------------------------------------------ Node-in-Bun WebCrypto tests (test-webcrypto-getRandomValues.js & test-webcrypto-random.js)

describe('Node-in-Bun test-webcrypto-getRandomValues & test-webcrypto-random', () => {
  test('detached getRandomValues & randomUUID reject invalid this with TypeError', () => {
    const { g } = freshCryptoGlobal();
    const { getRandomValues, randomUUID } = g.crypto;
    assert.throws(() => getRandomValues(new Uint8Array()), TypeError);
    assert.throws(() => getRandomValues.call({}, new Uint8Array(4)), TypeError);
    assert.throws(() => randomUUID(), TypeError);
    assert.throws(() => randomUUID.call(Object.create(g.crypto)), TypeError);
  });

  test('non-view arguments throw TypeError, float/DataView throw TypeMismatchError (code 17), quota throws QuotaExceededError (code 22)', () => {
    const { g } = freshCryptoGlobal();
    for (const value of [undefined, null, '', 1, {}, [], new ArrayBuffer(1)]) {
      assert.throws(() => g.crypto.getRandomValues(value), TypeError);
    }
    for (const view of [new Float32Array(1), new Float64Array(1), new DataView(new ArrayBuffer(1))]) {
      assert.throws(
        () => g.crypto.getRandomValues(view),
        (err: any) => err instanceof g.DOMException && err.name === 'TypeMismatchError' && err.code === 17,
      );
    }

    // Empty view is a valid no-op
    const empty = new Uint8Array(0);
    assert.strictEqual(g.crypto.getRandomValues(empty), empty);

    // Every integer TypedArray + Node Buffer subclass is mutated in place and returned
    const intTypedConstructors = [
      Int8Array,
      Int16Array,
      Int32Array,
      Uint8Array,
      Uint16Array,
      Uint32Array,
      Uint8ClampedArray,
      BigInt64Array,
      BigUint64Array,
    ] as const;
    for (const Ctor of intTypedConstructors) {
      const buf = new Ctor(10);
      const before = Buffer.from(buf.buffer).toString('hex');
      assert.strictEqual(g.crypto.getRandomValues(buf), buf);
      const after = Buffer.from(buf.buffer).toString('hex');
      assert.notStrictEqual(before, after, Ctor.name);
    }

    const nodeBuf = Buffer.alloc(10);
    const beforeBuf = nodeBuf.toString('hex');
    assert.strictEqual(g.crypto.getRandomValues(nodeBuf), nodeBuf);
    assert.notStrictEqual(beforeBuf, nodeBuf.toString('hex'));

    // Quota limit enforced (> 65536 bytes throws QuotaExceededError with code 22)
    const oversized = new Uint8Array(MAX_RANDOM_BYTES + 1);
    assert.throws(
      () => g.crypto.getRandomValues(oversized),
      (err: any) => err instanceof g.DOMException && err.name === 'QuotaExceededError' && err.code === 22,
    );
  });
});

// ------------------------------------------------------------------ Bun WebSocket conformance (brand checks, binaryType, subarray, async close, bufferedAmount, origin)

describe('Bun WebSocket spec conformance (brand checks, binaryType, subarray, async close, credentials)', () => {
  test('WebIDL lengths and receiver brand checks on all WebSocket getters, setters, methods, and on* handlers', () => {
    const { g } = freshWebSocketGlobal();
    expect(g.WebSocket.length).toBe(1);
    expect(g.WebSocket.prototype.send.length).toBe(1);
    expect(g.WebSocket.prototype.close.length).toBe(0);

    for (const prop of [
      'url',
      'readyState',
      'protocol',
      'extensions',
      'binaryType',
      'bufferedAmount',
      'onopen',
      'onmessage',
      'onerror',
      'onclose',
    ]) {
      assert.throws(() => Reflect.get(g.WebSocket.prototype, prop, {}), TypeError, `get ${prop}`);
    }
    for (const prop of ['binaryType', 'onopen', 'onmessage', 'onerror', 'onclose']) {
      assert.throws(() => Reflect.set(g.WebSocket.prototype, prop, null, {}), TypeError, `set ${prop}`);
    }
    assert.throws(() => g.WebSocket.prototype.send.call({}, 'x'), TypeError);
    assert.throws(() => g.WebSocket.prototype.close.call({}), TypeError);
    assert.throws(() => g.WebSocket.prototype.addEventListener.call({}, 'open', () => {}), TypeError);
    assert.throws(() => g.WebSocket.prototype.removeEventListener.call({}, 'open', () => {}), TypeError);
  });

  test('binaryType setter coerces via WebIDL DOMString (Symbol throws, toString coerced, unknown ignored)', () => {
    const { g } = freshWebSocketGlobal();
    const ws = new g.WebSocket('ws://example.com/');
    assert.throws(() => {
      ws.binaryType = Symbol('x');
    }, TypeError);
    ws.binaryType = { toString: () => 'arraybuffer' };
    expect(ws.binaryType).toBe('arraybuffer');
    ws.binaryType = { toString: () => 'bogus' };
    expect(ws.binaryType).toBe('arraybuffer');
    ws.binaryType = { toString: () => 'blob' };
    expect(ws.binaryType).toBe('blob');
  });

  test('binary arraybuffer messages slice subarray views and strip credentials from MessageEvent.origin', () => {
    const { g, emit } = freshWebSocketGlobal();
    const ws = new g.WebSocket('ws://alice:secret@127.0.0.1:9000/feed?token=tok');
    ws.binaryType = 'arraybuffer';
    emit(1, 'open', '');

    const received: any[] = [];
    ws.onmessage = (e: any) => received.push({ origin: e.origin, data: e.data });

    const backing = new Uint8Array([99, 10, 20, 30, 99]);
    emit(1, 'message', backing.subarray(1, 4));
    emit(1, 'message', 'hello');

    expect(received.length).toBe(2);
    expect(received[0].origin).toBe('ws://127.0.0.1:9000');
    expect(received[0].data).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(received[0].data)]).toEqual([10, 20, 30]);
    expect(received[1]).toEqual({ origin: 'ws://127.0.0.1:9000', data: 'hello' });
  });

  test('close() during CONNECTING dispatches error + close asynchronously; bufferedAmount persists after close', async () => {
    const { g, emit } = freshWebSocketGlobal();
    const ws1 = new g.WebSocket('ws://127.0.0.1:8080/');
    const order: string[] = [];
    let closedResolve!: (e: any) => void;
    const closed = new Promise<any>((r) => {
      closedResolve = r;
    });
    ws1.onerror = (e: any) => order.push(`error:${e.target.readyState}`);
    ws1.onclose = (e: any) => {
      order.push(`close:${e.code}:${e.wasClean}`);
      closedResolve(e);
    };

    ws1.close();
    order.push(`after-close:${ws1.readyState}`);
    expect(ws1.readyState).toBe(g.WebSocket.CLOSING);

    await closed;
    expect(order).toEqual(['after-close:2', 'error:3', 'close:1006:false']);
    expect(ws1.readyState).toBe(g.WebSocket.CLOSED);

    // bufferedAmount does not reset to 0 on close, and send() while CLOSING/CLOSED still adds payload bytes
    const ws2 = new g.WebSocket('ws://127.0.0.1:8080/');
    emit(2, 'open', '');
    ws2.send('abc');
    ws2.close(3000);
    ws2.send('after');
    ws2.send(new Uint8Array([1, 2, 3]));
    expect(ws2.bufferedAmount).toBe(3 + 5 + 3);
    emit(2, 'close', undefined, 3000, '');
    expect(ws2.readyState).toBe(g.WebSocket.CLOSED);
    expect(ws2.bufferedAmount).toBe(11);
    ws2.send(new g.Blob(['four']));
    expect(ws2.bufferedAmount).toBe(15);
  });
});
