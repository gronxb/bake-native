// Ported from Bun & WPT Fetch Headers conformance tests:
// - deno/fetch/headers.test.ts
// - web/fetch/headers.test.ts
// - web/fetch/wpt/headers-basic.any.js
import { describe, expect, test } from 'vitest';
import { installWebFetch } from './web-fetch.js';
import { installWebHeaders } from './web-headers.js';

function createEnv() {
  const g: any = { console, setTimeout };
  installWebFetch(g, null);
  return g;
}

describe('Headers (WHATWG Fetch / WPT / Bun conformance)', () => {
  test('metadata: name, toStringTag, Symbol.iterator identity, enumerable prototype methods, WebIDL ToString order', () => {
    const { Headers } = createEnv();
    expect(Headers.name).toBe('Headers');
    expect(new Headers().toString()).toBe('[object Headers]');
    expect(Object.prototype.toString.call(new Headers())).toBe('[object Headers]');
    expect(Headers.prototype[Symbol.iterator]).toBe(Headers.prototype.entries);

    // WebIDL prototype methods are enumerable; constructor and Symbol.iterator are not.
    const keys = Object.keys(Headers.prototype);
    for (const m of ['append', 'delete', 'get', 'getSetCookie', 'has', 'set', 'forEach', 'entries', 'keys', 'values']) {
      expect(keys).toContain(m);
    }
    expect(Object.getOwnPropertyDescriptor(Headers.prototype, Symbol.iterator)!.enumerable).toBe(false);

    // WebIDL ToString invokes toString() before valueOf(), and rejects Symbol.
    const obj = {
      toString() {
        return 'from-toString';
      },
      valueOf() {
        return 'from-valueOf';
      },
    };
    const h = new Headers({ 'x-order': obj as any });
    expect(h.get('x-order')).toBe('from-toString');
    h.set(
      {
        toString: () => 'X-Name',
        valueOf: () => 'bad name',
      } as any,
      obj as any,
    );
    expect(h.get('x-name')).toBe('from-toString');
    expect(() => h.set('x-sym', Symbol() as any)).toThrow(TypeError);
  });

  describe('constructor', () => {
    test('accepts no args, undefined, empty object, empty array, empty Headers, empty iterator', () => {
      const { Headers } = createEnv();
      expect(() => new Headers()).not.toThrow();
      expect(() => new Headers(undefined)).not.toThrow();
      expect(() => new Headers({})).not.toThrow();
      expect(() => new Headers([])).not.toThrow();
      expect(() => new Headers(new Headers())).not.toThrow();
      expect(() => new Headers((function* () {})())).not.toThrow();
    });

    test.each([null, 1, 'a: b', true, false])(
      'rejects primitive/null init %p on Headers, Request, Response',
      (init) => {
        const { Headers, Request, Response } = createEnv();
        expect(() => new Headers(init)).toThrow(TypeError);
        expect(() => new Response('', { headers: init })).toThrow(TypeError);
        expect(() => new Request('http://x/', { headers: init })).toThrow(TypeError);
      },
    );

    test('creates headers from record, sequence, and Headers copy', () => {
      const { Headers } = createEnv();
      const headerDict: Record<string, any> = {
        name1: 'value1',
        name2: 'value2',
        name3: 'value3',
        name4: null,
        name5: undefined,
        name6: 1,
        'Content-Type': 'value4',
      };
      const headerSeq = Object.entries(headerDict);

      const fromSeq = new Headers(headerSeq);
      for (const [name, value] of headerSeq) {
        expect(fromSeq.get(name)).toBe(String(value));
      }
      expect(fromSeq.get('length')).toBeNull();

      const fromRec = new Headers(headerDict);
      for (const [name, value] of headerSeq) {
        expect(fromRec.get(name)).toBe(String(value));
      }

      const fromCopy = new Headers(fromRec);
      fromRec.delete('name1');
      expect(fromCopy.get('name1')).toBe('value1');
      for (const [name, value] of headerSeq) {
        expect(fromCopy.get(name)).toBe(String(value));
      }
    });

    test('deleted key in record is not kept', () => {
      const { Headers } = createEnv();
      const record: Record<string, string> = { 'content-type': 'text/plain', 'user-agent': 'bake' };
      delete record['content-type'];
      const headers = new Headers(record);
      expect(headers.get('content-type')).toBeNull();
      expect(headers.get('user-agent')).toBe('bake');
    });

    test('record conversion interleaves Get with value conversion and keeps own-property semantics', () => {
      const { Headers } = createEnv();
      const record: any = {
        'x-first': {
          toString() {
            record['x-second'] = 'replaced';
            delete record['x-third'];
            return 'first';
          },
        },
        'x-second': 'second',
        'x-third': 'third',
      };
      Object.defineProperty(record, 'x-fourth', { get: () => 'fourth', enumerable: true });
      const headers = new Headers(record);
      expect(headers.get('x-first')).toBe('first');
      expect(headers.get('x-second')).toBe('replaced');
      expect(headers.get('x-third')).toBeNull();
      expect(headers.get('x-fourth')).toBe('fourth');

      // Redefining as getter mid-conversion is observed.
      const record2: any = {
        'x-first': {
          toString() {
            Object.defineProperty(record2, 'x-second', { get: () => 'from-getter', enumerable: true });
            return 'first';
          },
        },
        'x-second': 'second',
        'x-third': 'third',
      };
      expect([...new Headers(record2)]).toEqual([
        ['x-first', 'first'],
        ['x-second', 'from-getter'],
        ['x-third', 'third'],
      ]);

      // Exception from getter installed mid-conversion propagates.
      const record3: any = {
        'x-first': {
          toString() {
            Object.defineProperty(record3, 'x-second', {
              get: () => {
                throw new Error('getter boom');
              },
              enumerable: true,
            });
            return 'first';
          },
        },
        'x-second': 'second',
      };
      expect(() => new Headers(record3)).toThrow('getter boom');

      // Deleting an own property after setPrototypeOf does not read prototype property.
      const proto = { 'x-second': 'from-proto' };
      const record4: any = {
        'x-first': {
          toString() {
            delete record4['x-second'];
            Object.setPrototypeOf(record4, proto);
            return 'first';
          },
        },
        'x-second': 'second',
        'x-third': 'third',
      };
      expect([...new Headers(record4)]).toEqual([
        ['x-first', 'first'],
        ['x-third', 'third'],
      ]);
    });

    test('combines duplicate names in object and sequence init', () => {
      const { Headers } = createEnv();
      expect(new Headers({ accept: '*/*', Accept: 'text/html' }).get('accept')).toBe('*/*, text/html');
      expect(
        new Headers([
          ['accept', '*/*'],
          ['accept', 'text/html'],
          ['Accept', 'text/plain'],
        ]).get('accept'),
      ).toBe('*/*, text/html, text/plain');
    });

    test('validates sequence entries and tuple length === 2', () => {
      const { Headers } = createEnv();
      expect(() => new Headers(['notanentry'])).toThrow(TypeError);
      expect(() => new Headers(['ab'])).toThrow(TypeError);
      expect(() => new Headers([1])).toThrow(TypeError);
      expect(() => new Headers([['age']])).toThrow(TypeError);
      expect(() => new Headers([['age', '60', 'extra']])).toThrow(TypeError);
      expect(() => new Headers({ last: Symbol() })).toThrow(TypeError);
    });

    test('accepts generator iterator and propagates iterator errors', () => {
      const { Headers } = createEnv();
      const headers = new Headers(
        (function* () {
          yield ['server', 'bake'];
          yield ['content-type', 'application/json'];
        })(),
      );
      expect(headers.get('server')).toBe('bake');
      expect(headers.get('content-type')).toBe('application/json');

      const error = new Error('Iterator failed.');
      expect(
        () =>
          new Headers({
            [Symbol.iterator]() {
              return {
                next() {
                  throw error;
                },
              };
            },
          }),
      ).toThrow(error);
    });

    test('resists RegExp.prototype.exec prototype pollution', () => {
      const { Headers } = createEnv();
      const originalExec = RegExp.prototype.exec;
      try {
        RegExp.prototype.exec = () => {
          throw new Error('polluted');
        };
        const h = new Headers([
          ['X-Deno', 'foo'],
          ['X-Deno', 'bar'],
        ]);
        expect(h.get('x-deno')).toBe('foo, bar');
        h.set('X-Test', '  val  ');
        expect(h.get('x-test')).toBe('val');
      } finally {
        RegExp.prototype.exec = originalExec;
      }
    });
  });

  describe('a Headers object as HeadersInit (WebIDL Symbol.iterator)', () => {
    test('calls subclass iterator, own iterator, accessor once, and Proxy once', () => {
      const { Headers, Request, Response } = createEnv();
      const entries = (h: any) => [...Headers.prototype.entries.call(h)];

      class Overridden extends Headers {
        *[Symbol.iterator]() {
          yield ['x-from-iterator', '1'];
        }
      }
      const overridden = () => new Overridden([['a', 'b']]);
      expect(entries(new Headers(overridden()))).toEqual([['x-from-iterator', '1']]);

      const hOwn = new Headers([['a', 'b']]);
      hOwn[Symbol.iterator] = function* () {
        yield ['x-own', this.get('a')];
      };
      expect(entries(new Headers(hOwn))).toEqual([['x-own', 'b']]);

      const hAcc = new Headers([['a', 'b']]);
      let reads = 0;
      Object.defineProperty(hAcc, Symbol.iterator, {
        get() {
          reads++;
          return function* () {
            yield ['x-getter', '1'];
          };
        },
      });
      expect(entries(new Headers(hAcc))).toEqual([['x-getter', '1']]);
      expect(reads).toBe(1);

      const hProxy = new Headers([['a', 'b']]);
      const keys: PropertyKey[] = [];
      const proxy = new Proxy(Headers.prototype, {
        get(target, key, receiver) {
          keys.push(key);
          if (key !== Symbol.iterator) return Reflect.get(target, key, receiver);
          return function* () {
            yield ['x-proxy', '1'];
          };
        },
      });
      Object.setPrototypeOf(hProxy, proxy);
      expect(entries(new Headers(hProxy))).toEqual([['x-proxy', '1']]);
      expect(keys).toEqual([Symbol.iterator]);

      // Overriding only entries() leaves built-in [Symbol.iterator] intact.
      class OnlyEntries extends Headers {
        *entries() {
          yield ['x-entries', '1'];
        }
      }
      expect(entries(new Headers(new OnlyEntries([['a', 'b']])))).toEqual([['a', 'b']]);

      // Response, Response.json, Request, Request(request, { headers }) all call [Symbol.iterator].
      const req = new Request('http://localhost/', { headers: { 'x-request': '1' } });
      expect(entries(new Response(null, { headers: overridden() }).headers)).toEqual([['x-from-iterator', '1']]);
      expect(entries(Response.json(null, { headers: overridden() }).headers)).toEqual([
        ['content-type', 'application/json'],
        ['x-from-iterator', '1'],
      ]);
      expect(entries(new Request('http://localhost/', { headers: overridden() }).headers)).toEqual([
        ['x-from-iterator', '1'],
      ]);
      expect(entries(new Request(req, { headers: overridden() }).headers)).toEqual([['x-from-iterator', '1']]);
    });
  });

  describe('name and value validation', () => {
    test('rejects invalid header names and non-ByteString / control values', () => {
      const { Headers } = createEnv();
      const h = new Headers();
      for (const badName of ['', 'He y', 'Hé-y', '🚀', 'a b', 'x\ry', 'x:y', 'x(y)']) {
        expect(() => new Headers({ [badName]: 'ok' })).toThrow(TypeError);
        expect(() => h.append(badName, 'ok')).toThrow(TypeError);
        expect(() => h.set(badName, 'ok')).toThrow(TypeError);
        expect(() => h.get(badName)).toThrow(TypeError);
        expect(() => h.has(badName)).toThrow(TypeError);
        expect(() => h.delete(badName)).toThrow(TypeError);
      }
      expect(() => h.get('a b')).toThrow("Invalid header name: 'a b'");
      expect(() => h.has('a b')).toThrow("Invalid header name: 'a b'");
      expect(() => h.delete('a b')).toThrow("Invalid header name: 'a b'");

      for (const badVal of ['ăk', '😃', '\u0000x', 'x\u0000', 'a\nb', 'a\rb', '\u0100a', 'a\u0100']) {
        expect(() => new Headers({ 'He-y': badVal })).toThrow(TypeError);
        expect(() => h.set('He-y', badVal)).toThrow(TypeError);
        expect(() => h.append('He-y', badVal)).toThrow(TypeError);
      }

      // Valid values including interior space, tab, latin1 up to 0xFF, and leading/trailing HTTP whitespace.
      h.set('He-y', 'o k');
      expect(h.get('he-y')).toBe('o k');
      h.set('He-y', ' \t\r\n val\tue \r\n\t ');
      expect(h.get('he-y')).toBe('val\tue');
      h.set('Latin1', '\u00ff\u0080');
      expect(h.get('latin1')).toBe('\u00ff\u0080');
    });

    test('UTF-16 unit sweep matches WHATWG ByteString + HTTP whitespace rules', () => {
      const { Headers } = createEnv();
      const headers = new Headers();
      const wrong: number[][] = [];
      for (const unit of [0x00, 0x01, 0x09, 0x0a, 0x0b, 0x0d, 0x7f, 0xff, 0x100, 0x161, 0xa00, 0x200a, 0xff0d]) {
        for (const length of [2, 3, 5, 16, 33]) {
          for (let at = 0; at < length; at++) {
            const chars = Array.from({ length }, () => 'a');
            chars[at] = String.fromCharCode(unit);
            const isTrimmed = at === 0 || at === length - 1;
            const isValid = unit > 0 && unit <= 0xff && (isTrimmed || (unit !== 0x0a && unit !== 0x0d));
            let isStored = true;
            try {
              headers.set('a', chars.join(''));
            } catch {
              isStored = false;
            }
            if (isStored !== isValid) wrong.push([unit, length, at]);
          }
        }
      }
      expect(wrong).toEqual([]);
    });

    test('coerces non-string values on set/append', () => {
      const { Headers } = createEnv();
      const headers = new Headers();
      const values: [unknown, string][] = [
        [60, '60'],
        [60n, '60'],
        [true, 'true'],
        [null, 'null'],
        [{}, '[object Object]'],
        [[], ''],
      ];
      for (const [actual, expected] of values) {
        headers.set('header', actual);
        expect(headers.get('header')).toBe(expected);
      }
    });
  });

  describe('methods, arity, brand checks, and Set-Cookie', () => {
    test('enforces required argument counts', () => {
      const { Headers } = createEnv();
      const h = new Headers();
      for (const m of ['delete', 'get', 'has', 'forEach']) {
        expect(() => h[m]()).toThrow(TypeError);
      }
      for (const m of ['append', 'set']) {
        expect(() => h[m]()).toThrow(TypeError);
        expect(() => h[m]('foo')).toThrow(TypeError);
      }
      expect(() => h.forEach({})).toThrow(TypeError);
    });

    test('enforces brand checks on prototype methods', () => {
      const { Headers, Response } = createEnv();
      for (const receiver of [{}, null, undefined, 42, new Response(), new Map()]) {
        expect(() => Headers.prototype.getSetCookie.call(receiver)).toThrow(TypeError);
        expect(() => Headers.prototype.get.call(receiver, 'a')).toThrow(TypeError);
        expect(() => Headers.prototype.has.call(receiver, 'a')).toThrow(TypeError);
        expect(() => Headers.prototype.set.call(receiver, 'a', 'b')).toThrow(TypeError);
        expect(() => Headers.prototype.append.call(receiver, 'a', 'b')).toThrow(TypeError);
        expect(() => Headers.prototype.delete.call(receiver, 'a')).toThrow(TypeError);
        expect(() => Headers.prototype.entries.call(receiver)).toThrow(TypeError);
      }
    });

    test('handles Set-Cookie separately in getSetCookie() and iteration, joined in get()', () => {
      const { Headers } = createEnv();
      const headers = new Headers([
        ['Set-Cookie', 'a=1; Path=/'],
        ['X-Custom', 'one'],
        ['set-cookie', 'b=2; HttpOnly'],
        ['x-custom', 'two'],
        ['Accept', '*/*'],
      ]);
      expect(headers.get('set-cookie')).toBe('a=1; Path=/, b=2; HttpOnly');
      expect(headers.get('SET-COOKIE')).toBe('a=1; Path=/, b=2; HttpOnly');
      expect(headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);

      // Mutating returned getSetCookie() array does not affect Headers.
      const cookies = headers.getSetCookie();
      cookies.push('c=3');
      expect(headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; HttpOnly']);

      // Lexicographically sorted including set-cookie per WHATWG Fetch spec.
      expect([...headers]).toEqual([
        ['accept', '*/*'],
        ['set-cookie', 'a=1; Path=/'],
        ['set-cookie', 'b=2; HttpOnly'],
        ['x-custom', 'one, two'],
      ]);

      // delete('set-cookie') removes all cookies.
      headers.delete('Set-Cookie');
      expect(headers.has('set-cookie')).toBe(false);
      expect(headers.get('set-cookie')).toBeNull();
      expect(headers.getSetCookie()).toEqual([]);

      // set('set-cookie', ...) replaces previous cookies with single entry.
      headers.append('set-cookie', 'x=1');
      headers.append('set-cookie', 'y=2');
      headers.set('set-cookie', 'z=3');
      expect(headers.getSetCookie()).toEqual(['z=3']);
    });
  });

  describe('iteration (WPT headers-basic + Bun live mutation)', () => {
    test('iterators inherit directly from %IteratorPrototype% with standard next descriptor', () => {
      const { Headers } = createEnv();
      const iteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
      const headers = new Headers({ b: '2', a: '1' });
      for (const it of [headers.keys(), headers.values(), headers.entries()]) {
        const proto = Object.getPrototypeOf(it);
        expect(Object.getPrototypeOf(proto)).toBe(iteratorPrototype);
        const desc = Object.getOwnPropertyDescriptor(proto, 'next')!;
        expect(desc.configurable).toBe(true);
        expect(desc.enumerable).toBe(true);
        expect(desc.writable).toBe(true);
      }
    });

    test('keys, values, entries, forEach, and Symbol.iterator sort lexicographically and lowercase names', () => {
      const { Headers } = createEnv();
      const tokenPunct = "!#$%&'*+-.^_`|~";
      const names = [...tokenPunct].map((c, i) => `X-Ab${c}Cd${i}`);
      const h = new Headers();
      for (const n of names) h.append(n, 'v');
      const expected = names
        .map((n) => [n.toLowerCase(), 'v'])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

      const forEachOut: [string, string][] = [];
      const thisArg = { tag: 'ctx' };
      let seenThis: unknown;
      h.forEach(function (this: unknown, value: string, key: string, container: any) {
        seenThis = this;
        expect(container).toBe(h);
        forEachOut.push([key, value]);
      }, thisArg);

      expect(seenThis).toBe(thisArg);
      expect(forEachOut).toEqual(expected);
      expect([...h]).toEqual(expected);
      expect([...h.entries()]).toEqual(expected);
      expect([...h.keys()]).toEqual(expected.map(([k]) => k));
      expect([...h.values()]).toEqual(expected.map(([, v]) => v));
    });

    test('live mutations during iteration match WPT index-based semantics', () => {
      const { Headers } = createEnv();

      // Deleting upcoming element skips it.
      {
        const h = new Headers({ foo: '2', baz: '1', BAR: '0' });
        const keys: string[] = [];
        for (const [k] of h) {
          keys.push(k);
          h.delete('foo');
        }
        expect(keys).toEqual(['bar', 'baz']);
      }

      // Deleting already-iterated element skips next element.
      {
        const h = new Headers({ foo: '2', baz: '1', BAR: '0', quux: '3' });
        const keys: string[] = [];
        for (const [k] of h) {
          keys.push(k);
          if (k === 'baz') h.delete('bar');
        }
        expect(keys).toEqual(['bar', 'baz', 'quux']);
      }

      // Appending after current position reaches it.
      {
        const h = new Headers({ foo: '2', baz: '1', BAR: '0', quux: '3' });
        const keys: string[] = [];
        for (const [k] of h) {
          keys.push(k);
          if (k === 'baz') h.append('X-yZ', '4');
        }
        expect(keys).toEqual(['bar', 'baz', 'foo', 'quux', 'x-yz']);
      }

      // Prepending before current position repeats current element.
      {
        const h = new Headers({ foo: '2', baz: '1', BAR: '0', quux: '3' });
        const keys: string[] = [];
        for (const [k] of h) {
          keys.push(k);
          if (k === 'baz') h.append('abc', '-1');
        }
        expect(keys).toEqual(['bar', 'baz', 'baz', 'foo', 'quux']);
      }

      // forEach sees live mutations and stops when callback throws.
      {
        const h = new Headers([
          ['Accept', 'a'],
          ['Content-Type', 'c'],
          ['Host', 'h'],
          ['X-Custom', 'x'],
          ['X-Other', 'y'],
        ]);
        const seen: [string, string][] = [];
        h.forEach((v: string, k: string) => {
          seen.push([k, v]);
          if (k === 'accept') {
            h.set('Host', 'changed');
            h.delete('X-Custom');
            h.set('X-Zzz', 'new');
          }
        });
        expect(seen).toEqual([
          ['accept', 'a'],
          ['content-type', 'c'],
          ['host', 'changed'],
          ['x-other', 'y'],
          ['x-zzz', 'new'],
        ]);
      }

      // forEach stops immediately when callback throws.
      {
        const h = new Headers([
          ['Accept', 'a'],
          ['Content-Type', 'c'],
          ['Host', 'h'],
          ['X-Custom', 'x'],
        ]);
        const seen: string[] = [];
        expect(() =>
          h.forEach((_: string, k: string) => {
            seen.push(k);
            if (k === 'host') throw new RangeError('stop');
          }),
        ).toThrow(new RangeError('stop'));
        expect(seen).toEqual(['accept', 'content-type', 'host']);
      }

      // Live Set-Cookie append and delete during iteration.
      {
        const h = new Headers([
          ['Accept', 'a'],
          ['Content-Type', 'c'],
          ['Host', 'h'],
          ['Set-Cookie', 'a=1'],
          ['Set-Cookie', 'b=2'],
          ['Set-Cookie', 'c=3'],
          ['X-Custom', 'x'],
        ]);
        const it = h.values();
        const seen: unknown[] = [];
        // Lexicographical order: accept, content-type, host, set-cookie(a=1), set-cookie(b=2), set-cookie(c=3), x-custom
        for (let i = 0; i < 4; i++) seen.push(it.next().value);
        h.append('Set-Cookie', 'd=4');
        seen.push(it.next().value); // b=2
        h.delete('Set-Cookie');
        // After deleting set-cookie, remaining list is [accept, content-type, host, x-custom] (length 4); index is 5 >= 4 -> done.
        seen.push(it.next());
        expect(seen).toEqual(['a', 'c', 'h', 'a=1', 'b=2', { value: undefined, done: true }]);
      }

      // Done iterator stays done; iterator on empty headers sees additions before first next().
      {
        const h = new Headers({ a: '1' });
        const it = h.entries();
        expect(it.next()).toEqual({ value: ['a', '1'], done: false });
        expect(it.next()).toEqual({ value: undefined, done: true });
        h.set('b', '2');
        expect(it.next()).toEqual({ value: undefined, done: true });

        const empty = new Headers();
        const emptyIt = empty.keys();
        empty.set('X-Added', '1');
        expect([...emptyIt]).toEqual(['x-added']);
      }

      // Each entry is a fresh array.
      {
        const h = new Headers({ 'Content-Type': 'text/plain' });
        const first = h.entries().next();
        const second = h.entries().next();
        expect(first).not.toBe(second);
        expect(first.value).not.toBe(second.value);
        first.value[0] = 'mutated';
        expect(second.value).toEqual(['content-type', 'text/plain']);
      }
    });

    test('Bun sort matrix & ^/~ /b case-sensitivity differentiation', () => {
      const { Headers } = createEnv();

      // Names differing in ^, ~, b at every position (0x5e ^ and 0x7e ~ are 0x20 apart like A/a).
      for (const length of [1, 2, 3, 4, 8, 16, 17]) {
        const h = new Headers();
        for (let at = 0; at < length; at++) {
          for (const ch of ['^', '~', 'b']) {
            const name = 'a'.repeat(at) + ch + 'a'.repeat(length - at - 1);
            h.append(name, '');
          }
        }
        expect([...h].length).toBe(3 * length);
        for (const [name] of h) {
          expect(h.has(name.toUpperCase())).toBe(true);
        }
      }

      // Sort matrix across insertion orders (forward, reversed, custom-first, interleaved).
      const known = [
        'Accept',
        'Accept-Encoding',
        'Age',
        'Cache-Control',
        'Content-Length',
        'Content-Type',
        'Date',
        'ETag',
        'Host',
        'TE',
        'User-Agent',
        'Vary',
        'X-XSS-Protection',
      ];
      const custom = ['!', '0', 'A', 'Accept-', 'Dat', 'Date-', 'T', 'X-', 'X-Custom', 'Z', '_', '~'];
      const all = [...known, ...custom];
      const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
      const orders = [all, [...all].reverse(), [...custom, ...known], all.map((_, i) => all[(i * 7) % all.length])];
      for (const order of orders) {
        const h = new Headers();
        for (const n of order) h.set(n, `v:${n}`);
        const expected = order.map((n) => [n.toLowerCase(), `v:${n}`]).sort((a, b) => byCodeUnit(a[0], b[0]));
        expect([...h]).toEqual(expected);
        expect([...h.keys()]).toEqual(expected.map(([k]) => k));
        expect([...h.values()]).toEqual(expected.map(([, v]) => v));
      }
    });
  });

  describe('guards (immutable, request, response)', () => {
    test('request guard silently drops forbidden request headers while still validating names/values', () => {
      const { Request } = createEnv();
      const req = new Request('https://example.com/', {
        headers: {
          Cookie: 'sid=1',
          Host: 'evil.example',
          Origin: 'https://evil.example',
          Referer: 'https://evil.example/',
          'Proxy-Authorization': 'Basic abc',
          'Sec-Fetch-Mode': 'cors',
          'X-Allowed': 'yes',
        },
      });
      expect([...req.headers]).toEqual([['x-allowed', 'yes']]);
      req.headers.set('Cookie', 'sid=2');
      req.headers.append('Sec-Custom', '1');
      req.headers.delete('Host');
      expect([...req.headers]).toEqual([['x-allowed', 'yes']]);
      // Invalid header name/value still throws even on request-guarded headers.
      expect(() => req.headers.set('bad name', '1')).toThrow(TypeError);
      expect(() => req.headers.set('Cookie', 'bad\nval')).toThrow(TypeError);
    });

    test('response guard drops Set-Cookie and Set-Cookie2 while allowing other headers', () => {
      const g: any = {};
      const S = Symbol('test');
      const { guarded } = installWebHeaders(
        g,
        (name: string, val: any) => {
          g[name] = val;
        },
        S,
      );
      const h = guarded('response', [
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie2', 'b=2'],
        ['Content-Type', 'application/json'],
      ]);
      expect(h.has('set-cookie')).toBe(false);
      expect(h.has('set-cookie2')).toBe(false);
      expect(h.get('content-type')).toBe('application/json');
      h.append('Set-Cookie', 'c=3');
      h.set('Set-Cookie2', 'd=4');
      h.delete('Set-Cookie');
      expect(h.getSetCookie()).toEqual([]);
      expect(() => h.set('Set-Cookie', 'bad\nval')).toThrow(TypeError);
    });

    test('Response.error() and Response.redirect() headers are immutable', () => {
      const { Response } = createEnv();
      const err = Response.error();
      expect(() => err.headers.append('x', '1')).toThrow(TypeError);
      expect(() => err.headers.set('x', '1')).toThrow(TypeError);
      expect(() => err.headers.delete('x')).toThrow(TypeError);

      const redir = Response.redirect('https://example.com/next', 301);
      expect(redir.headers.get('location')).toBe('https://example.com/next');
      expect(() => redir.headers.append('x', '1')).toThrow(TypeError);
      expect(() => redir.headers.set('location', 'https://other.com/')).toThrow(TypeError);
      expect(() => redir.headers.delete('location')).toThrow(TypeError);

      // Cloned immutable response retains immutable guard.
      const cloned = redir.clone();
      expect(() => cloned.headers.set('x', '1')).toThrow(TypeError);
    });

    test('constructed Response preserves Set-Cookie headers', () => {
      const { Response } = createEnv();
      const res = new Response('ok', {
        headers: [
          ['Set-Cookie', 'a=1'],
          ['Set-Cookie', 'b=2'],
        ],
      });
      expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
      res.headers.append('Set-Cookie', 'c=3');
      expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2', 'c=3']);
    });
  });
});
