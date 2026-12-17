// Ported from Bun & Deno Fetch Request / Response / Body conformance tests:
// - deno/fetch/request.test.ts, web/request/request.test.ts, request-subclass.test.ts
// - deno/fetch/response.test.ts, web/fetch/response.test.ts
// - deno/fetch/body.test.ts, web/fetch/body-clone.test.ts, body-mixin-errors.test.ts, utf8-bom.test.ts
import { describe, expect, test } from 'vitest';
import { installWebFetch } from './web-fetch.js';

function createEnv() {
  const posts: [string, any][] = [];
  const g: any = { console, setTimeout };
  installWebFetch(g, (channel: string, json: string) => posts.push([channel, JSON.parse(json)]));
  return { g, posts };
}

describe('Request (WHATWG Fetch / Bun / Deno conformance)', () => {
  test('Symbol.toStringTag and constructor basic forms', async () => {
    const { g } = createEnv();
    const { Request, URL } = g;
    expect(Object.prototype.toString.call(new Request('http://foo/'))).toBe('[object Request]');

    // Non-string toString() and URL instance.
    expect(new Request({ toString: () => 'http://foo/' }).url).toBe('http://foo/');
    expect(new Request(new URL('http://foo/')).url).toBe('http://foo/');

    // Undefined args don't throw.
    const req = new Request('https://example.com/', {
      body: undefined,
      credentials: undefined,
      redirect: undefined,
      method: undefined,
      mode: undefined,
      signal: undefined,
    });
    expect(req.method).toBe('GET');
    expect(req.redirect).toBe('follow');
    expect(req.credentials).toBe('same-origin');
    expect(req.mode).toBe('cors');
    expect(req.body).toBeNull();
    expect(req.bodyUsed).toBe(false);

    // Invalid inputs throw TypeError.
    for (const args of [
      [],
      [undefined],
      [null],
      [5],
      [true],
      [Symbol()],
      [''],
      [{}],
      ['/relative'],
      ['https://u:p@a.b/'],
    ]) {
      expect(() => new Request(...args)).toThrow(TypeError);
    }
    expect(() => new Request('http://foo/', 0)).toThrow(TypeError);
    expect(() => new Request('http://foo/', 'bad')).toThrow(TypeError);
    expect(() => new Request('http://foo/', null)).not.toThrow();
  });

  test('method normalization, custom tokens, invalid tokens, and forbidden methods', async () => {
    const { g } = createEnv();
    const { Request } = g;

    // Normalized 6 WHATWG methods.
    for (const [input, expected] of [
      ['delete', 'DELETE'],
      ['get', 'GET'],
      ['head', 'HEAD'],
      ['options', 'OPTIONS'],
      ['pOsT', 'POST'],
      ['Put', 'PUT'],
    ]) {
      expect(new Request('http://h.example/', { method: input }).method).toBe(expected);
    }

    // Custom valid HTTP tokens are preserved as-is (including patch per WHATWG Fetch).
    for (const custom of ['LIST', 'custom', 'PatCh', 'patch', 'BREW', 'MKCOL']) {
      const r = new Request('http://h.example/', { method: custom, body: 'a' });
      expect(r.method).toBe(custom);
      expect(r.clone().method).toBe(custom);
      expect(new Request(r.clone()).method).toBe(custom);
      expect(await r.text()).toBe('a');
    }

    // Invalid tokens and forbidden methods throw TypeError.
    for (const bad of ['', 'GET POST', 'G E T', 'CONNECT', 'connect', 'TRACE', 'trace', 'TRACK', 'track', 'M\r\n']) {
      expect(() => new Request('http://h.example/', { method: bad })).toThrow(TypeError);
    }

    // GET / HEAD with non-null body throw TypeError.
    for (const [m, b] of [
      ['GET', 'x'],
      ['HEAD', ''],
    ]) {
      expect(() => new Request('http://h.example/', { method: m, body: b })).toThrow(TypeError);
    }
    expect(() => new Request('http://h.example/', { method: 'GET', body: null })).not.toThrow();
  });

  test('RequestInit signal presence (null detaches, undefined inherits, invalid throws)', () => {
    const { g } = createEnv();
    const { Request, AbortController } = g;

    const ctl = new AbortController();
    const orig = new Request('http://example.com/', { signal: ctl.signal });
    const bare = new Request(orig, { signal: null });
    const derivedUndef = new Request(orig, { signal: undefined });
    const derivedEmpty = new Request(orig, {});

    expect(bare.signal).not.toBe(ctl.signal);
    ctl.abort(new Error('orig aborted'));
    expect(bare.signal.aborted).toBe(false);
    expect(derivedUndef.signal.aborted).toBe(true);
    expect(derivedEmpty.signal.aborted).toBe(true);

    for (const bad of ['', {}, 0, false, true]) {
      expect(() => new Request('http://example.com/', { signal: bad })).toThrow(TypeError);
    }
    expect(() => new Request('http://example.com/', { signal: null })).not.toThrow();
    expect(() => new Request('http://example.com/', { signal: undefined })).not.toThrow();
  });

  test('RequestInit headers and method presence (empty init replaces, omitted inherits, single read)', async () => {
    const { g } = createEnv();
    const { Request, Headers } = g;
    const input = () => new Request('http://h.example/x', { method: 'POST', headers: { 'x-a': '1' } });
    const names = (r: any) => [...r.headers.keys()];

    const emptied = () => {
      const h = new Headers({ 'x-e': '1' });
      h.delete('x-e');
      return h;
    };

    for (const makeHeaders of [() => ({}), () => [], () => new Headers(), emptied, () => Object.create(null)]) {
      for (const makeInit of [
        (headers: any) => ({ headers }),
        (headers: any) => Object.create({ headers }),
        (headers: any) => new Proxy({ headers }, {}),
        (headers: any) => Object.assign([], { headers }),
        (headers: any) => Object.assign(function init() {}, { headers }),
      ]) {
        const derived = new Request(input(), makeInit(makeHeaders()));
        expect({ method: derived.method, headers: names(derived) }).toEqual({ method: 'POST', headers: [] });
      }
    }

    // Omitted / undefined headers keep input's headers.
    for (const init of [undefined, {}, { method: 'POST' }, { headers: undefined }, new Map([['headers', {}]])]) {
      const derived = new Request(input(), init);
      expect([...derived.headers]).toEqual([['x-a', '1']]);
    }

    // Invalid headers throw.
    for (const bad of [null, 0, '', [[]]]) {
      expect(() => new Request(input(), { headers: bad })).toThrow(TypeError);
    }

    // Each init member is read at most once.
    const counts: Record<string, number> = { headers: 0, method: 0, status: 0, statusText: 0 };
    const proxyInit = new Proxy(
      {},
      {
        get(_, key) {
          if (typeof key === 'string' && key in counts) counts[key]++;
          return undefined;
        },
      },
    );
    new Request(input(), proxyInit);
    expect(counts).toEqual({ headers: 1, method: 1, status: 0, statusText: 0 });
  });

  test('Request from Request body ownership and used-body handling', async () => {
    const { g } = createEnv();
    const { Request } = g;

    // Copying consumes original body.
    const r1 = new Request('http://example.com/', { method: 'POST', body: 'hello' });
    const r2 = new Request(r1);
    expect(r1.bodyUsed).toBe(true);
    expect(r2.bodyUsed).toBe(false);
    expect(await r2.text()).toBe('hello');
    await expect(r1.text()).rejects.toThrow(TypeError);

    // Constructing from an already-used Request without a new body throws.
    expect(() => new Request(r1)).toThrow(TypeError);

    // Constructing from an already-used Request WITH a new body succeeds.
    const r3 = new Request(r1, { method: 'POST', body: 'replacement' });
    expect(await r3.text()).toBe('replacement');

    // Changing to GET on a Request with a body throws without marking original used.
    const r4 = new Request('http://example.com/', { method: 'POST', body: 'keep' });
    expect(() => new Request(r4, { method: 'GET' })).toThrow(TypeError);
    expect(r4.bodyUsed).toBe(false);
    expect(await r4.text()).toBe('keep');
  });

  test('Request subclass overrides url, method, and headers in new Request and fetch()', async () => {
    const { g, posts } = createEnv();
    const { Request } = g;

    class MyRequest extends Request {
      constructor(input: string, init: any, actualUrl: string, hdrs: Record<string, string>) {
        super(input, init);
        Object.defineProperty(this, 'url', { get: () => actualUrl });
        Object.defineProperty(this, 'headers', { get: () => hdrs });
      }
      get method() {
        return 'POST';
      }
    }

    const req = new MyRequest('https://example.com/', {}, 'https://override.test/api', { 'X-My-Header': '123' });
    expect(req.method).toBe('POST');
    const p = g.fetch(req);
    expect(posts.length).toBe(1);
    expect(posts[0][1].url).toBe('https://override.test/api');
    expect(posts[0][1].method).toBe('POST');
    expect(posts[0][1].headers).toContainEqual(['x-my-header', '123']);
    g.__bakeNet(1, { type: 'head', status: 200, headers: [], body: { text: 'ok' } });
    expect(await (await p).text()).toBe('ok');

    // Invalid header in subclass rejects cleanly in fetch().
    const badReq = new MyRequest('https://example.com/', {}, 'https://example.com/', {
      '[I am not a valid header]!': '123',
    });
    await expect(g.fetch(badReq)).rejects.toThrow(/Invalid header name/);

    // Subclass getters are NOT called when init overrides them.
    const reads = { headers: 0, method: 0 };
    class Counting extends Request {
      get headers() {
        reads.headers++;
        return super.headers;
      }
      get method() {
        reads.method++;
        return super.method;
      }
    }
    const c = new Counting('http://h.example/x', { method: 'PUT', headers: { 'x-k': '1' } });
    reads.headers = 0;
    reads.method = 0;
    new Request(c, { headers: {}, method: 'POST' });
    expect(reads).toEqual({ headers: 0, method: 0 });

    // Plain Request instances do not invoke prototype getters when copied.
    const plain = new Request('http://h.example/plain', { method: 'POST', headers: { 'x-p': '1' } });
    const copied = new Request(plain);
    expect(copied.url).toBe('http://h.example/plain');
    expect(copied.method).toBe('POST');
    expect(copied.headers.get('x-p')).toBe('1');
  });

  test('WebIDL enum, referrer, window, and cross-field validation + enumerable prototype', () => {
    const { g } = createEnv();
    const { Request } = g;

    // Enumerable prototype properties per WebIDL.
    const reqKeys = Object.keys(Request.prototype);
    for (const prop of [
      'url',
      'method',
      'headers',
      'signal',
      'redirect',
      'credentials',
      'mode',
      'cache',
      'referrer',
      'referrerPolicy',
      'integrity',
      'keepalive',
      'destination',
      'clone',
      'body',
      'bodyUsed',
      'text',
      'json',
      'arrayBuffer',
      'bytes',
      'blob',
      'formData',
    ]) {
      expect(reqKeys).toContain(prop);
    }

    // Valid & invalid enums.
    for (const credentials of ['omit', 'same-origin', 'include']) {
      expect(new Request('https://example.com/', { credentials }).credentials).toBe(credentials);
    }
    expect(() => new Request('https://example.com/', { credentials: 'invalid' })).toThrow(TypeError);

    for (const mode of ['same-origin', 'no-cors', 'cors']) {
      expect(new Request('https://example.com/', { mode }).mode).toBe(mode);
    }
    expect(() => new Request('https://example.com/', { mode: 'navigate' })).toThrow(TypeError);
    expect(() => new Request('https://example.com/', { mode: 'invalid' })).toThrow(TypeError);

    for (const cache of ['default', 'no-store', 'reload', 'no-cache', 'force-cache']) {
      expect(new Request('https://example.com/', { cache }).cache).toBe(cache);
    }
    expect(new Request('https://example.com/', { cache: 'only-if-cached', mode: 'same-origin' }).cache).toBe(
      'only-if-cached',
    );
    expect(() => new Request('https://example.com/', { cache: 'invalid' })).toThrow(TypeError);

    for (const redirect of ['follow', 'error', 'manual']) {
      expect(new Request('https://example.com/', { redirect }).redirect).toBe(redirect);
    }
    expect(() => new Request('https://example.com/', { redirect: 'invalid' })).toThrow(TypeError);

    for (const referrerPolicy of [
      '',
      'no-referrer',
      'no-referrer-when-downgrade',
      'same-origin',
      'origin',
      'strict-origin',
      'origin-when-cross-origin',
      'strict-origin-when-cross-origin',
      'unsafe-url',
    ]) {
      expect(new Request('https://example.com/', { referrerPolicy }).referrerPolicy).toBe(referrerPolicy);
    }
    expect(() => new Request('https://example.com/', { referrerPolicy: 'bogus' })).toThrow(TypeError);

    // referrer normalization.
    expect(new Request('https://example.com/', { referrer: '' }).referrer).toBe('');
    expect(new Request('https://example.com/', { referrer: 'no-referrer' }).referrer).toBe('');
    expect(new Request('https://example.com/', { referrer: 'client' }).referrer).toBe('about:client');
    expect(new Request('https://example.com/', { referrer: 'about:client' }).referrer).toBe('about:client');
    expect(new Request('https://example.com/', { referrer: 'https://ref.test/p' }).referrer).toBe('https://ref.test/p');

    // Cross-field validation & window option.
    expect(() => new Request('https://example.com/', { cache: 'only-if-cached' })).toThrow(TypeError);
    expect(() => new Request('https://example.com/', { cache: 'only-if-cached', mode: 'cors' })).toThrow(TypeError);
    expect(() => new Request('https://example.com/', { mode: 'no-cors', method: 'PUT' })).toThrow(TypeError);
    expect(() => new Request('https://example.com/', { mode: 'no-cors', method: 'DELETE' })).toThrow(TypeError);
    expect(new Request('https://example.com/', { mode: 'no-cors', method: 'POST', body: 'ok' }).mode).toBe('no-cors');
    expect(new Request('https://example.com/', { window: null }).url).toBe('https://example.com/');
    expect(() => new Request('https://example.com/', { window: {} })).toThrow(TypeError);
    expect(() => new Request('https://example.com/', { window: 'client' })).toThrow(TypeError);
  });

  test('Request/Response/non-plain-object as init, header isolation, and mock-fetch signal overrides', async () => {
    const { g, posts } = createEnv();
    const { Request, Response, Headers, URL, Blob, AbortController, AbortSignal } = g;
    class SubRequest extends Request {}
    const input = () => new Request('http://h.example/x', { method: 'POST', headers: { 'x-a': '1' } });
    const names = (r: any) => [...r.headers.keys()];

    // Request, SubRequest, and empty Response as init replace headers.
    expect(names(new Request(input(), new Request('http://h.example/y')))).toEqual([]);
    expect(names(new Request(input(), new SubRequest('http://h.example/y')))).toEqual([]);
    expect(names(new Request(input(), new Response(null)))).toEqual([]);

    // Headers / URL / Blob / Map as init have no RequestInit members and preserve input.
    const put = () => new Request('http://h.example/x', { method: 'PUT', body: 'a', headers: { 'x-k': '1' } });
    for (const init of [
      new Headers({ 'x-o': '3' }),
      new URL('http://other.example/'),
      new Blob(['zz']),
      new Map([['method', 'DELETE']]),
    ]) {
      const r = new Request(put(), init);
      expect(r.method).toBe('PUT');
      expect(r.url).toBe('http://h.example/x');
      expect(r.headers.get('x-k')).toBe('1');
      expect(await r.text()).toBe('a');
    }

    // Header isolation between original, derived, and init Headers.
    const original = input();
    const initH = new Headers();
    const derived = new Request(original, { headers: initH });
    derived.headers.set('x-d', '1');
    initH.set('x-h', '1');
    expect([names(original), names(derived), [...initH.keys()]]).toEqual([['x-a'], ['x-d'], ['x-h']]);

    // Mock-fetch signal overrides.
    const okFetch = async (req: any, init?: any) => {
      const p = g.fetch(req, init);
      const id = posts.at(-1)![1].id;
      g.__bakeNet(id, { type: 'head', status: 200, headers: [], body: { text: 'ok' } });
      return p;
    };

    const ctl = new AbortController();
    const orig = new Request('http://example.com/a', { signal: ctl.signal });
    const bare = new Request(orig, { signal: null });
    ctl.abort(new Error('orig aborted'));
    expect(await (await okFetch(bare)).text()).toBe('ok');

    const pre = new Request('http://example.com/b', { signal: AbortSignal.abort(new Error('pre')) });
    expect(await (await okFetch(pre, { signal: null })).text()).toBe('ok');
    await expect(g.fetch(pre, { signal: undefined })).rejects.toThrow('pre');
    const other = new AbortController();
    expect(await (await okFetch(pre, { signal: other.signal })).text()).toBe('ok');
    await expect(g.fetch(pre, { signal: {} })).rejects.toThrow(TypeError);
    await expect(g.fetch('http://example.com/c', { signal: '' })).rejects.toThrow(TypeError);
  });
});

