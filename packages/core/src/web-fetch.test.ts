// node --test packages/core/src/web-fetch.test.ts
// The native targets' fetch / URL / Headers / AbortController (web-fetch.js), checked
// against node's own (WHATWG) implementations and against the core's event protocol.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { installWebFetch } from './web-fetch.js';

// A fresh global without the web APIs (as Hermes), a fake core and a manual timer queue.
function sandbox() {
  const posts = [];
  const timers = [];
  const g = {
    console,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
  };
  installWebFetch(g, (channel, json) => posts.push([channel, JSON.parse(json)]));
  const tick = () => {
    for (const t of timers.splice(0)) t.fn();
  };
  return { g, posts, tick };
}

const flush = () => new Promise((r) => setImmediate(r));

test('installs only what is missing', () => {
  const { g } = sandbox();
  for (const k of [
    'fetch',
    'Request',
    'Response',
    'Headers',
    'AbortController',
    'AbortSignal',
    'DOMException',
    'URL',
    'URLSearchParams',
    'Blob',
    'TextEncoder',
    'TextDecoder',
  ]) {
    assert.equal(typeof g[k], 'function', k);
  }
  const own = { TextEncoder, URL, setTimeout };
  installWebFetch(own, () => {});
  assert.equal(own.TextEncoder, TextEncoder);
  assert.equal(own.URL, URL);
  // Signal Engine hosts (bake_jsi) pre-install `fetch` before host-runtime.js runs: installWebFetch
  // must preserve that native `fetch` while still installing URL / URLSearchParams / Headers / etc.
  const nativeFetch = () => Promise.resolve(null);
  const signalHost: Record<string, unknown> = { fetch: nativeFetch, setTimeout };
  installWebFetch(signalHost, null);
  assert.equal(signalHost.fetch, nativeFetch);
  assert.equal(typeof signalHost.URL, 'function');
  assert.equal(typeof signalHost.URLSearchParams, 'function');
  const pairUrl = new (signalHost.URL as typeof URL)(
    'codex-relay://pair?serverUrl=http%3A%2F%2F192.168.1.42%3A9090&serverPublicKey=testPubKey12345&h=100.64.0.9',
  );
  assert.equal(pairUrl.protocol, 'codex-relay:');
  assert.equal(pairUrl.hostname, 'pair');
  assert.equal(pairUrl.searchParams.get('serverUrl'), 'http://192.168.1.42:9090');
  assert.equal(pairUrl.searchParams.get('serverPublicKey'), 'testPubKey12345');
});

const URLS = [
  ['https://example.com'],
  ['HTTPS://User:Pa ss@EXAMPLE.com:443/a/./b/../c?q=1 2#f g'],
  ['http://example.com:8080/'],
  ['http://example.com:80/x'],
  ['https://a.b/%7Efoo/bar%2fbaz'],
  ['https://a.b/ü/ä?ö=ß#ç'],
  ['http://[::1]:3000/p'],
  ['http://127.0.0.1:8787/items.json'],
  ['http://0x7f.1/'],
  ["https://a.b/x?y='z'"],
  ['https://a.b/a b/{c}'],
  ['../d?e#f', 'https://a.b/x/y/z'],
  ['/root', 'https://a.b/x/y'],
  ['?only', 'https://a.b/x/y?old#h'],
  ['#frag', 'https://a.b/x'],
  ['//other.host/p', 'https://a.b/x'],
  ['', 'https://a.b/x?y#z'],
  ['c', 'https://a.b/x/'],
  ['./../../..', 'https://a.b/1/2/'],
  ['http:\\\\a.b\\c\\d'],
  ['https://a.b/./a/.'],
  ['mailto:someone@example.com'],
  ['data:text/plain,hi there'],
  ['foo://host/p?q#h'],
  ['https://a.b/?a=1&b=%zz'],
  ['  https://a.b/\t\nx  '],
];

