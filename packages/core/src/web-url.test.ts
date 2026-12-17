// Ported Bun, Deno, and WPT WHATWG URL & URLSearchParams conformance tests
// running directly against BakeNative's pure-JS BakeURL & BakeURLSearchParams on fresh mock globals.
import assert from 'node:assert/strict';
import { describe, expect, test } from 'vitest';
import { BakeURL, BakeURLSearchParams, installWebUrl } from './web-url.js';

const NativeURL = globalThis.URL;

function freshGlobal(opts?: { force?: boolean }) {
  const g: any = {};
  installWebUrl(g, opts);
  return g as { URL: typeof BakeURL; URLSearchParams: typeof BakeURLSearchParams };
}

const { URL, URLSearchParams } = freshGlobal();

// ------------------------------------------------------------------ Installer & metadata

describe('installWebUrl & WebIDL metadata', () => {
  test('installs on empty global, respects existing globals unless force=true', () => {
    const existing = { URL: class CustomURL {}, URLSearchParams: class CustomUSP {} };
    installWebUrl(existing);
    expect(existing.URL).not.toBe(BakeURL);
    expect(existing.URLSearchParams).not.toBe(BakeURLSearchParams);

    installWebUrl(existing, { force: true });
    expect(existing.URL).toBe(BakeURL);
    expect(existing.URLSearchParams).toBe(BakeURLSearchParams);
  });

  test('Symbol.toStringTag, .length, and receiver brand checks', () => {
    const u = new URL('https://example.com');
    const sp = new URLSearchParams('a=1');
    expect(Object.prototype.toString.call(u)).toBe('[object URL]');
    expect(Object.prototype.toString.call(sp)).toBe('[object URLSearchParams]');
    expect(URL.name).toBe('URL');
    expect(URLSearchParams.name).toBe('URLSearchParams');
    expect(URL.length).toBe(1);
    expect(URL.canParse.length).toBe(1);
    expect(URL.parse.length).toBe(1);
    expect(URLSearchParams.length).toBe(0);
    expect(URLSearchParams.prototype.delete.length).toBe(1);
    expect(URLSearchParams.prototype.has.length).toBe(1);
    expect(URLSearchParams.prototype.append.length).toBe(2);
    expect(URLSearchParams.prototype.set.length).toBe(2);
    expect(URLSearchParams.prototype[Symbol.iterator]).toBe(URLSearchParams.prototype.entries);

    // Prototype getters and methods are enumerable per WebIDL
    for (const key of [
      'href',
      'origin',
      'protocol',
      'host',
      'hostname',
      'port',
      'pathname',
      'search',
      'hash',
      'toString',
      'toJSON',
    ]) {
      expect(Object.getOwnPropertyDescriptor(URL.prototype, key)?.enumerable).toBe(true);
    }
    for (const key of [
      'size',
      'append',
      'delete',
      'get',
      'getAll',
      'has',
      'set',
      'sort',
      'forEach',
      'entries',
      'keys',
      'values',
      'toString',
    ]) {
      expect(Object.getOwnPropertyDescriptor(URLSearchParams.prototype, key)?.enumerable).toBe(true);
    }

    // Calling without new throws TypeError
    expect(() => (URL as any)('https://example.com')).toThrow(TypeError);
    expect(() => (URLSearchParams as any)('a=1')).toThrow(TypeError);

    // Missing required arguments
    expect(() => new (URL as any)()).toThrow(TypeError);
    expect(() => (URL as any).canParse()).toThrow(TypeError);
    expect(() => (URL as any).parse()).toThrow(TypeError);

    // WeakMap brand checks: no own symbol leakage, Object.create / spread cannot spoof
    expect(Object.getOwnPropertySymbols(u)).toEqual([]);
    expect(Object.getOwnPropertySymbols(sp)).toEqual([]);
    expect(Object.keys({ ...u })).toEqual([]);
    expect(Object.keys({ ...sp })).toEqual([]);
    expect(() => Object.getOwnPropertyDescriptor(URL.prototype, 'href')!.get!.call({})).toThrow(TypeError);
    expect(() => (Object.create(u) as any).href).toThrow(TypeError);
    expect(() => (Object.create(u) as any).toString()).toThrow(TypeError);
    expect(() => URLSearchParams.prototype.get.call({}, 'a')).toThrow(TypeError);
    expect(() => (Object.create(sp) as any).get('a')).toThrow(TypeError);
    expect(() => (Object.create(sp) as any).size).toThrow(TypeError);
    expect(() => new URLSearchParams(Object.create(sp))).toThrow(TypeError);
    expect(() => (Object.create(sp.entries()) as any).next()).toThrow(TypeError);
  });

  test('URLSearchParams null/undefined, callable record, Symbol.iterator=null, and lone-surrogate key dedup', () => {
    expect(new URLSearchParams(null as any).toString()).toBe('');
    expect(new URLSearchParams(undefined).toString()).toBe('');

    // Callable object is converted as a WebIDL record
    const fn: any = () => {};
    fn.a = '1';
    fn.b = '2';
    expect([...new URLSearchParams(fn)]).toEqual([
      ['a', '1'],
      ['b', '2'],
    ]);

    // [Symbol.iterator]: null / undefined falls through to record conversion per WebIDL GetMethod
    const nonEnumNull: any = { a: '1' };
    Object.defineProperty(nonEnumNull, Symbol.iterator, { value: null, enumerable: false });
    expect([...new URLSearchParams(nonEnumNull)]).toEqual([['a', '1']]);

    const nonEnumUndef: any = { a: '1' };
    Object.defineProperty(nonEnumUndef, Symbol.iterator, { value: undefined, enumerable: false });
    expect([...new URLSearchParams(nonEnumUndef)]).toEqual([['a', '1']]);

    // Enumerable [Symbol.iterator]: null falls through to record conversion and throws TypeError on Symbol key
    expect(() => new URLSearchParams({ [Symbol.iterator]: null, a: '1' } as any)).toThrow(TypeError);
    expect(() => new URLSearchParams({ [Symbol.iterator]: 123, a: '1' } as any)).toThrow(TypeError);

    // Custom iterable reads [Symbol.iterator] only once
    let iterReads = 0;
    const onceIterable = {
      get [Symbol.iterator]() {
        iterReads++;
        return function* () {
          yield ['k', 'v'];
        };
      },
    };
    expect([...new URLSearchParams(onceIterable as any)]).toEqual([['k', 'v']]);
    expect(iterReads).toBe(1);

    // Lone-surrogate record keys both map to U+FFFD and overwrite in-place per WebIDL record<USVString, USVString>
    expect([...new URLSearchParams({ '\uD800': '1', '\uDC00': '2' })]).toEqual([['\uFFFD', '2']]);
    expect([...new URLSearchParams({ '\uD800': '1', b: 'mid', '\uDC00': '2' })]).toEqual([
      ['\uFFFD', '2'],
      ['b', 'mid'],
    ]);
  });

  test('UTS #46 case-folding (Greek iota subscript U+1F82/U+0345, sigma, Cherokee, Cyrillic Extended-C)', () => {
    for (const host of [
      '\u1F82.com',
      '\u0345.com',
      'a\u03A3.com',
      'a\u03F2.com',
      'a\u13A0.com',
      'a\uAB70.com',
      'a\u1C80.com',
    ]) {
      expect(new URL(`http://${host}`).hostname).toBe(new NativeURL(`http://${host}`).hostname);
    }
    expect(new URL('http://\u1F82.com').hostname).toBe('xn--uxa380l.com');
  });
});

// ------------------------------------------------------------------ Ported from Bun deno/url/url.test.ts