describe('Response (WHATWG Fetch / Bun / Deno conformance)', () => {
  test('Symbol.toStringTag, defaults, status range, statusText, null-body statuses', () => {
    const { g } = createEnv();
    const { Response } = g;

    const empty = new Response();
    expect(Object.prototype.toString.call(empty)).toBe('[object Response]');
    expect(empty.status).toBe(200);
    expect(empty.ok).toBe(true);
    expect(empty.statusText).toBe('');
    expect(empty.type).toBe('default');
    expect(empty.url).toBe('');
    expect(empty.redirected).toBe(false);
    expect(empty.body).toBeNull();
    expect(empty.bodyUsed).toBe(false);

    // Null / undefined init.
    expect(new Response('', null).status).toBe(200);
    expect(new Response('', { status: undefined, statusText: undefined, headers: undefined }).status).toBe(200);
    expect(() => new Response('', 0)).toThrow(TypeError);
    expect(() => new Response('', 'bad')).toThrow(TypeError);

    // Status range [200, 599] and ok flag.
    expect(new Response('ok', { status: 200 }).ok).toBe(true);
    expect(new Response('ok', { status: 299 }).ok).toBe(true);
    expect(new Response('ok', { status: 300 }).ok).toBe(false);
    expect(new Response('ok', { status: 404 }).ok).toBe(false);
    expect(new Response('ok', { status: 599 }).ok).toBe(false);
    expect(new Response('ok', { status: 202.9 }).status).toBe(202);
    for (const bad of [0, null, NaN, -1, 100, 101, 199, 600, 999]) {
      expect(() => new Response(null, { status: bad })).toThrow(RangeError);
    }

    // Null-body statuses (204, 205, 304) reject non-null body with TypeError.
    for (const st of [204, 205, 304]) {
      expect(new Response(null, { status: st }).status).toBe(st);
      expect(() => new Response('', { status: st })).toThrow(TypeError);
      expect(() => new Response('x', { status: st })).toThrow(TypeError);
    }

    // statusText validation.
    expect(new Response('123', { statusText: 123 }).statusText).toBe('123');
    expect(new Response('ok', { statusText: 'Accepted.\tOK' }).statusText).toBe('Accepted.\tOK');
    for (const bad of ['bad\r', 'bad\n', 'bad\0', 'bad\x01', 'bad\u0100', '😃']) {
      expect(() => new Response('ok', { statusText: bad })).toThrow(TypeError);
    }
  });

  test('Response.error(), Response.redirect(), Response.json()', async () => {
    const { g } = createEnv();
    const { Response } = g;

    // Response.error()
    const err = Response.error();
    expect(err.status).toBe(0);
    expect(err.ok).toBe(false);
    expect(err.type).toBe('error');
    expect(err.statusText).toBe('');
    expect(err.body).toBeNull();
    expect(() => err.headers.set('x', '1')).toThrow(TypeError);

    // Response.redirect()
    expect(Response.redirect('https://example.com/a b').headers.get('location')).toBe('https://example.com/a%20b');
    expect(Response.redirect('http://example.com').headers.get('location')).toBe('http://example.com/');
    expect(Response.redirect('http://example.com').status).toBe(302);
    for (const code of [301, 302, 303, 307, 308]) {
      const r = Response.redirect('http://example.com/', code);
      expect(r.status).toBe(code);
      expect(r.type).toBe('default');
      expect(() => r.headers.set('x', '1')).toThrow(TypeError);
    }
    expect(Response.redirect('http://example.com/', '307').status).toBe(307);
    for (const badCode of [200, 201, 300, 304, 400, 500, null]) {
      expect(() => Response.redirect('http://example.com/', badCode)).toThrow(RangeError);
    }
    for (const badUrl of ['/relative', 'not a url', '']) {
      expect(() => Response.redirect(badUrl)).toThrow(TypeError);
    }
    expect(() => Response.redirect()).toThrow(TypeError);

    // Response.json()
    const j1 = Response.json({ a: 1 });
    expect(j1.status).toBe(200);
    expect(j1.type).toBe('default');
    expect(j1.headers.get('content-type')).toBe('application/json');
    expect(await j1.json()).toEqual({ a: 1 });

    // Custom content-type is preserved; null init accepted.
    const j2 = Response.json({ a: 1 }, { status: 201, headers: { 'Content-Type': 'application/vnd.api+json' } });
    expect(j2.status).toBe(201);
    expect(j2.headers.get('content-type')).toBe('application/vnd.api+json');
    expect(await Response.json([1, 2], null).json()).toEqual([1, 2]);

    // Non-JSON-serializable values throw TypeError.
    for (const val of [undefined, Symbol('s'), () => {}, { toJSON() {} }, { toJSON: () => () => {} }, Date]) {
      expect(() => Response.json(val)).toThrow(TypeError);
    }
    // Function/class with toJSON succeeds; callable Proxy without toJSON throws.
    expect(await Response.json(Object.assign(() => {}, { toJSON: () => ({ ok: true }) })).json()).toEqual({ ok: true });
    expect(await Response.json(Object.assign(class {}, { toJSON: () => ({ a: 1 }) })).text()).toBe('{"a":1}');
    expect(() => Response.json(new Proxy(() => {}, {}))).toThrow(TypeError);

    // BigInt with BigInt.prototype.toJSON succeeds.
    Object.defineProperty(BigInt.prototype, 'toJSON', {
      configurable: true,
      value(this: bigint) {
        return this.toString();
      },
    });
    try {
      expect(await Response.json(123n).text()).toBe('"123"');
    } finally {
      Reflect.deleteProperty(BigInt.prototype, 'toJSON');
    }

    // Null-body status rejects; Response.json WebIDL argument conversion order.
    expect(() => Response.json({}, { status: 204 })).toThrow(TypeError);
    expect(() => Response.json(undefined, 0)).toThrow(TypeError);
    expect(() => Response.json(undefined, { headers: null })).toThrow(TypeError);
    expect(() => Response.json(undefined, { status: 100 })).toThrow(TypeError);
  });

  test('Response WebIDL order, redirect URL table, fragment stripping, MIME extraction, and enumerable prototype', async () => {
    const { g, posts } = createEnv();
    const { Response } = g;

    // Enumerable prototype properties per WebIDL.
    const resKeys = Object.keys(Response.prototype);
    for (const prop of [
      'type',
      'url',
      'redirected',
      'status',
      'ok',
      'statusText',
      'headers',
      'clone',
      'body',
      'bodyUsed',
      'text',
      'json',
      'arrayBuffer',
      'bytes',
      'blob',
      'formData',
    ]) {
      expect(resKeys).toContain(prop);
    }

    // Response.redirect WebIDL argument conversion order (url -> status -> parse URL -> validate status).
    const redirectOrder: string[] = [];
    expect(() =>
      Response.redirect(
        {
          toString() {
            redirectOrder.push('url');
            return 'not-a-url';
          },
        },
        {
          valueOf() {
            redirectOrder.push('status');
            return 200;
          },
        },
      ),
    ).toThrow(TypeError);
    expect(redirectOrder).toEqual(['url', 'status']);

    // Redirect URL serialization table (Bun response.test.ts).
    for (const [input, expected] of [
      ['http://example.com/a b', 'http://example.com/a%20b'],
      ['http://x/é', 'http://x/%C3%A9'],
      ['http://x/a\nb', 'http://x/ab'],
      ['http://x/a\tb', 'http://x/ab'],
      ['HTTP://U:P@EX.COM:80/p/../q', 'http://U:P@ex.com/q'],
      ['http://example.com', 'http://example.com/'],
      ['http://bücher.example/', 'http://xn--bcher-kva.example/'],
    ]) {
      expect(Response.redirect(input).headers.get('location')).toBe(expected);
      expect(Response.redirect(input, 307).headers.get('location')).toBe(expected);
    }

    // new Response WebIDL order: HeadersInit conversion before status range; status range before header name / statusText.
    expect(() => new Response(null, { status: 100, headers: null })).toThrow(TypeError);
    expect(() => new Response(null, { status: 100, headers: { 'bad name': '1' } })).toThrow(RangeError);
    expect(() => new Response(null, { status: 100, statusText: '\r' })).toThrow(RangeError);
    expect(() => new Response('x', { status: 204, headers: { 'bad name': '1' } })).toThrow(TypeError);

    // Mock-fetch strips #fragment from Response.url.
    for (const [reqUrl, headUrl, expected] of [
      ['https://example.com/p?q=1#frag', undefined, 'https://example.com/p?q=1'],
      ['https://example.com/p%23a#b#c', undefined, 'https://example.com/p%23a'],
      ['https://example.com/p#', undefined, 'https://example.com/p'],
      ['https://example.com/redirect#frag', 'https://example.com/target#section', 'https://example.com/target'],
    ] as const) {
      const p = g.fetch(reqUrl);
      const id = posts.at(-1)![1].id;
      g.__bakeNet(id, { type: 'head', status: 200, url: headUrl, headers: [], body: { text: 'ok' } });
      const res = await p;
      expect(res.url).toBe(expected);
    }

    // WHATWG Fetch "extract a MIME type" in blob().
    expect(
      (
        await new Response('hi', {
          headers: [
            ['content-type', 'text/plain'],
            ['content-type', 'application/json'],
          ],
        }).blob()
      ).type,
    ).toBe('application/json');
    expect((await new Response('hi', { headers: { 'content-type': 'not-a-mime' } }).blob()).type).toBe('');
    expect((await new Response('hi', { headers: { 'content-type': 'text/plain, invalid' } }).blob()).type).toBe(
      'text/plain',
    );
    expect(
      (await new Response('hi', { headers: { 'content-type': 'text/plain; charset=utf-8, text/html' } }).blob()).type,
    ).toBe('text/html');
    expect(
      (await new Response('hi', { headers: { 'content-type': 'text/plain; charset=utf-8, text/plain' } }).blob()).type,
    ).toBe('text/plain;charset=utf-8');
    expect((await new Response('hi', { headers: { 'content-type': 'application/json, */*' } }).blob()).type).toBe(
      'application/json',
    );
    expect((await new Response('hi', { headers: { 'content-type': 'text/plain; foo="bar baz"' } }).blob()).type).toBe(
      'text/plain;foo="bar baz"',
    );
  });
});