test('URL parses like node (WHATWG)', () => {
  const { g } = sandbox();
  for (const [input, base] of URLS) {
    const want = new URL(input, base);
    const got = new g.URL(input, base);
    for (const k of [
      'href',
      'protocol',
      'username',
      'password',
      'host',
      'hostname',
      'port',
      'pathname',
      'search',
      'hash',
      'origin',
    ]) {
      assert.equal(got[k], want[k], `${k} of ${JSON.stringify([input, base])}`);
    }
    assert.deepEqual([...got.searchParams], [...want.searchParams]);
  }
  for (const bad of ['', 'nope', 'http://', 'http://a:99999/', 'http://a b/', 'http://a:b/']) {
    assert.equal(URL.canParse(bad), false, bad);
    assert.throws(() => new g.URL(bad), TypeError, bad);
    assert.equal(g.URL.canParse(bad), false);
  }
  assert.equal(new g.URL('https://bücher.example/').href, new URL('https://bücher.example/').href);
});

test('URL setters and searchParams write back', () => {
  const { g } = sandbox();
  const u = new g.URL('https://a.b/x?a=1');
  const n = new URL('https://a.b/x?a=1');
  for (const x of [u, n]) {
    x.searchParams.append('b', 'two words');
    x.searchParams.set('a', 'é');
    x.pathname = '/p q/../r';
    x.hash = 'h';
    x.port = '8443';
    x.hostname = 'Other.Host';
  }
  assert.equal(u.href, n.href);
  u.search = '?z=1';
  assert.equal(u.searchParams.get('z'), '1');
  assert.equal(JSON.stringify({ u }), JSON.stringify({ u: u.href }));
});

test('URLSearchParams like node', () => {
  const { g } = sandbox();
  for (const init of [
    '?a=1&b=2&a=3',
    'x=a+b%20c&y=%E2%82%AC&z',
    [
      ['k', 'v'],
      ['k', 'w'],
    ],
    { o: 1, p: 'two' },
    '',
  ]) {
    const a = new g.URLSearchParams(init);
    const b = new URLSearchParams(init);
    assert.equal(a.toString(), b.toString());
    assert.deepEqual([...a], [...b]);
    a.sort();
    b.sort();
    a.delete('a');
    b.delete('a');
    a.append('sp ace', '*-._~!');
    b.append('sp ace', '*-._~!');
    assert.equal(a.toString(), b.toString());
    assert.equal(a.size, b.size);
  }
});

test('Headers like node', () => {
  const { g } = sandbox();
  const init = [
    ['Content-Type', 'text/plain'],
    ['X-B', ' 1 '],
    ['x-b', '2'],
    ['Set-Cookie', 'a=1'],
    ['set-cookie', 'b=2'],
  ];
  const a = new g.Headers(init);
  const b = new Headers(init);
  assert.deepEqual([...a], [...b]);
  assert.equal(a.get('x-B'), b.get('x-B'));
  assert.deepEqual(a.getSetCookie(), b.getSetCookie());
  assert.throws(() => a.set('bad name', 'x'), TypeError);
  assert.throws(() => a.set('x', 'a\nb'), TypeError);
  assert.deepEqual([...new g.Headers({ B: '1', a: '2' })], [...new Headers({ B: '1', a: '2' })]);
});