describe('Deno url.test.ts conformance', () => {
  test('urlParsing', () => {
    const url = new URL('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
    expect(url.hash).toBe('#qat');
    expect(url.host).toBe('baz.qat:8000');
    expect(url.hostname).toBe('baz.qat');
    expect(url.href).toBe('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
    expect(url.origin).toBe('https://baz.qat:8000');
    expect(url.password).toBe('bar');
    expect(url.pathname).toBe('/qux/quux');
    expect(url.port).toBe('8000');
    expect(url.protocol).toBe('https:');
    expect(url.search).toBe('?foo=bar&baz=12');
    expect(url.searchParams.getAll('foo')).toEqual(['bar']);
    expect(url.searchParams.getAll('baz')).toEqual(['12']);
    expect(url.username).toBe('foo');
    expect(String(url)).toBe('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
  });

  test('urlProtocolParsing', () => {
    expect(new URL('Aa+-.1://foo').protocol).toBe('aa+-.1:');
    expect(new URL('aA+-.1://foo').protocol).toBe('aa+-.1:');
    for (const bad of [
      '1://foo',
      '+://foo',
      '-://foo',
      '.://foo',
      '_://foo',
      '=://foo',
      '!://foo',
      '"://foo',
      '$://foo',
      '%://foo',
      '^://foo',
      '*://foo',
    ]) {
      assert.throws(() => new URL(bad), TypeError, bad);
    }
    assert.throws(
      () => new URL('!:', '*://foo'),
      (e: any) => e instanceof TypeError && e.message.includes("Invalid URL: '!:' with base '*://foo'"),
    );
  });

  test('urlAuthenticationParsing', () => {
    const specialUrl = new URL('http://foo:bar@baz');
    expect(specialUrl.username).toBe('foo');
    expect(specialUrl.password).toBe('bar');
    expect(specialUrl.hostname).toBe('baz');
    expect(() => new URL('file://foo:bar@baz')).toThrow(TypeError);
    const nonSpecialUrl = new URL('abcd://foo:bar@baz');
    expect(nonSpecialUrl.username).toBe('foo');
    expect(nonSpecialUrl.password).toBe('bar');
    expect(nonSpecialUrl.hostname).toBe('baz');
  });

  test('urlHostnameParsing', () => {
    expect(new URL('http://[::1]').hostname).toBe('[::1]');
    expect(new URL('file://[::1]').hostname).toBe('[::1]');
    expect(new URL('abcd://[::1]').hostname).toBe('[::1]');
    expect(new URL('http://[0:f:0:0:f:f:0:0]').hostname).toBe('[0:f::f:f:0:0]');
    expect(() => new URL('http:// a')).toThrow(TypeError);
    expect(() => new URL('file:// a')).toThrow(TypeError);
    expect(() => new URL('abcd:// a')).toThrow(TypeError);
    expect(() => new URL('http://%')).toThrow(TypeError);
    expect(() => new URL('file://%')).toThrow(TypeError);
    expect(new URL('abcd://%').hostname).toBe('%');
    expect(new URL('http://%21').hostname).toBe('!');
    expect(new URL('file://%21').hostname).toBe('!');
    expect(new URL('abcd://%21').hostname).toBe('%21');
    expect(new URL('http://260').hostname).toBe('0.0.1.4');
    expect(new URL('file://260').hostname).toBe('0.0.1.4');
    expect(new URL('abcd://260').hostname).toBe('260');
    expect(new URL('http://255.0.0.0').hostname).toBe('255.0.0.0');
    expect(() => new URL('http://256.0.0.0')).toThrow(TypeError);
    expect(new URL('http://0.255.0.0').hostname).toBe('0.255.0.0');
    expect(() => new URL('http://0.256.0.0')).toThrow(TypeError);
    expect(new URL('http://0.0.255.0').hostname).toBe('0.0.255.0');
    expect(() => new URL('http://0.0.256.0')).toThrow(TypeError);
    expect(new URL('http://0.0.0.255').hostname).toBe('0.0.0.255');
    expect(() => new URL('http://0.0.0.256')).toThrow(TypeError);
    expect(new URL('http://0.0.65535').hostname).toBe('0.0.255.255');
    expect(() => new URL('http://0.0.65536')).toThrow(TypeError);
    expect(new URL('http://0.16777215').hostname).toBe('0.255.255.255');
    expect(() => new URL('http://0.16777216')).toThrow(TypeError);
    expect(new URL('http://4294967295').hostname).toBe('255.255.255.255');
    expect(() => new URL('http://4294967296')).toThrow(TypeError);
  });

  test('urlPortParsing', () => {
    const specialUrl = new URL('http://foo:8000');
    expect(specialUrl.hostname).toBe('foo');
    expect(specialUrl.port).toBe('8000');
    expect(() => new URL('file://foo:8000')).toThrow(TypeError);
    const nonSpecialUrl = new URL('abcd://foo:8000');
    expect(nonSpecialUrl.hostname).toBe('foo');
    expect(nonSpecialUrl.port).toBe('8000');
  });

  test('urlModifications', () => {
    const url = new URL('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
    url.hash = '';
    expect(url.href).toBe('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12');
    url.host = 'qat.baz:8080';
    expect(url.href).toBe('https://foo:bar@qat.baz:8080/qux/quux?foo=bar&baz=12');
    url.hostname = 'foo.bar';
    expect(url.href).toBe('https://foo:bar@foo.bar:8080/qux/quux?foo=bar&baz=12');
    url.password = 'qux';
    expect(url.href).toBe('https://foo:qux@foo.bar:8080/qux/quux?foo=bar&baz=12');
    url.pathname = '/foo/bar%qat';
    expect(url.href).toBe('https://foo:qux@foo.bar:8080/foo/bar%qat?foo=bar&baz=12');
    url.port = '';
    expect(url.href).toBe('https://foo:qux@foo.bar/foo/bar%qat?foo=bar&baz=12');
    url.protocol = 'http:';
    expect(url.href).toBe('http://foo:qux@foo.bar/foo/bar%qat?foo=bar&baz=12');
    url.search = '?foo=bar&foo=baz';
    expect(url.href).toBe('http://foo:qux@foo.bar/foo/bar%qat?foo=bar&foo=baz');
    expect(url.searchParams.getAll('foo')).toEqual(['bar', 'baz']);
    url.username = 'foo@bar';
    expect(url.href).toBe('http://foo%40bar:qux@foo.bar/foo/bar%qat?foo=bar&foo=baz');
    url.searchParams.set('bar', 'qat');
    expect(url.href).toBe('http://foo%40bar:qux@foo.bar/foo/bar%qat?foo=bar&foo=baz&bar=qat');
    url.searchParams.delete('foo');
    expect(url.href).toBe('http://foo%40bar:qux@foo.bar/foo/bar%qat?bar=qat');
    url.searchParams.append('foo', 'bar');
    expect(url.href).toBe('http://foo%40bar:qux@foo.bar/foo/bar%qat?bar=qat&foo=bar');
  });

  test('urlModifyHref', () => {
    const url = new URL('http://example.com/');
    url.href = 'https://foo:bar@example.com:8080/baz/qat#qux';
    expect(url.protocol).toBe('https:');
    expect(url.username).toBe('foo');
    expect(url.password).toBe('bar');
    expect(url.host).toBe('example.com:8080');
    expect(url.hostname).toBe('example.com');
    expect(url.pathname).toBe('/baz/qat');
    expect(url.hash).toBe('#qux');
  });

  test('urlNormalize, urlModifyPathname, urlModifyHash, urlSearchParamsReuse', () => {
    const u0 = new URL('http://example.com');
    expect(u0.pathname).toBe('/');
    expect(u0.href).toBe('http://example.com/');

    const u1 = new URL('http://foo.bar/baz%qat/qux%quux');
    expect(u1.pathname).toBe('/baz%qat/qux%quux');
    const p1 = u1.pathname;
    u1.pathname = p1;
    expect(u1.pathname).toBe('/baz%qat/qux%quux');
    u1.pathname = 'baz#qat qux';
    expect(u1.pathname).toBe('/baz%23qat%20qux');
    const p2 = u1.pathname;
    u1.pathname = p2;
    expect(u1.pathname).toBe('/baz%23qat%20qux');
    u1.pathname = '\\a\\b\\c';
    expect(u1.pathname).toBe('/a/b/c');

    const u2 = new URL('http://foo.bar');
    u2.hash = '%foo bar/qat%qux#bar';
    expect(u2.hash).toBe('#%foo%20bar/qat%qux#bar');
    const h2 = u2.hash;
    u2.hash = h2;
    expect(u2.hash).toBe('#%foo%20bar/qat%qux#bar');

    const u3 = new URL('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
    const sp = u3.searchParams;
    u3.host = 'baz.qat';
    expect(u3.searchParams).toBe(sp);
  });

  test('urlBackSlashes, urlProtocolSlashes, urlRequireHost, urlDriveLetter', () => {
    expect(new URL('https:\\\\foo:bar@baz.qat:8000\\qux\\quux?foo=bar&baz=12#qat').href).toBe(
      'https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat',
    );
    expect(new URL('http:foo').href).toBe('http://foo/');
    expect(new URL('http://foo').href).toBe('http://foo/');
    expect(new URL('file:foo').href).toBe('file:///foo');
    expect(new URL('file://foo').href).toBe('file://foo/');
    expect(new URL('abcd:foo').href).toBe('abcd:foo');
    expect(new URL('abcd://foo').href).toBe('abcd://foo');

    expect(new URL('file:///').href).toBe('file:///');
    for (const bad of ['ftp:///', 'http:///', 'https:///', 'ws:///', 'wss:///']) {
      expect(() => new URL(bad)).toThrow(TypeError);
    }

    expect(new URL('file:///C:').href).toBe('file:///C:');
    expect(new URL('file:///C:/').href).toBe('file:///C:/');
    expect(new URL('file:///C:/..').href).toBe('file:///C:/');
  });

  test('urlHostnameUpperCase, urlEmptyPath, urlPathRepeatedSlashes, urlTrim', () => {
    expect(new URL('http://EXAMPLE.COM').href).toBe('http://example.com/');
    expect(new URL('abcd://EXAMPLE.COM').href).toBe('abcd://EXAMPLE.COM');
    expect(new URL('http://foo').pathname).toBe('/');
    expect(new URL('file://foo').pathname).toBe('/');
    expect(new URL('abcd://foo').pathname).toBe('');
    expect(new URL('http://foo//bar//').pathname).toBe('//bar//');
    expect(new URL('file://foo///bar//').pathname).toBe('///bar//');
    expect(new URL('abcd://foo//bar//').pathname).toBe('//bar//');
    expect(new URL(' http://example.com  ').href).toBe('http://example.com/');
  });

  test('urlEncoding', () => {
    expect(new URL('http://a !$&*()=,;+\'"@example.com').username).toBe("a%20!$&*()%3D,%3B+'%22");
    expect(new URL('http://:a !$&*()=,;+\'"@example.com').password).toBe("a%20!$&*()%3D,%3B+'%22");
    expect(new URL('http://mañana/c?d#e').hostname).toBe('xn--maana-pta');
    expect(new URL('abcd://mañana/c?d#e').hostname).toBe('ma%C3%B1ana');
    expect(new URL('http://example.com/a ~!@$&*()=:/,;+\'"\\').pathname).toBe("/a%20~!@$&*()=:/,;+'%22/");
    expect(new URL('http://example.com?a ~!@$&*()=:/,;?+\'"\\').search).toBe('?a%20~!@$&*()=:/,;?+%27%22\\');
    expect(new URL('abcd://example.com?a ~!@$&*()=:/,;?+\'"\\').search).toBe("?a%20~!@$&*()=:/,;?+'%22\\");
    expect(new URL('http://example.com#a ~!@#$&*()=:/,;?+\'"\\').hash).toBe("#a%20~!@#$&*()=:/,;?+'%22\\");
  });

  test('urlBase, urlDriveLetterBase, urlSameProtocolBase', () => {
    expect(new URL('d', new URL('http://foo/a?b#c')).href).toBe('http://foo/d');
    expect(new URL('', 'http://foo/a/b?c#d').href).toBe('http://foo/a/b?c');
    expect(new URL('', 'file://foo/a/b?c#d').href).toBe('file://foo/a/b?c');
    expect(new URL('', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/a/b?c');
    expect(new URL('#e', 'http://foo/a/b?c#d').href).toBe('http://foo/a/b?c#e');
    expect(new URL('#e', 'file://foo/a/b?c#d').href).toBe('file://foo/a/b?c#e');
    expect(new URL('#e', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/a/b?c#e');
    expect(new URL('?e', 'http://foo/a/b?c#d').href).toBe('http://foo/a/b?e');
    expect(new URL('?e', 'file://foo/a/b?c#d').href).toBe('file://foo/a/b?e');
    expect(new URL('?e', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/a/b?e');
    expect(new URL('e', 'http://foo/a/b?c#d').href).toBe('http://foo/a/e');
    expect(new URL('e', 'file://foo/a/b?c#d').href).toBe('file://foo/a/e');
    expect(new URL('e', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/a/e');
    expect(new URL('.', 'http://foo/a/b?c#d').href).toBe('http://foo/a/');
    expect(new URL('.', 'file://foo/a/b?c#d').href).toBe('file://foo/a/');
    expect(new URL('.', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/a/');
    expect(new URL('..', 'http://foo/a/b?c#d').href).toBe('http://foo/');
    expect(new URL('..', 'file://foo/a/b?c#d').href).toBe('file://foo/');
    expect(new URL('..', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/');
    expect(new URL('/e', 'http://foo/a/b?c#d').href).toBe('http://foo/e');
    expect(new URL('/e', 'file://foo/a/b?c#d').href).toBe('file://foo/e');
    expect(new URL('/e', 'abcd://foo/a/b?c#d').href).toBe('abcd://foo/e');
    expect(new URL('//bar', 'http://foo/a/b?c#d').href).toBe('http://bar/');
    expect(new URL('//bar', 'file://foo/a/b?c#d').href).toBe('file://bar/');
    expect(new URL('//bar', 'abcd://foo/a/b?c#d').href).toBe('abcd://bar');
    expect(new URL('efgh:', 'http://foo/a/b?c#d').href).toBe('efgh:');
    expect(new URL('efgh:', 'file://foo/a/b?c#d').href).toBe('efgh:');
    expect(new URL('efgh:', 'abcd://foo/a/b?c#d').href).toBe('efgh:');
    expect(new URL('/foo', 'abcd:/').href).toBe('abcd:/foo');

    expect(new URL('/b', 'file:///C:/a/b').href).toBe('file:///C:/b');
    expect(new URL('/D:', 'file:///C:/a/b').href).toBe('file:///D:');

    expect(new URL('http:', 'http://foo/a').href).toBe('http://foo/a');
    expect(new URL('file:', 'file://foo/a').href).toBe('file://foo/a');
    expect(new URL('abcd:', 'abcd://foo/a').href).toBe('abcd:');
    expect(new URL('http:b', 'http://foo/a').href).toBe('http://foo/b');
    expect(new URL('file:b', 'file://foo/a').href).toBe('file://foo/b');
    expect(new URL('abcd:b', 'abcd://foo/a').href).toBe('abcd:b');
  });

  test('searchParams mutation removes question mark, ports, identity & URL-as-input', () => {
    const u1 = new URL('http://example.com/?param1&param2');
    u1.searchParams.delete('param1');
    u1.searchParams.delete('param2');
    expect(u1.href).toBe('http://example.com/');
    expect(u1.search).toBe('');

    const u2 = new URL('http://example.com/?');
    expect(u2.href).toBe('http://example.com/?');
    u2.searchParams.delete('param1');
    expect(u2.href).toBe('http://example.com/');
    expect(u2.search).toBe('');

    const u3 = new URL('http://example.com/?');
    expect(u3.href).toBe('http://example.com/?');
    u3.searchParams.sort();
    expect(u3.href).toBe('http://example.com/');
    expect(u3.search).toBe('');

    const about = new URL('about:blank');
    expect(about.href).toBe('about:blank');
    expect(about.protocol).toBe('about:');
    expect(about.origin).toBe('null');

    for (const bad of [
      `https://baz.qat:${2 ** 16}`,
      'https://baz.qat:-32',
      'https://baz.qat:deno',
      'https://baz.qat:9land',
      'https://baz.qat:10.5',
    ]) {
      expect(() => new URL(bad)).toThrow(TypeError);
    }
    expect(new URL('https://baz.qat:65535').port).toBe('65535');
    expect(new URL('https://baz.qat:0').port).toBe('0');

    const p = new URL('https://deno.land:3000');
    p.port = `${2 ** 16}`;
    expect(p.port).toBe('3000');

    const ftp = new URL('ftp://baz.qat:21');
    expect(ftp.port).toBe('');
    ftp.port = '3500';
    expect(ftp.port).toBe('3500');
    ftp.port = '21';
    expect(ftp.port).toBe('');
    ftp.protocol = 'http';
    expect(ftp.port).toBe('');

    const https = new URL('https://baz.qat:443');
    expect(https.port).toBe('');
    https.port = '3500';
    expect(https.port).toBe('3500');
    https.port = '443';
    expect(https.port).toBe('');
    https.protocol = 'http';
    expect(https.port).toBe('');

    const a = new URL('http://google.com/');
    const b = new URL(a);
    b.port = '123';
    expect(a.port).toBe('');
    expect(b.port).toBe('123');

    const id = new URL('http://foo.com/');
    const sp1 = id.searchParams;
    id.href = 'http://bar.com/?baz=42';
    expect(id.searchParams).toBe(sp1);
    expect(sp1.get('baz')).toBe('42');

    const cloned = new URL(new URL('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat'));
    expect(cloned.href).toBe('https://foo:bar@baz.qat:8000/qux/quux?foo=bar&baz=12#qat');
  });
});

// ------------------------------------------------------------------ Ported from Bun deno/url/urlsearchparams.test.ts

describe('Deno urlsearchparams.test.ts conformance', () => {
  test('encoding special characters matches application/x-www-form-urlencoded', () => {
    expect(new URLSearchParams({ str: 'this string has spaces in it' }).toString()).toBe(
      'str=this+string+has+spaces+in+it',
    );
    expect(new URLSearchParams([['str', 'hello, world!']]).toString()).toBe('str=hello%2C+world%21');
    expect(new URLSearchParams([['str', "'hello world'"]]).toString()).toBe('str=%27hello+world%27');
    expect(new URLSearchParams([['str', '(hello world)']]).toString()).toBe('str=%28hello+world%29');
    expect(new URLSearchParams([['str', 'hello~world']]).toString()).toBe('str=hello%7Eworld');
    expect(new URLSearchParams('c=4&a=2&b=3&%C3%A1=1').toString()).toBe('c=4&a=2&b=3&%C3%A1=1');
    expect(new URLSearchParams({ linefeed: '\n', tab: '\t' }).toString()).toBe('linefeed=%0A&tab=%09');
  });

  test('plus character and malformed percent escapes', () => {
    let params = new URLSearchParams('q=a+b');
    expect(params.toString()).toBe('q=a+b');
    expect(params.get('q')).toBe('a b');
    params = new URLSearchParams('q=a+b+c');
    expect(params.toString()).toBe('q=a+b+c');
    expect(params.get('q')).toBe('a b c');

    params = new URLSearchParams('id=0&value=%');
    expect(params.get('id')).toBe('0');
    expect(params.get('value')).toBe('%');
    expect(new URLSearchParams('b=%2sf%2a').get('b')).toBe('%2sf*');
    expect(new URLSearchParams('b=%2%2af%2a').get('b')).toBe('%2*f*');
    expect(new URLSearchParams('b=%%2a').get('b')).toBe('%*');
  });

  test('constructor overloads, CRUD, sort, forEach, missing name/value/pair', () => {
    expect(
      new URLSearchParams([
        ['a', '54'],
        ['b', 'true'],
      ]).toString(),
    ).toBe('a=54&b=true');
    expect(new URLSearchParams({ a: '54', b: 'true' }).toString()).toBe('a=54&b=true');
    const p1 = new URLSearchParams('a=b');
    expect(new URLSearchParams(p1).toString()).toBe('a=b');

    const p = new URLSearchParams();
    p.append('a', 'true');
    expect(p.toString()).toBe('a=true');

    const d = new URLSearchParams('a=54&b=true');
    d.delete('b');
    expect(d.toString()).toBe('a=54');

    const multi = new URLSearchParams('a=54&b=true&a=true');
    expect(multi.getAll('a')).toEqual(['54', 'true']);
    expect(multi.getAll('b')).toEqual(['true']);
    expect(multi.getAll('c')).toEqual([]);
    expect(multi.get('a')).toBe('54');
    expect(multi.get('b')).toBe('true');
    expect(multi.get('c')).toBeNull();
    expect(multi.has('a')).toBe(true);
    expect(multi.has('b')).toBe(true);
    expect(multi.has('c')).toBe(false);

    multi.set('a', 'false');
    expect(multi.toString()).toBe('a=false&b=true');
    multi.set('c', 'foo');
    expect(multi.toString()).toBe('a=false&b=true&c=foo');

    const sorted = new URLSearchParams('c=4&a=2&b=3&a=1');
    sorted.sort();
    expect(sorted.toString()).toBe('a=2&a=1&b=3&c=4');

    const init = [
      ['a', '54'],
      ['b', 'true'],
    ];
    const fe = new URLSearchParams(init);
    let callNum = 0;
    fe.forEach((value, key, parent) => {
      expect(parent).toBe(fe);
      expect(value).toBe(init[callNum][1]);
      expect(key).toBe(init[callNum][0]);
      callNum++;
    });
    expect(callNum).toBe(2);

    expect(new URLSearchParams('=4').get('')).toBe('4');
    expect(new URLSearchParams('=4').toString()).toBe('=4');
    expect(new URLSearchParams('4=').get('4')).toBe('');
    expect(new URLSearchParams('4=').toString()).toBe('4=');
    expect(new URLSearchParams('4').get('4')).toBe('');
    expect(new URLSearchParams('4').toString()).toBe('4=');
    expect(new URLSearchParams('c=4&&a=54&').toString()).toBe('c=4&a=54');
  });

  test('tuple length validation and method argument count checks', () => {
    expect(() => new URLSearchParams([['1']] as any)).toThrow(TypeError);
    expect(() => new URLSearchParams([['1', '2', '3']] as any)).toThrow(TypeError);
    for (const method of ['delete', 'getAll', 'get', 'has', 'forEach', 'append', 'set'] as const) {
      const sp = new URLSearchParams();
      expect(() => (sp as any)[method]()).toThrow(TypeError);
    }
    for (const method of ['append', 'set'] as const) {
      const sp = new URLSearchParams();
      expect(() => (sp as any)[method]('foo')).toThrow(TypeError);
    }
  });

  test('custom Symbol.iterator and subclass overrides', () => {
    const params = new URLSearchParams();
    (params as any)[Symbol.iterator] = function* () {
      yield ['a', 'b'];
    };
    expect(new URLSearchParams(params).get('a')).toBe('b');

    const iterObj: any = {
      *[Symbol.iterator]() {
        yield [1, 2];
      },
    };
    expect(new URLSearchParams(iterObj).get('1')).toBe('2');

    let overriddenAppendCalls = 0;
    class CustomSearchParams extends URLSearchParams {
      append(name: string, value: string) {
        overriddenAppendCalls++;
        super.append(name, value);
      }
    }
    new CustomSearchParams('foo=bar');
    new CustomSearchParams([['foo', 'bar']]);
    new CustomSearchParams(new CustomSearchParams({ foo: 'bar' }));
    new CustomSearchParams().set('foo', 'bar');
    expect(overriddenAppendCalls).toBe(0);

    class CustomEntriesParams extends URLSearchParams {
      *entries(): Generator<[string, string], void, unknown> {
        yield* [];
      }
    }
    let loopCount = 0;
    new CustomEntriesParams({ foo: 'bar' }).forEach(() => {
      loopCount++;
    });
    expect(loopCount).toBe(1);
  });
});

// ------------------------------------------------------------------ Ported from Bun web/html/URLSearchParams.test.ts

describe('Bun web/html/URLSearchParams.test.ts conformance', () => {
  test('size property descriptor is configurable and enumerable', () => {
    const descriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, 'size');
    expect(descriptor).toBeDefined();
    expect(descriptor!.configurable).toBe(true);
    expect(descriptor!.enumerable).toBe(true);
  });

  test('.delete() and .has() two-argument semantics', () => {
    const p1 = new URLSearchParams('a=1&a=2&b=3');
    p1.delete('a', 1 as any);
    p1.delete('b', undefined);
    expect(p1 + '').toBe('a=2');

    const p2 = new URLSearchParams('a=1&a=2&b=3');
    expect(p2.has('a', 1 as any)).toBe(true);
    expect(p2.has('a', 2 as any)).toBe(true);
    expect(p2.has('a', 3 as any)).toBe(false);
    expect(p2.has('b', 3 as any)).toBe(true);
    expect(p2.has('b', 4 as any)).toBe(false);
    expect(p2.has('b', undefined)).toBe(true);
  });

  test('USVString conversion of lone surrogates across all methods and URL sync', () => {
    const loneHigh = 'a\uD800b';
    const loneLow = 'a\uDC00b';
    const replaced = 'a\uFFFDb';

    const params = new URLSearchParams();
    params.append(loneHigh, '1');
    params.append(loneHigh, '2');
    expect([...params]).toEqual([
      [replaced, '1'],
      [replaced, '2'],
    ]);
    expect(params.has(loneHigh)).toBe(true);
    expect(params.get(loneHigh)).toBe('1');
    expect(params.getAll(loneHigh)).toEqual(['1', '2']);
    expect(params.has(replaced)).toBe(true);
    expect(params.get(replaced)).toBe('1');
    expect(params.getAll(replaced)).toEqual(['1', '2']);

    const p2 = new URLSearchParams();
    p2.append(loneLow, 'low');
    expect(p2.get(loneLow)).toBe('low');
    expect(p2.get(loneHigh)).toBe('low');
    expect(p2.has(loneHigh)).toBe(true);

    const p3 = new URLSearchParams();
    p3.append('k', loneHigh);
    expect(p3.get('k')).toBe(replaced);
    expect(p3.has('k', loneHigh)).toBe(true);
    expect(p3.has('k', replaced)).toBe(true);

    const p4 = new URLSearchParams();
    p4.append(loneHigh, '1');
    p4.set(loneHigh, '2');
    expect([...p4]).toEqual([[replaced, '2']]);
    p4.delete(loneHigh);
    expect(p4.size).toBe(0);

    const p5 = new URLSearchParams();
    p5.append(loneHigh, '1');
    expect(p5.toString()).toBe('a%EF%BF%BDb=1');
    expect(new URLSearchParams(p5.toString()).get(loneHigh)).toBe('1');

    const url = new URL('https://example.com/');
    url.searchParams.append(loneHigh, '1');
    expect(url.search).toBe('?a%EF%BF%BDb=1');
    expect(url.searchParams.get(loneHigh)).toBe('1');

    const p6 = new URLSearchParams();
    p6.append('\u{1F600}', 'emoji');
    expect(p6.has('\u{1F600}')).toBe(true);
    expect(p6.get('\u{1F600}')).toBe('emoji');
    expect(p6.get('\uFFFD')).toBeNull();
    expect(p6.toString()).toBe('%F0%9F%98%80=emoji');
  });

  test('record conversion: private fields ignored, Reflect.ownKeys order, interleaved Get & enumerability', () => {
    class ReturnsItsArgument {
      constructor(object: object) {
        return object;
      }
    }
    class Stamp extends ReturnsItsArgument {
      #field = 'private';
      getField() {
        return this.#field;
      }
    }
    const stamped = { a: '1' };
    new Stamp(stamped);
    expect([...new URLSearchParams(stamped)]).toEqual([['a', '1']]);

    // Symbol key comes after string keys in Reflect.ownKeys order.
    const a = {
      toString() {
        throw new RangeError('a');
      },
    };
    expect(() => new URLSearchParams({ [Symbol()]: '1', a } as any)).toThrow(new RangeError('a'));
    // Standalone enumerable Symbol key throws TypeError per WebIDL ToString.
    expect(() => new URLSearchParams({ [Symbol('k')]: '1' } as any)).toThrow(TypeError);
    expect(() => new URLSearchParams(Symbol('x') as any)).toThrow(TypeError);
    expect(() => new URL(Symbol('x') as any)).toThrow(TypeError);

    // Whether a property is enumerable is asked at its turn.
    const record: any = {
      a: {
        toString: () => {
          Object.defineProperty(record, 'b', { enumerable: true });
          return '1';
        },
      },
    };
    Object.defineProperty(record, 'b', { value: '2', configurable: true });
    expect([...new URLSearchParams(record)]).toEqual([
      ['a', '1'],
      ['b', '2'],
    ]);

    // Mutations made by value's toString() are observed by subsequent keys.
    const interleaved: any = {
      first: {
        toString() {
          interleaved.second = 'replaced';
          delete interleaved.third;
          return '1';
        },
      },
      second: '2',
      third: '3',
    };
    const p = new URLSearchParams(interleaved);
    expect(p.get('first')).toBe('1');
    expect(p.get('second')).toBe('replaced');
    expect(p.get('third')).toBeNull();
  });

  test('sort() orders by UTF-16 code units across lengths and widths', () => {
    const names: string[] = [];
    for (let length = 0; length <= 12; length++) {
      for (let at = 0; at < length; at++) {
        for (const unit of ['\0', 'b', '\xff', '\u0100']) {
          names.push('a'.repeat(at) + unit + 'a'.repeat(length - at - 1));
        }
      }
    }
    names.push(...Array.from({ length: 13 }, (_, l) => 'a'.repeat(l)));
    const params = new URLSearchParams(
      names
        .slice()
        .reverse()
        .map((name) => [name, '']),
    );
    params.sort();
    expect([...params.keys()]).toEqual(names.slice().sort());
  });

  test('decodes and encodes at any distance between escapes', () => {
    for (let length = 0; length < 40; length++) {
      const plain = 'ab+'.repeat(Math.ceil(length / 3)).slice(0, length);
      for (const [escape, decoded] of [
        ['%2B', '+'],
        ['%C3%A9', 'é'],
        ['%', '%'],
        ['%zz', '%zz'],
        ['%C3%28', '\uFFFD('],
      ]) {
        const parts = ['x' + plain, 'y' + plain, 'z' + plain];
        const text = 'a=' + parts.join(escape);
        expect(new URLSearchParams(text).get('a')).toBe(parts.map((it) => it.replaceAll('+', ' ')).join(decoded));
      }
    }
  });

  // Ported from Bun web/html/URLSearchParams.test.ts lines 560-572
  test('encodes at any distance between escapes (0..139 sweep)', () => {
    const actual: string[] = [];
    const expected: string[] = [];
    for (let length = 0; length < 140; length++) {
      const plain = Buffer.alloc(length, 'ab').toString();
      for (const escaped of [' ', '&', 'é', '€', '😀']) {
        const value = [plain, plain, ''].join(escaped);
        const pair = 'a=' + encodeURIComponent(value);
        actual.push(new URLSearchParams({ a: value }).toString());
        expected.push(pair.replaceAll('%20', '+'));
      }
    }
    expect(actual).toEqual(expected);
  });

  // Ported from Bun web/html/URLSearchParams.test.ts lines 445-485
  test('matches only identical code units and preserves wide/narrow keys up to 300 chars', () => {
    const wide = (text: string) => Buffer.from(text, 'utf16le').toString('utf16le');
    const letters = (length: number) => 'a'.repeat(length);

    for (const length of [1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 32, 33, 128, 129, 200]) {
      const name = letters(length);
      for (const list of [new URLSearchParams([[name, '']]), new URLSearchParams([[wide(name), '']])]) {
        expect([list.has(letters(length)), list.has(wide(name))]).toEqual([true, true]);
        for (const unit of ['b', '\u0161', '\u6100']) {
          const others = Array.from({ length }, (_, at) => name.slice(0, at) + unit + name.slice(at + 1));
          expect(others.filter((other) => list.has(other) || list.has(wide(other)))).toEqual([]);
        }
      }
    }

    const texts = ['', 'a', '\xff', '\u0100', '\u3042', 'ab', '\u3042\u3044', letters(300)];
    const pairs: [string, string][] = texts.flatMap((text) => [
      [text, text],
      [text + '=', wide(text)],
    ]);
    pairs.push([wide('b'), wide('c')]);
    const list = new URLSearchParams(pairs);
    const each: [string, string][] = [];
    list.forEach((value, name) => each.push([name, value]));
    expect({
      get: pairs.map(([name]) => [list.get(name), list.get(name)]),
      entries: [...list],
      keys: [...list.keys()],
      values: [...list.values()],
      each,
    }).toEqual({
      get: pairs.map(([, value]) => [value, value]),
      entries: pairs,
      keys: pairs.map(([name]) => name),
      values: pairs.map(([, value]) => value),
      each: pairs,
    });
  });
});

// ------------------------------------------------------------------ Ported from Bun web/url/url.test.ts

describe('Bun web/url/url.test.ts conformance', () => {
  test('ERR_INVALID_URL carries input and optional base', () => {
    expect(() => new URL('')).toThrow('Invalid URL');
    expect(() => new URL(' ')).toThrow('Invalid URL');
    expect(() => new URL('boop', 'http!/example.com')).toThrow('Invalid URL');

    try {
      new URL('//[', 'http://x');
      assert.fail('should throw');
    } catch (e: any) {
      expect(e).toBeInstanceOf(TypeError);
      expect(e.code).toBe('ERR_INVALID_URL');
      expect(e.input).toBe('//[');
      expect(e.base).toBe('http://x');
    }

    try {
      new URL('boop', 'http!/example.com');
      assert.fail('should throw');
    } catch (e: any) {
      expect(e.code).toBe('ERR_INVALID_URL');
      expect(e.input).toBe('boop');
      expect(e.base).toBe('http!/example.com');
    }

    try {
      new URL('::');
      assert.fail('should throw');
    } catch (e: any) {
      expect(e.input).toBe('::');
      expect('base' in e).toBe(false);
    }

    const u = new URL('http://x');
    try {
      u.href = '::';
      assert.fail('should throw');
    } catch (e: any) {
      expect(e.input).toBe('::');
      expect('base' in e).toBe(false);
    }
  });

  test('origins for special, non-special, and blob URLs (WHATWG spec)', () => {
    const cases: [string, string, string][] = [
      ['https://example.com', 'https:', 'https://example.com'],
      ['about:blank', 'about:', 'null'],
      ['http://example.com', 'http:', 'http://example.com'],
      ['ftp://example.com', 'ftp:', 'ftp://example.com'],
      ['file://example.com', 'file:', 'null'],
      ['ws://example.com', 'ws:', 'ws://example.com'],
      ['wss://example.com', 'wss:', 'wss://example.com'],
      ['kekjafek://example.com', 'kekjafek:', 'null'],
      ['data:text/plain,Hello%2C%20World!', 'data:', 'null'],
      ['blob://example.com', 'blob:', 'null'],
      ["javascript:alert('Hello World!')", 'javascript:', 'null'],
      ['mailto:', 'mailto:', 'null'],
      ['blob:https://example.com/1234-5678', 'blob:', 'https://example.com'],
      ['blob:http://example.com:8080/1234', 'blob:', 'http://example.com:8080'],
      ['blob:http://example.com:80/1234', 'blob:', 'http://example.com'],
      ['blob:file://text.txt', 'blob:', 'null'],
      ['blob:kjka://example.com', 'blob:', 'null'],
      ['blob:blob://example.com', 'blob:', 'null'],
      ['blob:ws://example.com', 'blob:', 'null'],
      ['blob:ftp://host/path', 'blob:', 'null'],
      ['blob:file:///folder/else/text.txt', 'blob:', 'null'],
    ];
    for (const [input, protocol, origin] of cases) {
      const u = new URL(input);
      expect(u.protocol).toBe(protocol);
      expect(u.origin).toBe(origin);
    }
  });

  test('opaque hosts vs special-scheme IDNA / Punycode hosts', () => {
    expect(new URL('foo://\u1E9E.com/').href).toBe('foo://%E1%BA%9E.com/');
    expect(new URL('foo://a\u180Eb/').href).toBe('foo://a%E1%A0%8Eb/');
    const u = new URL('foo://x/');
    u.hostname = '\u1E9E';
    expect(u.hostname).toBe('%E1%BA%9E');
    expect(() => new URL('http://[::\u180E1]/')).toThrow(TypeError);
    expect(() => new URL('http://foo:8\u180E0/')).toThrow(TypeError);
    const h1 = new URL('http://x/');
    h1.host = 'foo:8\u206A0';
    expect(h1.port).toBe('8');

    expect(new URL('http://\u1E9E.com/').href).toBe('http://xn--zca.com/');
    expect(new URL('file://\u1E9E/x').host).toBe('xn--zca');
    expect(new URL('http://foo\u180E:80/').href).toBe('http://foo/');
    const h = new URL('http://x/');
    h.host = 'foo\u1E9E:81';
    expect(h.host).toBe('xn--foo-7ka:81');
    const hn = new URL('http://x/');
    hn.hostname = '\u04C0.com';
    expect(hn.hostname).toBe('xn--s5a.com');
    expect(new URL('https://한국.kr/경로').hostname).toBe('xn--3e0b707e.kr');
  });

  test('rejects invalid punycode labels and accepts valid punycode labels', () => {
    for (const input of [
      'https://xn--a.com/',
      'https://XN--a.com/',
      'https://x%6E--a.com/',
      'https://x\tn--a.com/',
      'https://xn-\n-a/',
      'https://xn-\r-a/',
      '  https://xn--a/',
      'https:xn--a/',
      'https:\\\\u:p@xn--a\\p',
    ]) {
      expect(() => new URL(input)).toThrow(TypeError);
      expect(URL.canParse(input)).toBe(false);
      expect(URL.parse(input)).toBeNull();
    }

    expect(new URL('xn--a', 'https://example.com/').href).toBe('https://example.com/xn--a');
    expect(URL.canParse('/p', 'https://x%6E--a.com/')).toBe(false);
    expect(URL.canParse('//xn--a/p', 'https://example.com/')).toBe(false);
    expect(new URL('https://xn--ls8h.com/?q=%E3%81#xn--a').href).toBe('https://xn--ls8h.com/?q=%E3%81#xn--a');
    expect(new URL('https://\u{1F4A9}.com/p%20q?xn--a').hostname).toBe('xn--ls8h.com');
    expect(new URL('https://\u{1F4A9}.com/xn--a/%41').pathname).toBe('/xn--a/%41');

    const cases: [string, boolean][] = [
      ['https://xn--ls8h.com/', true],
      ['https://XN--LS8H.com/', true],
      ['https://foo.xn--nxasmq6b/', true],
      ['https://xn--mgbh0fb.xn--kgbechtv/', true],
      ['https://ab--cd.com/', true],
      ['https://xn--53h.example/', true],
      ['https://xn--a.com/', false],
      ['https://xn--/', false],
      ['https://xn---.com/', false],
      ['https://xn--ascii-.com/', false],
      ['https://xn--1ug.com/', false],
      ['https://xn--u-ccb.com/', false],
      ['https://xn--0.com/', false],
      ['https://xn--9999999999999999999999999b/', false],
      ['https://xn--a-b.com/', false],
    ];
    for (const [input, ok] of cases) {
      expect([input, URL.canParse(input)]).toEqual([input, ok]);
      expect([input, URL.parse(input)?.href ?? null]).toEqual([input, ok ? input.toLowerCase() : null]);
    }
  });

  test('URL.canParse and URL.parse with various inputs and bases', () => {
    const cases: [any, any, boolean][] = [
      [undefined, undefined, false],
      ['a:b', undefined, true],
      [undefined, 'a:b', false],
      ['a:/b', undefined, true],
      [undefined, 'a:/b', true],
      ['https://test:test', undefined, false],
      ['a', 'https://b/', true],
    ];
    for (const [input, base, expected] of cases) {
      expect(URL.canParse(input, base)).toBe(expected);
      expect(URL.parse(input, base) !== null).toBe(expected);
    }
  });

  test('/. pathname guard on null-host non-opaque URLs', () => {
    const u1 = new URL('foo:/.//?x');
    expect(u1.href).toBe('foo:/.//?x');
    expect(u1.pathname).toBe('//');
    expect(u1.search).toBe('?x');
    expect(u1.host).toBe('');

    const u2 = new URL('foo:/.foo');
    expect(u2.href).toBe('foo:/.foo');
    expect(u2.pathname).toBe('/.foo');
  });

  test('url.searchParams lazy href sync and O(N) performance for 10,000 appends', () => {
    const u = new URL('http://user:pw@host:81/path?initial=1#frag');
    const sp = u.searchParams;
    sp.append('a', '1');
    sp.append('b', '2');
    sp.set('initial', 'x');
    expect({
      href: u.href,
      search: u.search,
      toString: u.toString(),
      toJSON: u.toJSON(),
      hash: u.hash,
      pathname: u.pathname,
      protocol: u.protocol,
      origin: u.origin,
      username: u.username,
      password: u.password,
      host: u.host,
      hostname: u.hostname,
      port: u.port,
      spSize: sp.size,
      spString: sp.toString(),
    }).toEqual({
      href: 'http://user:pw@host:81/path?initial=x&a=1&b=2#frag',
      search: '?initial=x&a=1&b=2',
      toString: 'http://user:pw@host:81/path?initial=x&a=1&b=2#frag',
      toJSON: 'http://user:pw@host:81/path?initial=x&a=1&b=2#frag',
      hash: '#frag',
      pathname: '/path',
      protocol: 'http:',
      origin: 'http://host:81',
      username: 'user',
      password: 'pw',
      host: 'host:81',
      hostname: 'host',
      port: '81',
      spSize: 3,
      spString: 'initial=x&a=1&b=2',
    });

    sp.append('c', '3');
    u.pathname = '/p2';
    expect({ href: u.href, get: sp.get('c') }).toEqual({
      href: 'http://user:pw@host:81/p2?initial=x&a=1&b=2&c=3#frag',
      get: '3',
    });

    sp.set('d', '4');
    u.hash = '#h2';
    expect(u.href).toBe('http://user:pw@host:81/p2?initial=x&a=1&b=2&c=3&d=4#h2');

    sp.append('dropped', 'y');
    u.search = '?only=1';
    expect({ href: u.href, entries: [...sp] }).toEqual({
      href: 'http://user:pw@host:81/p2?only=1#h2',
      entries: [['only', '1']],
    });

    sp.append('dropped', 'z');
    u.href = 'https://other/?n=v';
    expect({ href: u.href, entries: [...sp] }).toEqual({
      href: 'https://other/?n=v',
      entries: [['n', 'v']],
    });

    sp.delete('n');
    expect({ href: u.href, search: u.search, size: sp.size }).toEqual({
      href: 'https://other/',
      search: '',
      size: 0,
    });

    sp.append('z', '1');
    sp.append('a', '2');
    sp.sort();
    expect(u.search).toBe('?a=2&z=1');

    // O(N) scaling check: 10,000 appends completes rapidly.
    const big = new URL('http://h/');
    const start = performance.now();
    for (let i = 0; i < 10_000; i++) big.searchParams.append('k' + i, 'v' + i);
    const href = big.href;
    expect(big.searchParams.size).toBe(10_000);
    expect(href.startsWith('http://h/?k0=v0&')).toBe(true);
    expect(href.endsWith('&k9999=v9999')).toBe(true);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

// ------------------------------------------------------------------ WPT url-constructor & setter parity matrix (cross-checked against Node's WHATWG URL)

describe('WPT url-constructor & setters parity against WHATWG reference', () => {
  const componentKeys = [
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
    'hash',
  ] as const;

  const wptCases: [string, string | undefined][] = [
    // Leading/trailing C0 controls & space, internal tabs & newlines
    ['\x00\x01\x1f https://ex\tamp\nle.co\rm/a\tb\nc\rd?x\t=1#h\n1 \x1f\x00', undefined],
    // Percent encoding preservation (never double-encode % or strip %2520)
    ['http://example.com/%2520/%2e/%2e%2e/a?b=%2520#c%2520', undefined],
    // Dot segments & %2e variants
    ['http://example.com/a/b/c/./../../g', undefined],
    ['http://example.com/a/b/%2e/%2e%2e/c', undefined],
    ['http://example.com/a/b/.%2e/c', undefined],
    ['http://example.com/a/b/%2e./c', undefined],
    ['http://example.com/a/b/%2E%2e', undefined],
    ['http://example.com/a/b/%2e', undefined],
    ['http://example.com/..', undefined],
    ['http://example.com/.', undefined],
    // Special schemes & default port stripping
    ['http://example.com:80/', undefined],
    ['https://example.com:443/', undefined],
    ['ws://example.com:80/', undefined],
    ['wss://example.com:443/', undefined],
    ['ftp://example.com:21/', undefined],
    ['http://example.com:00080/', undefined],
    ['http://example.com:000081/', undefined],
    ['http://example.com:/', undefined],
    ['custom://example.com:80/', undefined],
    // Credentials & multiple '@'
    ['http://a@b@c.com/', undefined],
    ['http://user:pass:word@example.com/', undefined],
    ['http://:pass@example.com/', undefined],
    ['http://user:@example.com/', undefined],
    ['http://@example.com/', undefined],
    ['http://user@', undefined],
    // IPv4 decimal / octal / hex / trailing dot / invalid
    ['http://127.0.0.1/', undefined],
    ['http://127.0.0.1./', undefined],
    ['http://127.0.0.1../', undefined],
    ['http://0x7f.0.0.1/', undefined],
    ['http://0177.0.0.1/', undefined],
    ['http://0x7f000001/', undefined],
    ['http://0x/', undefined],
    ['http://0x.0x/', undefined],
    ['http://08/', undefined],
    ['http://1.2.3.4.5/', undefined],
    ['http://256.1.1.1/', undefined],
    // IPv6 compression, embedded IPv4, invalid IPv6
    ['http://[::]/', undefined],
    ['http://[::1]/', undefined],
    ['http://[0:0:0:0:0:0:0:1]/', undefined],
    ['http://[1:0:2:0:3:0:4:0]/', undefined],
    ['http://[0:f:0:0:f:f:0:0]/', undefined],
    ['http://[::ffff:192.0.2.128]/', undefined],
    ['http://[::127.0.0.1]/', undefined],
    ['http://[::01.2.3.4]/', undefined],
    ['http://[1::2::3]/', undefined],
    ['http://[1:2:3:4:5:6:7:8:9]/', undefined],
    ['http://[1:2:3]/', undefined],
    ['http://[::1', undefined],
    ['http://[::1]extra/', undefined],
    ['http://[1:2:3:4:5:6:7:8:]/', undefined],
    // file: scheme & Windows drive letters & localhost
    ['file:///a/b/c', undefined],
    ['file://localhost/a/b', undefined],
    ['file://LOCALHOST/a/b', undefined],
    ['file://C|/a/b', undefined],
    ['file:/C|/a/b', undefined],
    ['file:///C|/a/b', undefined],
    ['file://foo/C|', undefined],
    ['file://foo/a/b', undefined],
    ['file:///', undefined],
    ['file://', undefined],
    ['file:', undefined],
    ['/x/y', 'file:///C:/a/b'],
    ['D:/x', 'file:///C:/a/b'],
    ['c|', 'file:///C:/a/b'],
    ['..', 'file:///C:/a'],
    ['../..', 'file:///C:/a'],
    // Non-special & opaque paths
    ['data:text/plain;base64,SGVsbG8=', undefined],
    ['mailto:user@example.com?subject=hi', undefined],
    ['opaque:foo bar?q#h', undefined],
    ['opaque:foo ?q', undefined],
    ['opaque:foo #h', undefined],
    ['#frag', 'data:text/plain,hi'],
    ['?q', 'data:text/plain,hi'],
    ['rel', 'data:text/plain,hi'],
    ['foo://host/a/b', undefined],
    ['foo:///a/b', undefined],
    ['foo:/a/b', undefined],
    ['foo:/.//a', undefined],
    // Relative resolution with base
    ['//other.com/x', 'https://example.com/a/b?q=1#h'],
    ['\\\\other.com\\x', 'https://example.com/a/b?q=1#h'],
    ['\\\\other.com\\x', 'foo://example.com/a/b'],
    ['/root/path', 'https://example.com/a/b?q=1#h'],
    ['rel/path', 'https://example.com/a/b?q=1#h'],
    ['../up', 'https://example.com/a/b/c'],
    ['?newq', 'https://example.com/a/b?old#h'],
    ['#newh', 'https://example.com/a/b?old#h'],
    ['', 'https://example.com/a/b?old#h'],
    ['http:rel', 'http://example.com/a/b'],
    ['https:rel', 'http://example.com/a/b'],
    // Query & fragment edge cases
    ['http://example.com/?', undefined],
    ['http://example.com/#', undefined],
    ['http://example.com/?#', undefined],
    ['http://example.com/path?a\'b"c<d>e#f`g', undefined],
    ['custom://example.com/path?a\'b"c<d>e#f`g', undefined],
    // Surrogates & Unicode
    ['http://example.com/\uD800/\u{1F600}?k=\uDC00#h=\uD800', undefined],
  ];

  test(`all ${wptCases.length} WPT constructor cases match Node WHATWG URL exactly`, () => {
    const mismatches: any[] = [];
    for (const [input, base] of wptCases) {
      let nativeResult: any;
      let nativeFailed = false;
      try {
        const nu = base !== undefined ? new NativeURL(input, base) : new NativeURL(input);
        nativeResult = Object.fromEntries(componentKeys.map((k) => [k, nu[k]]));
        nativeResult.searchParams = nu.searchParams.toString();
      } catch {
        nativeFailed = true;
      }

      let bakeResult: any;
      let bakeFailed = false;
      try {
        const bu = base !== undefined ? new URL(input, base) : new URL(input);
        bakeResult = Object.fromEntries(componentKeys.map((k) => [k, bu[k]]));
        bakeResult.searchParams = bu.searchParams.toString();
      } catch (e) {
        if (!(e instanceof TypeError)) {
          mismatches.push({ input, base, error: `Expected TypeError, got ${String(e)}` });
          continue;
        }
        bakeFailed = true;
      }

      if (nativeFailed !== bakeFailed) {
        mismatches.push({ input, base, nativeFailed, bakeFailed, nativeResult, bakeResult });
      } else if (!nativeFailed) {
        for (const k of [...componentKeys, 'searchParams']) {
          if (bakeResult[k] !== nativeResult[k]) {
            mismatches.push({ input, base, key: k, expected: nativeResult[k], actual: bakeResult[k] });
          }
        }
      }
      expect(URL.canParse(input, base)).toBe(!nativeFailed);
    }
    expect(mismatches).toEqual([]);
  });

  test('all URL component setters match Node WHATWG URL state-override rules', () => {
    const mutations: [string, (u: any) => void][] = [
      [
        'protocol special->special clears default port',
        (u) => {
          u.protocol = 'https:';
        },
      ],
      [
        'protocol special->non-special ignored',
        (u) => {
          u.protocol = 'custom:';
        },
      ],
      [
        'protocol invalid ignored',
        (u) => {
          u.protocol = '123:';
        },
      ],
      [
        'protocol with trailing garbage stops at :',
        (u) => {
          u.protocol = 'ws:ignored';
        },
      ],
      [
        'protocol with tab stripped',
        (u) => {
          u.protocol = 'ht\ttp';
        },
      ],
      [
        'host with port',
        (u) => {
          u.host = 'other.com:9090';
        },
      ],
      [
        'host without port preserves existing port',
        (u) => {
          u.host = 'other.com';
        },
      ],
      [
        'host with empty port preserves existing port',
        (u) => {
          u.host = 'other.com:';
        },
      ],
      [
        'host with invalid port keeps updated host and old port',
        (u) => {
          u.host = 'other.com:invalid';
        },
      ],
      [
        'host with overflow port keeps updated host and old port',
        (u) => {
          u.host = 'other.com:99999';
        },
      ],
      [
        'host with port trailing non-digit commits digits',
        (u) => {
          u.host = 'other.com:80abc';
        },
      ],
      [
        'hostname ignores port part',
        (u) => {
          u.hostname = 'new.com:1234';
        },
      ],
      [
        'hostname invalid ignored',
        (u) => {
          u.hostname = 'bad host';
        },
      ],
      [
        'port with leading tab',
        (u) => {
          u.port = '\t8081';
        },
      ],
      [
        'port with spaces ignored',
        (u) => {
          u.port = '   ';
        },
      ],
      [
        'port empty clears port',
        (u) => {
          u.port = '';
        },
      ],
      [
        'port default clears port',
        (u) => {
          u.port = '80';
        },
      ],
      [
        'port trailing chars commits digits',
        (u) => {
          u.port = '8082xyz';
        },
      ],
      [
        'pathname double slash stays double slash',
        (u) => {
          u.pathname = '//foo';
        },
      ],
      [
        'pathname leading/trailing space percent-encoded',
        (u) => {
          u.pathname = ' /a ';
        },
      ],
      [
        'pathname with ? and # percent-encoded',
        (u) => {
          u.pathname = '/x/../y?z#w';
        },
      ],
      [
        'search = "?" keeps "?" in href, "" in search',
        (u) => {
          u.search = '?';
        },
      ],
      [
        'search = "" removes "?" completely',
        (u) => {
          u.search = '';
        },
      ],
      [
        'search strips leading ? before tab removal',
        (u) => {
          u.search = '\t?a=1';
        },
      ],
      [
        'search removes internal tabs',
        (u) => {
          u.search = '?\ta=1';
        },
      ],
      [
        'hash = "#" keeps "#" in href, "" in hash',
        (u) => {
          u.hash = '#';
        },
      ],
      [
        'hash = "" removes "#" completely',
        (u) => {
          u.hash = '';
        },
      ],
      [
        'username & password percent-encode userinfo set',
        (u) => {
          u.username = 'a:b@c';
          u.password = 'd/e?f';
        },
      ],
    ];

    for (const [label, mutate] of mutations) {
      const nu = new NativeURL('http://u:p@example.com:8080/a/b?k=1#h');
      const bu = new URL('http://u:p@example.com:8080/a/b?k=1#h');
      mutate(nu);
      mutate(bu);
      for (const k of componentKeys) {
        expect([label, k, bu[k]]).toEqual([label, k, nu[k]]);
      }
      expect([label, 'searchParams', bu.searchParams.toString()]).toEqual([
        label,
        'searchParams',
        nu.searchParams.toString(),
      ]);
    }

    // Opaque URL setters are ignored for host/hostname/pathname/username/password/port
    const opaqueN = new NativeURL('mailto:user@example.com');
    const opaqueB = new URL('mailto:user@example.com');
    for (const fn of [
      (u: any) => {
        u.host = 'x';
      },
      (u: any) => {
        u.hostname = 'x';
      },
      (u: any) => {
        u.port = '80';
      },
      (u: any) => {
        u.username = 'u';
      },
      (u: any) => {
        u.password = 'p';
      },
      (u: any) => {
        u.pathname = '/x';
      },
      (u: any) => {
        u.protocol = 'http:';
      },
    ]) {
      fn(opaqueN);
      fn(opaqueB);
    }
    expect(opaqueB.href).toBe(opaqueN.href);
  });
});
