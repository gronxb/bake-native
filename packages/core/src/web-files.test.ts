// Ported from Bun & Deno Blob / File / FormData / multipart conformance tests:
// - deno/fetch/blob.test.ts, web/fetch/blob.test.ts
// - web/html/FormData.test.ts, web/html/FormData-multipart-serialization.test.ts
import { describe, expect, test } from 'vitest';
import { installWebFetch } from './web-fetch.js';

function createEnv() {
  const g: any = { console, setTimeout };
  installWebFetch(g, null);
  return g;
}

describe('Blob & File (WHATWG File API / Bun / Deno conformance)', () => {
  test('Blob constructor, parts, types, endings, and Symbol.toStringTag', async () => {
    const { Blob, URL } = createEnv();
    const empty = new Blob();
    expect(empty.size).toBe(0);
    expect(empty.type).toBe('');
    expect(empty.constructor.name).toBe('Blob');
    expect(Object.prototype.toString.call(empty)).toBe('[object Blob]');

    // Non-iterable / primitive parts throw TypeError.
    for (const bad of ['123', 123, null, true, {}]) {
      expect(() => new Blob(bad)).toThrow(TypeError);
    }
    expect(() => new Blob([], 42)).toThrow(TypeError);
    expect(() => new Blob([], 'bad')).toThrow(TypeError);
    expect(() => new Blob([], Object.create(null))).not.toThrow();

    // Strings, Blobs, URL, objects, arrays, unpaired surrogates.
    const b1 = new Blob(['Hello World']);
    const b2 = new Blob([b1, 'Test']);
    expect(b2.size).toBe(15);
    expect(await b2.text()).toBe('Hello WorldTest');

    const url = new URL('https://example.com/path');
    expect(await new Blob(['a', url, {}, { toString: () => 'X' }, ['x', 'y']]).text()).toBe(
      'ahttps://example.com/path[object Object]Xx,y',
    );
    // Unpaired surrogates become U+FFFD in UTF-8.
    expect(await new Blob(['a\uD800b\uDC00c']).text()).toBe('a\uFFFDb\uFFFDc');
    // UTF-8 BOM stripped by Blob.text() per WHATWG File API / Encoding spec.
    expect(await new Blob(['\uFEFFHello, World! 🌎']).text()).toBe('Hello, World! 🌎');

    // Type normalization: non-0x20..0x7E -> "", else ASCII lowercased.
    expect(new Blob(['x'], { type: 'Text/HTML; Charset=UTF-8' }).type).toBe('text/html; charset=utf-8');
    expect(new Blob(['x'], { type: '\u0521' }).type).toBe('');
    expect(new Blob(['x'], { type: '\u1234' }).type).toBe('');
    expect(new Blob(['x'], { type: 'text/plain\r\n' }).type).toBe('');
    expect(new Blob(['x'], { type: 'text/plain\t' }).type).toBe('');

    // endings option validation ('transparent' | 'native').
    expect(await new Blob(['a\nb\rc\r\nd'], { endings: 'transparent' }).text()).toBe('a\nb\rc\r\nd');
    const nativeText = await new Blob(['a\nb\rc\r\nd'], { endings: 'native' }).text();
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    expect(nativeText).toBe(`a${eol}b${eol}c${eol}d`);
    // Binary parts are NOT line-ending converted under endings: 'native'.
    const binPart = new Uint8Array([0x61, 0x0a, 0x62]);
    expect(await new Blob([binPart], { endings: 'native' }).bytes()).toEqual(binPart);
    expect(() => new Blob(['a'], { endings: 'invalid' })).toThrow(TypeError);
  });

  test('Blob accepts every ArrayBuffer / ArrayBufferView and snapshots eagerly', async () => {
    const { Blob } = createEnv();
    const bytes = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const views = [
      bytes.slice().buffer,
      new DataView(bytes.slice().buffer),
      new Int8Array(bytes.slice().buffer),
      bytes.slice(),
      new Uint8ClampedArray(bytes.slice().buffer),
      new Int16Array(bytes.slice().buffer),
      new Uint16Array(bytes.slice().buffer),
      new Int32Array(bytes.slice().buffer),
      new Uint32Array(bytes.slice().buffer),
      new Float32Array(bytes.slice().buffer),
      new Float64Array(bytes.slice().buffer),
      new BigInt64Array(bytes.slice().buffer),
      new BigUint64Array(bytes.slice().buffer),
    ];
    for (const v of views) {
      const b = new Blob([v]);
      expect(b.size).toBe(v.byteLength);
      expect(await b.bytes()).toEqual(bytes);
    }

    // Subarray byteOffset & byteLength respected.
    const full = Uint8Array.from([10, 20, 30, 40, 50]);
    expect(await new Blob([full.subarray(1, 4)]).bytes()).toEqual(Uint8Array.from([20, 30, 40]));
    expect(await new Blob([new DataView(full.buffer, 2, 2)]).bytes()).toEqual(Uint8Array.from([30, 40]));

    // Mutating a typed array inside a later part's toString() must NOT corrupt the earlier part!
    const mutable = new Uint8Array(8).fill(0x41);
    const snap = new Blob([
      mutable,
      {
        toString() {
          mutable.fill(0x42);
          return 'tail';
        },
      },
    ]);
    expect(await snap.text()).toBe('AAAAAAAAtail');
  });

  test('Blob.slice() clamping, negative offsets, chained slices, and contentType', async () => {
    const { Blob, File } = createEnv();
    const blob = new Blob(['Bun', 'Foo'], { type: 'text/plain' });

    const b1 = blob.slice(0, 3, 'Text/HTML');
    expect(b1 instanceof Blob).toBe(true);
    expect(b1.size).toBe(3);
    expect(b1.type).toBe('text/html');
    expect(await b1.text()).toBe('Bun');

    // Omitted contentType defaults to "", NOT parent's type.
    expect(blob.slice(0, 3).type).toBe('');
    expect(blob.slice(0, 3, '\u1234').type).toBe('');

    expect(blob.slice(-1, 3).size).toBe(0);
    expect(blob.slice(100, 3).size).toBe(0);
    expect(blob.slice(0, 10).size).toBe(6);
    expect(blob.slice().size).toBe(6);
    expect(blob.slice(0).size).toBe(6);
    expect(blob.slice(NaN).size).toBe(6);
    expect(blob.slice(0, Infinity).size).toBe(6);
    expect(blob.slice(-Infinity).size).toBe(6);
    expect(blob.slice(0, NaN).size).toBe(0);
    expect(blob.slice(null, '-123').size).toBe(0);

    // Chained slices.
    expect(await blob.slice(0, 4).slice(0, 3).text()).toBe('Bun');
    expect(await blob.slice(0, 4).slice(1, 3).text()).toBe('un');
    expect(await blob.slice(1, 4).slice(-1, 3).text()).toBe('F');
    expect(await blob.slice(1, 4).slice(-3, 3).text()).toBe('unF');
    expect(await blob.slice(-blob.size, 4).slice(-blob.size, 3).text()).toBe('Bun');

    // File.slice() returns a Blob, NOT a File.
    const file = new File(['abcdef'], 'a.txt', { type: 'text/plain' });
    const sliced = file.slice(1, 4);
    expect(sliced instanceof Blob).toBe(true);
    expect(sliced instanceof File).toBe(false);
    expect(await sliced.text()).toBe('bcd');
  });

  test('File constructor arity, name, lastModified coercion, webkitRelativePath, Symbol.toStringTag', async () => {
    const { Blob, File } = createEnv();
    expect(() => new File()).toThrow(TypeError);
    expect(() => new File([])).toThrow(TypeError);
    expect(() => new File('123', 'a.txt')).toThrow(TypeError);

    const f = new File(['hello'], 'dir/name.txt', { type: 'TEXT/Plain' });
    expect(f instanceof Blob).toBe(true);
    expect(f instanceof File).toBe(true);
    expect(Object.prototype.toString.call(f)).toBe('[object File]');
    expect(f.name).toBe('dir/name.txt');
    expect(f.type).toBe('text/plain');
    expect(f.webkitRelativePath).toBe('');
    expect(Math.abs(f.lastModified - Date.now())).toBeLessThan(60_000);
    expect(await f.text()).toBe('hello');

    // Lone surrogates in File name converted to U+FFFD.
    expect(new File([], 'a\uD800b').name).toBe('a\uFFFDb');

    // new File([file], name) does not rename the source.
    const a = new File(['x'], 'a.txt');
    const b = new File([a], 'b.txt');
    expect([a.name, b.name]).toEqual(['a.txt', 'b.txt']);

    // lastModified WebIDL long long coercion (NaN -> 0, throws propagate).
    for (const [input, expected] of [
      [NaN, 0],
      ['not a number', 0],
      [{}, 0],
      [{ valueOf: () => NaN }, 0],
      [null, 0],
      ['', 0],
      [false, 0],
      [true, 1],
      ['123', 123],
      [1234.9, 1234],
      [-1, -1],
    ] as const) {
      expect(new File([], 'n', { lastModified: input }).lastModified).toBe(expected);
    }
    expect(
      () =>
        new File([], 'n', {
          lastModified: {
            valueOf() {
              throw new Error('boom');
            },
          },
        }),
    ).toThrow('boom');

    // BigInt throws TypeError in slice() and lastModified; lastModified wraps modulo 2^64 signed.
    expect(() => new Blob(['abc']).slice(1n as any)).toThrow(TypeError);
    expect(() => new Blob(['abc']).slice(0, 2n as any)).toThrow(TypeError);
    expect(() => new File([], 'n', { lastModified: 1n as any })).toThrow(TypeError);
    expect(new File([], 'n', { lastModified: 2 ** 63 }).lastModified).toBe(-(2 ** 63));
    expect(new File([], 'n', { lastModified: 2 ** 64 }).lastModified).toBe(0);

    // Option getters are read ONCE in Blob and File constructors, and fileName is converted before reading options.
    const blobReads = { endings: 0, type: 0 };
    new Blob(['hi'], {
      get endings() {
        blobReads.endings++;
        return 'transparent';
      },
      get type() {
        blobReads.type++;
        return 'text/plain';
      },
    });
    expect(blobReads).toEqual({ endings: 1, type: 1 });

    const fileOrder: string[] = [];
    const fOrdered = new File(
      ['hi'],
      {
        toString() {
          fileOrder.push('fileName');
          return 'ordered.txt';
        },
      } as any,
      {
        get endings() {
          fileOrder.push('endings');
          return 'transparent';
        },
        get type() {
          fileOrder.push('type');
          return 'text/plain';
        },
        get lastModified() {
          fileOrder.push('lastModified');
          return 12345;
        },
      },
    );
    expect(fileOrder).toEqual(['fileName', 'endings', 'type', 'lastModified']);
    expect(fOrdered.name).toBe('ordered.txt');
    expect(fOrdered.type).toBe('text/plain');
    expect(fOrdered.lastModified).toBe(12345);

    // Detached ArrayBuffer and ArrayBufferView in Blob parts contribute 0 bytes.
    const ab = new ArrayBuffer(8);
    new Uint8Array(ab).fill(65);
    ab.transfer();
    const detachedBlob = new Blob([ab, 'ok']);
    expect(detachedBlob.size).toBe(2);
    expect(await detachedBlob.text()).toBe('ok');

    const abView = new ArrayBuffer(8);
    const view = new Uint8Array(abView, 1, 4);
    abView.transfer();
    expect(new Blob([view]).size).toBe(0);

    // Tab in Blob / File type normalizes to "".
    expect(new Blob(['x'], { type: 'text/plain\t;charset=utf-8' }).type).toBe('');
    expect(new File(['x'], 'a.txt', { type: 'text/plain\t' }).type).toBe('');

    // Enumerable prototype properties per WebIDL.
    for (const k of ['size', 'type', 'slice', 'text', 'arrayBuffer', 'bytes', 'stream']) {
      expect(Object.keys(Blob.prototype)).toContain(k);
    }
    for (const k of ['name', 'lastModified', 'webkitRelativePath']) {
      expect(Object.keys(File.prototype)).toContain(k);
    }
  });
});