test('Request and Response construction errors are web TypeErrors / RangeErrors', async () => {
  const { g } = sandbox();
  assert.throws(() => new g.Request('/relative'), TypeError);
  assert.throws(() => new g.Request('https://u:p@a.b/'), TypeError);
  assert.throws(() => new g.Request('https://a.b/', { method: 'GET', body: 'x' }), TypeError);
  assert.throws(() => new g.Request('https://a.b/', { method: 'TRACE' }), TypeError);
  assert.equal(new g.Request('https://a.b/', { method: 'post' }).method, 'POST');
  assert.equal(new g.Request('https://a.b/', { method: 'patch' }).method, 'patch');
  // Forbidden request headers are dropped, as in browsers.
  const r = new g.Request('https://a.b/', { headers: { Cookie: 'x', 'X-Ok': '1' } });
  assert.deepEqual([...r.headers], [['x-ok', '1']]);
  assert.throws(() => new g.Response('x', { status: 204 }), TypeError);
  assert.throws(() => new g.Response(null, { status: 600 }), RangeError);
  const res = g.Response.json({ a: [1] }, { status: 201 });
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.deepEqual(await res.clone().json(), { a: [1] });
  assert.equal(await res.text(), '{"a":[1]}');
  assert.equal(res.bodyUsed, true);
  await assert.rejects(res.text(), TypeError);
  assert.equal(g.Response.error().type, 'error');
  const bytes = await new g.Response(new Uint8Array([0xe2, 0x82, 0xac])).text();
  assert.equal(bytes, '€');
  assert.throws(() => new g.Response('x').body, /ReadableStream/);
  assert.equal(new g.Response(null).body, null);
  await assert.rejects(new g.Response('x').formData(), /not supported on native targets/);
  const blob = await new g.Response('héllo', { headers: { 'content-type': 'text/x' } }).blob();
  assert.equal(blob.size, 6);
  assert.equal(blob.type, 'text/x');
  assert.equal(await blob.slice(1, 3).text(), 'é');
});

test('fetch: head, body, json; the request on the wire', async () => {
  const { g, posts } = sandbox();
  const p = g.fetch('https://api.example.com/items?x=1', {
    method: 'POST',
    body: JSON.stringify({ a: 1 }),
    headers: { 'X-T': 'y' },
  });
  assert.equal(posts.length, 1);
  const [channel, req] = posts[0];
  assert.equal(channel, 'net');
  assert.deepEqual(req, {
    op: 'fetch',
    id: 1,
    method: 'POST',
    url: 'https://api.example.com/items?x=1',
    headers: [
      ['content-type', 'text/plain;charset=UTF-8'],
      ['x-t', 'y'],
      ['accept', '*/*'],
    ],
    body: { text: '{"a":1}' },
  });
  g.__bakeNet(1, {
    type: 'head',
    status: 200,
    statusText: 'OK',
    headers: [['Content-Type', 'application/json']],
    url: 'https://api.example.com/items?x=1',
    redirected: false,
  });
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(res.type, 'basic');
  assert.throws(() => res.headers.set('x', 'y'), TypeError);
  const body = res.json();
  g.__bakeNet(1, { type: 'body', body: { text: '[1,2]' } });
  assert.deepEqual(await body, [1, 2]);
  // Binary in both directions.
  const q = g.fetch('https://a.b/bin', { method: 'PUT', body: new Uint8Array([0, 255, 128]) });
  assert.deepEqual(posts[1][1].body, { latin1: '\u0000ÿ\u0080' });
  g.__bakeNet(2, { type: 'head', status: 200, headers: [], body: { latin1: '\u0001þ' } });
  assert.deepEqual([...new Uint8Array(await (await q).arrayBuffer())], [1, 254]);
});

test('fetch errors: TypeError for network errors, before and after the head', async () => {
  const { g, posts } = sandbox();
  const p = g.fetch('https://a.b/');
  g.__bakeNet(1, { type: 'error', message: 'Failed to fetch (route abort: failed)' });
  await assert.rejects(p, (e) => e instanceof TypeError && /route abort/.test(e.message));
  const q = g.fetch('https://a.b/');
  g.__bakeNet(2, { type: 'head', status: 500, headers: [] });
  const res = await q;
  assert.equal(res.ok, false);
  const t = res.text();
  g.__bakeNet(2, { type: 'error', message: 'Failed to fetch: reset' });
  await assert.rejects(t, TypeError);
  await assert.rejects(g.fetch('ftp://a.b/'), TypeError);
  await assert.rejects(g.fetch('https://a.b/', { redirect: 'manual' }), /not supported on native targets/);
  await assert.rejects(g.fetch('nope'), TypeError);
  // redirect: 'error' rejects a redirected response.
  const r = g.fetch('https://a.b/', { redirect: 'error' });
  g.__bakeNet(posts.at(-1)[1].id, { type: 'head', status: 200, headers: [], redirected: true, url: 'https://c.d/' });
  await assert.rejects(r, TypeError);
});