describe('Body mixin (consumption, clone, content-types, UTF-8 BOM, FormData)', () => {
  test('default Content-Type headers for BodyInit types', () => {
    const { g } = createEnv();
    const { Response, Blob, FormData, URLSearchParams } = g;

    expect(new Response('hello').headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(new Response(new URLSearchParams({ a: '1' })).headers.get('content-type')).toBe(
      'application/x-www-form-urlencoded;charset=UTF-8',
    );
    expect(new Response(new Blob(['x'], { type: 'image/png' })).headers.get('content-type')).toBe('image/png');
    expect(new Response(new Blob(['x'])).headers.get('content-type')).toBeNull();
    expect(new Response(new Uint8Array([1, 2])).headers.get('content-type')).toBeNull();
    expect(new Response(new FormData()).headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/);
  });

  test('all TypedArray / ArrayBuffer / DataView views work as BodyInit', async () => {
    const { g } = createEnv();
    const { Request, Response, TextEncoder, TextDecoder } = g;
    const raw = new TextEncoder().encode('ahoyhoy8');
    const types = [
      Int8Array,
      Int16Array,
      Int32Array,
      Uint8Array,
      Uint16Array,
      Uint32Array,
      Uint8ClampedArray,
      Float32Array,
      Float64Array,
    ];
    for (const Ctor of types) {
      const req = new Request('http://foo/', { method: 'POST', body: new Ctor(raw.buffer) });
      expect(new TextDecoder().decode(await req.arrayBuffer())).toBe('ahoyhoy8');
    }
    // Subarray byteOffset/byteLength respected.
    const sub = raw.subarray(2, 6);
    expect(await new Response(sub).text()).toBe('oyho');
    expect(await new Response(new DataView(raw.buffer, 2, 4)).text()).toBe('oyho');
  });

  test('bodyUsed transitions, already-used rejection, and clone() behavior', async () => {
    const { g } = createEnv();
    const { Request, Response, Blob } = g;

    // Request & Response already-used rejection.
    for (const target of [
      new Response('hello'),
      new Request('https://example.com/', { method: 'POST', body: 'hello' }),
    ]) {
      expect(target.bodyUsed).toBe(false);
      const clone = target.clone();
      expect(target.bodyUsed).toBe(false);
      expect(await target.text()).toBe('hello');
      expect(target.bodyUsed).toBe(true);
      await expect(target.text()).rejects.toThrow(TypeError);
      await expect(target.json()).rejects.toThrow(TypeError);
      await expect(target.arrayBuffer()).rejects.toThrow(TypeError);
      await expect(target.bytes()).rejects.toThrow(TypeError);
      await expect(target.blob()).rejects.toThrow(TypeError);
      await expect(target.formData()).rejects.toThrow(TypeError);
      expect(() => target.clone()).toThrow(TypeError);
      // Clone stays independent and readable.
      expect(clone.bodyUsed).toBe(false);
      expect(await clone.text()).toBe('hello');
      expect(clone.bodyUsed).toBe(true);
    }

    // Null body: json() rejects asynchronously (never throws synchronously) and bodyUsed stays false.
    const nullRes = new Response(null);
    expect(nullRes.clone().body).toBeNull();
    const jsonP = nullRes.json();
    expect(jsonP).toBeInstanceOf(Promise);
    await expect(jsonP).rejects.toThrow(SyntaxError);
    expect(await nullRes.text()).toBe('');
    expect(nullRes.bodyUsed).toBe(false);

    // Clone preserves non-ASCII strings, ArrayBuffers, Uint8Arrays, and Blob content-type.
    const unicode = 'Hello, 世界! 🌍 Здравствуй, мир!';
    const r = new Response(unicode);
    const rc = r.clone();
    expect(await r.text()).toBe(unicode);
    expect(await rc.text()).toBe(unicode);

    const buf = new Uint8Array([1, 2, 3, 4, 5]);
    const rb = new Response(buf);
    const rbc = rb.clone();
    buf.fill(99);
    expect(await rb.bytes()).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
    expect(await rbc.bytes()).toEqual(new Uint8Array([1, 2, 3, 4, 5]));

    const blobRes = new Response(new Blob(['hi'], { type: 'text/custom' }));
    expect((await blobRes.blob()).type).toBe('text/custom');
  });

  test('UTF-8 BOM handling in text(), json(), bytes(), and formData()', async () => {
    const { g } = createEnv();
    const { Request, Response, Blob, FormData } = g;
    const BOM = [0xef, 0xbb, 0xbf];
    const json = '{"ok":"🌎"}';
    const post = (body: any, headers?: any) => new Request('http://localhost/', { method: 'POST', body, headers });

    // Only BOM -> empty text, invalid JSON.
    const onlyBom = new Response(new Blob([new Uint8Array(BOM)]));
    expect(await onlyBom.clone().text()).toBe('');
    await expect(onlyBom.json()).rejects.toThrow(SyntaxError);

    // BOM + emoji.
    const bomEmoji = new Response(new Blob([new Uint8Array(BOM), '🌎']));
    expect(await bomEmoji.text()).toBe('🌎');

    // String bodies strip exactly ONE leading UTF-8 BOM in text() and json().
    for (const [body, expected] of [
      ['\uFEFF' + json, json],
      ['\uFEFF"héllo"', '"héllo"'],
      ['\uFEFF\uFEFF"a"', '\uFEFF"a"'],
      ['"x\uFEFFy"', '"x\uFEFFy"'],
      ['\uFEFF', ''],
    ]) {
      expect(await new Response(body).text()).toBe(expected);
      expect(await post(body).text()).toBe(expected);
    }

    expect(await new Response('\uFEFF' + json).json()).toEqual({ ok: '🌎' });
    expect(await post('\uFEFF' + json).json()).toEqual({ ok: '🌎' });

    // bytes() preserves the UTF-8 BOM bytes!
    expect([...(await new Response('\uFEFFa').bytes())]).toEqual([...BOM, 0x61]);

    // Uint8Array bodies strip one leading UTF-8 BOM in text() and json(), preserving bytes().
    const bomJsonBytes = new Uint8Array([...BOM, ...new g.TextEncoder().encode(json)]);
    expect(await new Response(bomJsonBytes).text()).toBe(json);
    expect(await new Response(bomJsonBytes).json()).toEqual({ ok: '🌎' });
    expect(await post(bomJsonBytes).text()).toBe(json);
    expect(await post(bomJsonBytes).json()).toEqual({ ok: '🌎' });
    expect([...(await new Response(bomJsonBytes).bytes())]).toEqual([...bomJsonBytes]);

    // url-encoded formData() does NOT strip UTF-8 BOM (WHATWG URL §5.1 / Fetch §5.1).
    const urlHeaders = { 'content-type': 'application/x-www-form-urlencoded' };
    expect([...(await new Response('\uFEFF', { headers: urlHeaders }).formData())]).toEqual([['\uFEFF', '']]);
    expect([...(await new Response('\uFEFFa=1&b=2', { headers: urlHeaders }).formData())]).toEqual([
      ['\uFEFFa', '1'],
      ['b', '2'],
    ]);
    expect((await post('\uFEFFhello=world', urlHeaders).formData()).get('\uFEFFhello')).toBe('world');

    // multipart/form-data PRESERVES leading BOM in part values and files!
    const sent = new FormData();
    sent.append('leading', '\uFEFFbom');
    sent.append('only', '\uFEFF');
    sent.append('trailing', 'x\uFEFF');
    sent.append('file', new Blob([new Uint8Array([...BOM, 0x41])]), 'f.txt');
    const received = await post(sent).formData();
    const strings = [...received].filter(([, v]) => typeof v === 'string');
    expect(strings).toEqual([
      ['leading', '\uFEFFbom'],
      ['only', '\uFEFF'],
      ['trailing', 'x\uFEFF'],
    ]);
    const file = received.get('file');
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...BOM, 0x41]);
  });

  test('detached ArrayBuffer and ArrayBufferView as BodyInit produce empty bytes', async () => {
    const { g } = createEnv();
    const { Request, Response } = g;

    const ab1 = new ArrayBuffer(8);
    new Uint8Array(ab1).fill(7);
    ab1.transfer();
    expect(await new Response(ab1).bytes()).toEqual(new Uint8Array(0));

    const ab2 = new ArrayBuffer(8);
    const view = new Uint8Array(ab2, 2, 4);
    ab2.transfer();
    const req = new Request('https://example.com/', { method: 'POST', body: view });
    expect(await req.bytes()).toEqual(new Uint8Array(0));
    expect(await new Response(view).arrayBuffer()).toEqual(new ArrayBuffer(0));
  });
});