describe('FormData & multipart serialization/parsing (WHATWG / Bun conformance)', () => {
  test('append, set, get, getAll, has, delete, iteration, arity, USVString, File identity', async () => {
    const { Blob, File, FormData } = createEnv();
    const form = new FormData();
    expect(Object.prototype.toString.call(form)).toBe('[object FormData]');
    expect(FormData.prototype[Symbol.iterator]).toBe(FormData.prototype.entries);

    // Arity & filename-requires-Blob validation.
    expect(() => form.append()).toThrow(TypeError);
    expect(() => form.append('a')).toThrow(TypeError);
    expect(() => form.set()).toThrow(TypeError);
    expect(() => form.set('a')).toThrow(TypeError);
    expect(() => form.delete()).toThrow(TypeError);
    expect(() => form.get()).toThrow(TypeError);
    expect(() => form.getAll()).toThrow(TypeError);
    expect(() => form.has()).toThrow(TypeError);
    expect(() => form.forEach()).toThrow(TypeError);
    expect(() => form.forEach({})).toThrow(TypeError);
    expect(() => form.append('a', 'str', 'file.txt')).toThrow(TypeError);
    expect(() => form.set('a', 'str', 'file.txt')).toThrow(TypeError);
    expect(() => form.append('a', 'str', undefined)).toThrow(TypeError);
    expect(() => form.set('a', 'str', undefined)).toThrow(TypeError);

    // Non-undefined FormData constructor argument throws TypeError.
    expect(() => new FormData(123 as any)).toThrow(TypeError);
    expect(() => new FormData({} as any)).toThrow(TypeError);
    expect(() => new FormData(null as any)).toThrow(TypeError);
    expect(() => new FormData(undefined)).not.toThrow();

    // Enumerable prototype properties per WebIDL.
    for (const k of ['append', 'set', 'delete', 'get', 'getAll', 'has', 'entries', 'keys', 'values', 'forEach']) {
      expect(Object.keys(FormData.prototype)).toContain(k);
    }
    expect(Object.getOwnPropertyDescriptor(FormData.prototype, Symbol.iterator)!.enumerable).toBe(false);

    // Blob/File with explicit undefined 3rd arg keeps default 'blob' / original File.
    const fd3 = new FormData();
    const f3 = new File(['x'], 'keep.txt');
    fd3.append('b', new Blob(['y']), undefined);
    fd3.append('f', f3, undefined);
    expect(fd3.get('b').name).toBe('blob');
    expect(fd3.get('f')).toBe(f3);

    // Live iterator sees mutations before exhaustion and stays done after exhaustion.
    const liveFd = new FormData();
    liveFd.append('a', '1');
    const liveIt = liveFd.entries();
    expect(liveIt.next()).toEqual({ value: ['a', '1'], done: false });
    liveFd.append('b', '2');
    expect(liveIt.next()).toEqual({ value: ['b', '2'], done: false });
    expect(liveIt.next()).toEqual({ value: undefined, done: true });
    liveFd.append('c', '3');
    expect(liveIt.next()).toEqual({ value: undefined, done: true });

    // String append/set/delete/get/getAll/has.
    form.append('a', '1');
    form.append('b', '2');
    form.append('a', '3');
    expect(form.get('a')).toBe('1');
    expect(form.getAll('a')).toEqual(['1', '3']);
    expect(form.has('a')).toBe(true);
    expect(form.has('missing')).toBe(false);
    expect(form.get('missing')).toBeNull();

    // set() replaces first occurrence in-place and removes subsequent duplicates.
    form.set('a', 'replaced');
    expect([...form]).toEqual([
      ['a', 'replaced'],
      ['b', '2'],
    ]);

    form.delete('a');
    expect([...form]).toEqual([['b', '2']]);

    // File identity preserved when filename omitted; new File created for Blob or renamed File.
    const file = new File(['a'], 'a.txt', { type: 'text/plain' });
    form.append('f', file);
    expect(form.get('f')).toBe(file);

    const blob = new Blob(['b'], { type: 'application/octet-stream' });
    form.append('bl', blob);
    const wrapped = form.get('bl');
    expect(wrapped).toBeInstanceOf(File);
    expect(wrapped).not.toBe(blob);
    expect(wrapped.name).toBe('blob');
    expect(form.get('bl')).toBe(wrapped);

    form.append('renamed', file, 'other.txt');
    const renamed = form.get('renamed');
    expect(renamed).not.toBe(file);
    expect(renamed.name).toBe('other.txt');
    expect(renamed.type).toBe('text/plain');
    expect(file.name).toBe('a.txt');
    expect(await renamed.text()).toBe('a');

    // USVString conversion of lone surrogates.
    const usvForm = new FormData();
    usvForm.append('a\uD800b', 'v\uDC001');
    usvForm.append('a\uDC00b', '2');
    expect([...usvForm.keys()]).toEqual(['a\uFFFDb', 'a\uFFFDb']);
    expect(usvForm.has('a\uD800b')).toBe(true);
    expect(usvForm.get('a\uFFFDb')).toBe('v\uFFFD1');
    expect(usvForm.getAll('a\uD800b')).toEqual(['v\uFFFD1', '2']);

    // forEach passes (value, key, form) with thisArg.
    const ctx = {};
    const seen: [string, string][] = [];
    usvForm.forEach(function (this: unknown, val: string, key: string, parent: any) {
      expect(this).toBe(ctx);
      expect(parent).toBe(usvForm);
      seen.push([key, val]);
    }, ctx);
    expect(seen).toEqual([
      ['a\uFFFDb', 'v\uFFFD1'],
      ['a\uFFFDb', '2'],
    ]);
  });

  test('multipart serialization exact RFC 7578 escaping & CRLF normalization', async () => {
    const { Blob, File, FormData, Response } = createEnv();
    const formData = new FormData();
    formData.append('simple', 'value');
    formData.append('empty', '');
    formData.append('unicode name ☺', 'ünïcode välue 😊');
    formData.append('quote"name', 'v1');
    formData.append('a\rb', '1');
    formData.append('a\nb', '2');
    formData.append('a\r\nb', '3');
    formData.append('value', 'x\ry\nz\r\nw');
    formData.append('untyped-blob', new Blob(['blob-bytes']));
    formData.append('file', new Blob(['hi']), 'q\rw\ne');
    formData.append('typed-file', new File(['<p>hi</p>'], 'weird"file\r\nname.html', { type: 'text/html' }));

    const response = new Response(formData);
    const ct = response.headers.get('content-type')!;
    expect(ct.startsWith('multipart/form-data; boundary=')).toBe(true);
    const boundary = ct.slice(ct.indexOf('boundary=') + 'boundary='.length);

    const wire = await response.clone().text();
    expect(wire).toBe(
      [
        `--${boundary}\r\nContent-Disposition: form-data; name="simple"\r\n\r\nvalue\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="empty"\r\n\r\n\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="unicode name ☺"\r\n\r\nünïcode välue 😊\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="quote%22name"\r\n\r\nv1\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="a%0D%0Ab"\r\n\r\n1\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="a%0D%0Ab"\r\n\r\n2\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="a%0D%0Ab"\r\n\r\n3\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="value"\r\n\r\nx\r\ny\r\nz\r\nw\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="untyped-blob"; filename="blob"\r\nContent-Type: application/octet-stream\r\n\r\nblob-bytes\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="q%0Dw%0Ae"\r\nContent-Type: application/octet-stream\r\n\r\nhi\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="typed-file"; filename="weird%22file%0D%0Aname.html"\r\nContent-Type: text/html\r\n\r\n<p>hi</p>\r\n`,
        `--${boundary}--\r\n`,
      ].join(''),
    );

    // Round-trip back through Response.formData().
    const parsed = await response.formData();
    expect(parsed.get('simple')).toBe('value');
    expect(parsed.get('empty')).toBe('');
    expect(parsed.get('unicode name ☺')).toBe('ünïcode välue 😊');
    expect(parsed.get('quote"name')).toBe('v1');
    expect(parsed.getAll('a\r\nb')).toEqual(['1', '2', '3']);
    expect(parsed.get('value')).toBe('x\r\ny\r\nz\r\nw');
    expect(parsed.get('file').name).toBe('q\rw\ne');
    expect(parsed.get('typed-file').name).toBe('weird"file\r\nname.html');
    expect(parsed.get('typed-file').type).toBe('text/html');
    expect(await parsed.get('typed-file').text()).toBe('<p>hi</p>');
  });

  test('round-trips large 64 KiB binary blob intact through multipart formData()', async () => {
    const { Blob, FormData, Response } = createEnv();
    const bytes = new Uint8Array(64 * 1024);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;

    const formData = new FormData();
    formData.append('payload', new Blob([bytes]), 'payload.bin');
    formData.append('after', 'still-parses');

    const parsed = await new Response(formData).formData();
    const payload = parsed.get('payload');
    expect(payload.size).toBe(bytes.length);
    expect(await payload.bytes()).toEqual(bytes);
    expect(parsed.get('after')).toBe('still-parses');
  });

  test('parses multipart/form-data edge cases: case-insensitivity, OWS, preamble, trailing CRLF, errors', async () => {
    const { File, FormData, Request, Response } = createEnv();
    const body = '--X\r\nContent-Disposition: form-data; name="a"\r\n\r\nhello\r\n--X--\r\n';

    // Case-insensitive Content-Type and boundary param name, case-sensitive boundary value.
    for (const ct of [
      'multipart/form-data; boundary=X',
      'Multipart/Form-Data; boundary=X',
      'multipart/form-data; Boundary=X',
      'MULTIPART/FORM-DATA; BOUNDARY="X"',
    ]) {
      expect((await new Response(body, { headers: { 'Content-Type': ct } }).formData()).get('a')).toBe('hello');
      expect(
        (await new Request('http://x/', { method: 'POST', body, headers: { 'Content-Type': ct } }).formData()).get('a'),
      ).toBe('hello');
    }
    await expect(
      new Response(body, { headers: { 'Content-Type': 'multipart/form-data; boundary=x' } }).formData(),
    ).rejects.toThrow(TypeError);

    // Case-insensitive Content-Disposition token + HTAB OWS + Content-Type before/after.
    for (const hdr of [
      'Content-Disposition: Form-Data; name="k"',
      'CONTENT-DISPOSITION: FORM-DATA; NAME="k"',
      'Content-Disposition:\tform-data; name="k"',
      'Content-Disposition: \t form-data;\tname="k"',
    ]) {
      const b = `--BX\r\n${hdr}\r\n\r\nv\r\n--BX--\r\n\r\n`;
      const fd = await new Response(b, { headers: { 'Content-Type': 'multipart/form-data; boundary=BX' } }).formData();
      expect([...fd]).toEqual([['k', 'v']]);
    }

    // Preamble before first boundary.
    const withPreamble = 'preamble text\r\n--B\r\nContent-Disposition: form-data; name="k"\r\n\r\nv\r\n--B--\r\n';
    expect(
      (
        await new Response(withPreamble, { headers: { 'Content-Type': 'multipart/form-data; boundary=B' } }).formData()
      ).get('k'),
    ).toBe('v');

    // File part without Content-Type defaults to text/plain; control chars in Content-Type are dropped.
    const fileParts =
      '--B\r\nContent-Disposition: form-data; name="plain"; filename="a.txt"\r\n\r\nhi\r\n' +
      '--B\r\nContent-Type: image/png\nX-Injected: bad\r\nContent-Disposition: form-data; name="evil"; filename="e.bin"\r\n\r\nbytes\r\n' +
      '--B--\r\n';
    const parsedFiles = await new Response(fileParts, {
      headers: { 'Content-Type': 'multipart/form-data; boundary=B' },
    }).formData();
    const plain = parsedFiles.get('plain');
    expect(plain).toBeInstanceOf(File);
    expect(plain.name).toBe('a.txt');
    expect(plain.type).toBe('text/plain');
    const evil = parsedFiles.get('evil');
    expect(evil).toBeInstanceOf(File);
    expect(await evil.text()).toBe('bytes');
    expect(evil.type).toBe('');

    // Malformed multipart bodies reject with TypeError.
    for (const badBody of [
      '-foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n',
      '--foo\r\nContent-Disposition: form-data; name="foo"\r\n\r\nbar\r\n',
      '--foo\r\nContent-Disposition: form-data; name"foo"\r\n\r\nbar\r\n--foo--\r\n',
    ]) {
      await expect(
        new Response(badBody, { headers: { 'Content-Type': 'multipart/form-data; boundary=foo' } }).formData(),
      ).rejects.toThrow(TypeError);
    }

    // application/x-www-form-urlencoded (case-insensitive, charset, +, duplicates, leading ?).
    for (const ct of ['application/x-www-form-urlencoded', 'Application/X-WWW-Form-URLEncoded; charset=utf-8']) {
      const fd = await new Response('foo=bar&foo=baz&q=hello+world&%3Fk=1', {
        headers: { 'Content-Type': ct },
      }).formData();
      expect(fd).toBeInstanceOf(FormData);
      expect(fd.getAll('foo')).toEqual(['bar', 'baz']);
      expect(fd.get('q')).toBe('hello world');
      expect(fd.get('?k')).toBe('1');
    }
    // Leading '?' in urlencoded body is preserved as part of the first key (unlike URLSearchParams).
    const qFd = await new Response('?a=1', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }).formData();
    expect([...qFd]).toEqual([['?a', '1']]);

    // UTF-8 BOM is NOT stripped on application/x-www-form-urlencoded (WHATWG URL §5.1 / Fetch §5.1).
    const bomUrlFd = await new Response('\uFEFFa=1&b=2', {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    }).formData();
    expect([...bomUrlFd]).toEqual([
      ['\uFEFFa', '1'],
      ['b', '2'],
    ]);

    // Multipart edge cases: RFC 5987 unquoted filename*, quoted boundary trailing space, duplicate name taking last,
    // interior tab in part Content-Type normalized to "", and multi-value Content-Type header extraction.
    const rfc5987Body =
      '--B\r\nContent-Disposition: form-data; name="first"; name="second"; filename="fallback.txt"; filename*=UTF-8\'\'%E2%9C%93%20name.txt\r\nContent-Type: text/plain\t;charset=utf-8\r\n\r\nhello\r\n--B--\r\n';
    const rfc5987Fd = await new Response(rfc5987Body, {
      headers: { 'Content-Type': 'text/plain, multipart/form-data; boundary=B' },
    }).formData();
    const f5987 = rfc5987Fd.get('second');
    expect(rfc5987Fd.has('first')).toBe(false);
    expect(f5987).toBeInstanceOf(File);
    expect(f5987.name).toBe('✓ name.txt');
    expect(f5987.type).toBe('');
    expect(await f5987.text()).toBe('hello');

    const trailingSpaceBoundaryBody = '--foo \r\nContent-Disposition: form-data; name="k"\r\n\r\nv\r\n--foo --\r\n';
    const tsFd = await new Response(trailingSpaceBoundaryBody, {
      headers: { 'Content-Type': 'multipart/form-data; boundary="foo "' },
    }).formData();
    expect(tsFd.get('k')).toBe('v');
  });
});