test('abort: AbortError DOMException (or the reason), before and after the head; the core is told', async () => {
  const { g, posts } = sandbox();
  const c = new g.AbortController();
  let events = 0;
  c.signal.addEventListener('abort', () => events++);
  c.signal.onabort = () => events++;
  const p = g.fetch('https://a.b/', { signal: c.signal });
  c.abort();
  await assert.rejects(
    p,
    (e) => e instanceof g.DOMException && e instanceof Error && e.name === 'AbortError' && e.code === 20,
  );
  assert.equal(events, 2);
  assert.deepEqual(posts.at(-1)[1], { op: 'abort', id: 1 });
  // Late events for an aborted request are ignored.
  g.__bakeNet(1, { type: 'head', status: 200, headers: [] });
  // Already aborted: no request at all.
  const before = posts.length;
  await assert.rejects(g.fetch('https://a.b/', { signal: g.AbortSignal.abort('why') }), (e) => e === 'why');
  assert.equal(posts.length, before);
  // After the head: the body rejects.
  const c2 = new g.AbortController();
  const q = g.fetch('https://a.b/', { signal: c2.signal });
  const id = posts.at(-1)[1].id;
  g.__bakeNet(id, { type: 'head', status: 200, headers: [] });
  const res = await q;
  const text = res.text();
  c2.abort(new Error('custom'));
  await assert.rejects(text, /custom/);
  assert.equal(c2.signal.reason.message, 'custom');
  assert.throws(() => c2.signal.throwIfAborted(), /custom/);
  await flush();
});

test('AbortSignal.timeout: TimeoutError DOMException on the injected clock; any()', async () => {
  const { g, tick } = sandbox();
  const p = g.fetch('https://a.b/', { signal: g.AbortSignal.timeout(50) });
  tick();
  await assert.rejects(p, (e) => e.name === 'TimeoutError' && e.code === 23);
  const c = new g.AbortController();
  const any = g.AbortSignal.any([c.signal, g.AbortSignal.timeout(1000)]);
  c.abort('first');
  assert.equal(any.aborted, true);
  assert.equal(any.reason, 'first');
  tick();
  assert.equal(any.reason, 'first');
  assert.throws(() => new g.AbortSignal(), TypeError);
});

test('TextEncoder / TextDecoder polyfill (UTF-8) matches node', () => {
  const { g } = sandbox();
  for (const s of ['', 'abc', 'é€😀', '\ud800x', '한국어 텍스트']) {
    assert.deepEqual([...new g.TextEncoder().encode(s)], [...new TextEncoder().encode(s)], s);
  }
  for (const bytes of [
    [0xef, 0xbb, 0xbf, 0x61],
    [0xc3, 0x28],
    [0xf0, 0x9f, 0x98, 0x80],
    [0xed, 0xa0, 0x80],
    [0xe2, 0x82],
  ]) {
    const b = new Uint8Array(bytes);
    assert.equal(new g.TextDecoder().decode(b), new TextDecoder().decode(b), String(bytes));
  }
  assert.throws(() => new g.TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff])), TypeError);
  assert.throws(() => new g.TextDecoder('latin1'), RangeError);
});

test('baked snapshot (no transport): fetch rejects with a TypeError instead of hanging', async () => {
  const g = { setTimeout };
  installWebFetch(g, null);
  await assert.rejects(g.fetch('https://a.b/'), /snapshot is baked/);
});
