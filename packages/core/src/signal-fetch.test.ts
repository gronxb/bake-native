import { describe, expect, it, vi } from 'vitest';
import { installWebFetch } from './web-fetch.js';
import { installSignalFetch } from './signal-fetch.js';

function createSignalEnv(
  overrides: {
    fetchStart?: (url: string, method: string, headers: Record<string, string>, body: string) => Promise<any>;
    invokeModule?: (mod: string, method: string, args: any[]) => any;
  } = {},
) {
  const g: any = {
    setTimeout,
    clearTimeout,
    console,
    __bnHostListeners: Object.create(null),
    __bn: {
      fetchStart:
        overrides.fetchStart ??
        vi.fn(async () => ({
          status: 200,
          headers: { 'content-type': 'application/json', 'x-custom': 'yes' },
          body: '{"ok":true}',
        })),
      invokeModule: overrides.invokeModule,
    },
  };
  const emit = (name: string, payload: any) => {
    const list = g.__bnHostListeners[name] || [];
    for (const fn of [...list]) fn(payload);
  };
  installWebFetch(g, null);
  installSignalFetch(g);
  return { g, emit };
}

describe('installSignalFetch', () => {
  it('serializes Headers, entries, and plain objects and returns a Headers instance', async () => {
    const fetchStart = vi.fn(async () => ({
      status: 201,
      headers: { 'Content-Type': 'application/json', 'X-Relay-Nonce': 'abc123' },
      body: '{"paired":true}',
    }));
    const { g } = createSignalEnv({ fetchStart });

    const reqHeaders = new g.Headers();
    reqHeaders.set('Authorization', 'Bearer tok');
    reqHeaders.set('X-Client-Id', 'dev-1');

    const res = await g.fetch('https://relay.example/api/pair', {
      method: 'post',
      headers: reqHeaders,
      body: JSON.stringify({ code: '1234' }),
    });

    expect(fetchStart).toHaveBeenCalledTimes(1);
    const [url, method, headers, body] = fetchStart.mock.calls[0];
    expect(url).toBe('https://relay.example/api/pair');
    expect(method).toBe('POST');
    expect(headers).toEqual({
      authorization: 'Bearer tok',
      'x-client-id': 'dev-1',
      'content-type': 'text/plain;charset=UTF-8',
    });
    expect(body).toBe('{"code":"1234"}');

    expect(res.status).toBe(201);
    expect(res.ok).toBe(true);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('x-relay-nonce')).toBe('abc123');
    expect(await res.json()).toEqual({ paired: true });
  });

  it('streams SSE chunks in real time via native.HttpStream when Accept includes text/event-stream', async () => {
    const aborts: number[] = [];
    const invokeModule = vi.fn((mod: string, method: string, args: any[]) => {
      if (mod === 'HttpStream' && method === 'open') return 7;
      if (mod === 'HttpStream' && method === 'abort') {
        aborts.push(args[0]);
        return true;
      }
      throw new Error(`unexpected ${mod}.${method}`);
    });
    const { g, emit } = createSignalEnv({ invokeModule });

    const fetchPromise = g.fetch('http://127.0.0.1:4311/api/threads/t1/run', {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        'X-Client': 'bake',
      },
      body: '{"prompt":"hi"}',
    });

    expect(invokeModule).toHaveBeenCalledWith('HttpStream', 'open', [
      'http://127.0.0.1:4311/api/threads/t1/run',
      {
        method: 'POST',
        headers: {
          accept: 'text/event-stream',
          'content-type': 'application/json',
          'x-client': 'bake',
        },
        binary: true,
        stream: true,
        body: '{"prompt":"hi"}',
      },
    ]);

    emit('HttpStream.open', {
      id: 7,
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });

    const res = await fetchPromise;
    expect(res.status).toBe(200);
    expect(res.ok).toBe(true);
    expect(res.headers.get('content-type')).toBe('text/event-stream');

    const reader = res.body.getReader();
    const decoder = new g.TextDecoder();

    const p1 = reader.read();
    emit('HttpStream.chunk', { id: 7, chunk: 'event: delta\ndata: {"text":"Hel"}\n\n' });
    const c1 = await p1;
    expect(c1.done).toBe(false);
    expect(decoder.decode(c1.value)).toBe('event: delta\ndata: {"text":"Hel"}\n\n');

    emit('HttpStream.chunk', { id: 7, chunk: 'event: delta\ndata: {"text":"lo"}\n\n' });
    emit('HttpStream.done', { id: 7, status: 200, aborted: false });

    const c2 = await reader.read();
    expect(c2.done).toBe(false);
    expect(decoder.decode(c2.value)).toBe('event: delta\ndata: {"text":"lo"}\n\n');

    const c3 = await reader.read();
    expect(c3.done).toBe(true);
    expect(aborts).toEqual([]);
    expect(g.__bnHostListeners['HttpStream.chunk']).toEqual([]);
  });

  it('aborts an active HttpStream via AbortSignal and cleans up listeners', async () => {
    const aborts: number[] = [];
    const invokeModule = vi.fn((mod: string, method: string, args: any[]) => {
      if (mod === 'HttpStream' && method === 'open') return 11;
      if (mod === 'HttpStream' && method === 'abort') {
        aborts.push(args[0]);
        return true;
      }
      return null;
    });
    const { g, emit } = createSignalEnv({ invokeModule });

    const ac = new g.AbortController();
    const fetchPromise = g.fetch('http://127.0.0.1:4311/stream', {
      headers: { accept: 'text/event-stream' },
      signal: ac.signal,
    });
    emit('HttpStream.open', { id: 11, status: 200, headers: {} });
    const res = await fetchPromise;
    const reader = res.body.getReader();
    const nextRead = reader.read();

    ac.abort();
    expect(aborts).toEqual([11]);
    await expect(nextRead).rejects.toThrow(/aborted/i);
    expect(g.__bnHostListeners['HttpStream.chunk']).toEqual([]);
  });

  it('falls back to buffered fetchStart when host lacks HttpStream module', async () => {
    const fetchStart = vi.fn(async () => ({
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
      body: 'data: fallback\n\n',
    }));
    const invokeModule = vi.fn(() => {
      throw new Error('unknown module call: HttpStream.open');
    });
    const { g } = createSignalEnv({ fetchStart, invokeModule });

    const res = await g.fetch('http://127.0.0.1:4311/stream', {
      headers: { accept: 'text/event-stream' },
    });
    expect(fetchStart).toHaveBeenCalledTimes(1);
    const reader = res.body.getReader();
    const decoder = new g.TextDecoder();
    const first = await reader.read();
    expect(decoder.decode(first.value)).toBe('data: fallback\n\n');
    expect((await reader.read()).done).toBe(true);
  });

  it('streams raw binary Uint8Array chunks via __bnStreamChunk without UTF-8 re-encoding', async () => {
    const invokeModule = vi.fn((mod: string, method: string) => {
      if (mod === 'HttpStream' && method === 'open') return 42;
      if (mod === 'HttpStream' && method === 'abort') return true;
      return null;
    });
    const { g, emit } = createSignalEnv({ invokeModule });

    const fetchPromise = g.fetch('http://127.0.0.1:4311/binary', {
      stream: true,
    });

    emit('HttpStream.open', {
      id: 42,
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
    });

    const res = await fetchPromise;
    const raw1 = new Uint8Array([0x00, 0xff, 0xfe, 0x01]);
    const raw2 = new Uint8Array([0x80, 0x7f]);
    g.__bnStreamChunk(42, raw1);
    g.__bnStreamChunk(42, raw2);
    emit('HttpStream.done', { id: 42, status: 200, aborted: false });

    const all = await res.bytes();
    expect(Array.from(all)).toEqual([0x00, 0xff, 0xfe, 0x01, 0x80, 0x7f]);
  });

  it('TextDecoder polyfill preserves split multi-byte UTF-8 sequences when { stream: true }', () => {
    const { g } = createSignalEnv();
    const enc = new g.TextEncoder();
    const dec = new g.TextDecoder();
    const sample = '안녕하세요 🚀 스트리밍 테스트';
    const bytes = enc.encode(sample);
    // Split every single byte to exercise 2-, 3-, and 4-byte UTF-8 boundaries.
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += dec.decode(bytes.subarray(i, i + 1), { stream: true });
    }
    out += dec.decode();
    expect(out).toBe(sample);
  });
});

describe('native byte transfers', () => {
  it('keeps a GET response header and status when desktop JSI delivers bytes before open returns', async () => {
    const { g, emit } = createSignalEnv({
      invokeModule() {
        emit('HttpStream.open', { id: 42, status: 206, headers: { 'content-range': 'bytes 1-3/5' } });
        g.__bnStreamChunk(42, Uint8Array.of(0, 255, 128));
        emit('HttpStream.done', { id: 42 });
        return 42;
      },
    });
    const response = await g.fetch('https://example.com/partial');
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 1-3/5');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(Uint8Array.of(0, 255, 128));
  });

  it('sends only the selected bytes and preserves binary HTTP errors for both JSI delivery paths', async () => {
    const invokeModule = vi.fn((_module: string, _method: string, _args: any[]) => 23);
    const { g, emit } = createSignalEnv({ invokeModule });
    const bytes = Uint8Array.of(55, 0, 128, 255, 0, 66);
    const view = bytes.subarray(1, 5);
    for (const body of [
      view,
      new DataView(bytes.buffer, 1, 4),
      view.slice().buffer,
      new g.Blob([view], { type: 'image/png' }),
    ]) {
      const pending = g.fetch('http://localhost/echo', { method: 'POST', body });
      const options = invokeModule.mock.calls.at(-1)![2][1];
      expect(options.body).toEqual(view);
      expect(options.headers['content-type']).toBe(body.type);
      emit('HttpStream.open', { id: 23, status: 422, headers: { 'content-type': 'image/png' } });
      emit('HttpStream.chunk', { id: 23, chunk: view.subarray(0, 2) });
      g.__bnStreamChunk(23, view.subarray(2));
      emit('HttpStream.done', { id: 23 });
      const response = await pending;
      expect(response.status).toBe(422);
      const blob = await response.blob();
      expect(blob.type).toBe('image/png');
      expect(await blob.bytes()).toEqual(view);
      await expect(response.text()).rejects.toThrow(/read/);
    }
  });

  it('snapshots multipart Request entries, including repeated files, and consumes the request once', async () => {
    const invokeModule = vi.fn((_module: string, _method: string, _args: any[]) => 5);
    const { g, emit } = createSignalEnv({ invokeModule });
    const form = new g.FormData();
    const file = new g.File([Uint8Array.of(0, 254, 255)], '사진.png', { type: 'image/png' });
    form.append('tag', 'old');
    form.append('images', file);
    form.append('tag', 'duplicate');
    form.set('tag', 'one\ntwo');
    form.append('images', new g.Blob(['hello']), 'a"\r\nInjected: value');
    expect([...form.keys()]).toEqual(['tag', 'images', 'images']);
    expect(form.get('images')).toBe(file);
    const req = new g.Request('https://example.com/upload', { method: 'POST', body: form });
    form.delete('images');
    const pending = g.fetch(req);
    const options = invokeModule.mock.calls[0][2][1];
    const wire = new Response(options.body, { headers: options.headers });
    const parsed = await wire.formData();
    expect(parsed.get('tag')).toBe('one\r\ntwo');
    const [first, second] = parsed.getAll('images') as File[];
    expect(first.name).toBe('사진.png');
    expect(first.type).toBe('image/png');
    expect(await first.bytes()).toEqual(Uint8Array.of(0, 254, 255));
    expect(new TextDecoder().decode(options.body)).toContain('filename="a%22%0D%0AInjected: value"');
    expect(second.name).toBe('a"\r\nInjected: value');
    expect(await second.text()).toBe('hello');
    expect(req.bodyUsed).toBe(true);
    await expect(g.fetch(req)).rejects.toThrow(/read/);
    emit('HttpStream.open', { id: 5, status: 200 });
    emit('HttpStream.chunk', { id: 5, chunk: new TextEncoder().encode('{"result":"업로드"}') });
    emit('HttpStream.done', { id: 5 });
    expect(await (await pending).json()).toEqual({ result: '업로드' });
  });

  it('rejects binary bodies on obsolete text-only hosts before any corrupt upload', async () => {
    const { g } = createSignalEnv();
    await expect(g.fetch('https://example.org', { method: 'POST', body: Uint8Array.of(255) })).rejects.toThrow(
      /HttpStream/,
    );
    expect(g.__bn.fetchStart).not.toHaveBeenCalled();
  });
});

describe('fetch body ownership', () => {
  it('rejects GET and HEAD bodies before consuming a multipart request or calling the host', async () => {
    const invokeModule = vi.fn((_mod: string, _fn: string, _args: any[]) => 1);
    const { g, emit } = createSignalEnv({ invokeModule });
    const form = new g.FormData();
    form.append('upload', new g.Blob([Uint8Array.of(0, 255)]), 'a.bin');
    const url = 'https://example.org/upload';
    const req = new g.Request(url, { method: 'POST', body: form });
    await expect(g.fetch(url, { body: form })).rejects.toThrow(/GET/);
    await expect(g.fetch(url, { method: 'HEAD', body: new ArrayBuffer(0) })).rejects.toThrow(/HEAD/);
    await expect(g.fetch(req, { method: 'GET' })).rejects.toThrow(/GET/);
    expect(req.bodyUsed).toBe(false);
    expect(invokeModule).not.toHaveBeenCalled();
    const copy = req.clone();
    expect(req.bodyUsed).toBe(false);
    const pending = g.fetch(req, { body: null });
    expect(req.bodyUsed).toBe(true);
    const [, options] = invokeModule.mock.calls[0][2];
    expect(options.body).toEqual(await copy.bytes());
    expect(options.headers['content-type']).toBe(req.headers.get('Content-Type'));
    emit('HttpStream.open', { id: 1, status: 204 });
    emit('HttpStream.done', { id: 1 });
    const response = await pending;
    expect(response.body).toBeNull();
    expect(await response.text()).toBe('');
    expect(response.bodyUsed).toBe(false);
  });

  it('honors a preinstalled AbortSignal when a multipart Request is cloned and sent', async () => {
    const g: any = { AbortController, AbortSignal, __bn: { fetchStart: vi.fn(), invokeModule: vi.fn(() => 9) } };
    installWebFetch(g, null);
    installSignalFetch(g);
    const controller = new g.AbortController();
    const req = new g.Request('https://example.org', {
      method: 'POST',
      body: new g.FormData(),
      signal: controller.signal,
    });
    const copy = req.clone();
    expect(copy.signal).toBeInstanceOf(AbortSignal);
    const request = g.fetch(copy);
    controller.abort(new Error('cancel upload'));
    await expect(request).rejects.toThrow('cancel upload');
    expect(g.__bn.invokeModule).toHaveBeenLastCalledWith('HttpStream', 'abort', [9]);
  });

  it('discards queued bytes when the request is aborted after headers arrive', async () => {
    const { g, emit } = createSignalEnv({ invokeModule: () => 3 });
    const controller = new g.AbortController();
    const pending = g.fetch('https://example.org/download', { signal: controller.signal });
    emit('HttpStream.open', { id: 3, status: 200 });
    emit('HttpStream.chunk', { id: 3, chunk: Uint8Array.of(0, 255) });
    const response = await pending;
    controller.abort();
    await expect(response.body.getReader().read()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('prevents a second read of a partially consumed or cancelled byte stream', async () => {
    const { g, emit } = createSignalEnv({ invokeModule: () => 3 });
    for (const cancel of [false, true]) {
      const pending = g.fetch('https://example.org/download');
      emit('HttpStream.open', { id: 3, status: 200 });
      emit('HttpStream.chunk', { id: 3, chunk: Uint8Array.of(0, 255) });
      emit('HttpStream.chunk', { id: 3, chunk: Uint8Array.of(128) });
      emit('HttpStream.done', { id: 3 });
      const res = await pending;
      const reader = res.body.getReader();
      await expect(res.bytes()).rejects.toThrow(/locked/);
      expect(res.bodyUsed).toBe(false);
      if (cancel) await reader.cancel();
      else expect((await reader.read()).value).toEqual(Uint8Array.of(0, 255));
      reader.releaseLock();
      expect(res.bodyUsed).toBe(true);
      await expect(res.blob()).rejects.toThrow(/read/);
    }
  });
});

describe('Response.clone', () => {
  it('lets a buffered response and its clone each read the full body', async () => {
    const { g } = createSignalEnv();
    const res = await g.fetch('https://example.test/data');
    const copy = res.clone();
    expect(copy.status).toBe(200);
    expect(copy.headers.get('x-custom')).toBe('yes');
    expect(await copy.text()).toBe('{"ok":true}');
    expect(await res.json()).toEqual({ ok: true });
    expect(res.bodyUsed).toBe(true);
    expect(copy.bodyUsed).toBe(true);
  });

  it('tees a streaming response so both branches see every chunk', async () => {
    const invokeModule = vi.fn((mod: string, method: string) => {
      if (mod === 'HttpStream' && method === 'open') return 9;
      return undefined;
    });
    const { g, emit } = createSignalEnv({ invokeModule });
    const pending = g.fetch('http://127.0.0.1:4311/stream', { headers: { accept: 'text/event-stream' } });
    emit('HttpStream.open', { id: 9, status: 200, headers: { 'content-type': 'text/event-stream' } });
    const res = await pending;
    const copy = res.clone();
    emit('HttpStream.chunk', { id: 9, chunk: 'data: a\n\n' });
    emit('HttpStream.chunk', { id: 9, chunk: 'data: b\n\n' });
    emit('HttpStream.done', { id: 9, status: 200, aborted: false });
    const [left, right] = await Promise.all([res.text(), copy.text()]);
    expect(left).toBe('data: a\n\ndata: b\n\n');
    expect(right).toBe(left);
  });

  it('refuses to clone a response whose body was already read', async () => {
    const { g } = createSignalEnv();
    const res = await g.fetch('https://example.test/data');
    await res.text();
    expect(() => res.clone()).toThrow(TypeError);
  });
});

describe('signalFetch redirect', () => {
  const redirectEnv = (knows = true) => {
    const calls: any[][] = [];
    const fetchStart = vi.fn(async () => ({ status: 200, headers: {}, body: '' }));
    const env = createSignalEnv({
      fetchStart,
      invokeModule: (_module, method, args) => {
        calls.push([method, ...args]);
        return 9;
      },
    });
    if (knows) env.g.__bn.fetchRedirect = true;
    return { ...env, calls, fetchStart };
  };

  it.each([301, 302, 303, 307, 308])("rejects a %i with redirect: 'error' and ends the request", async (status) => {
    const { g, emit, calls } = redirectEnv();
    const pending = g.fetch('https://a.example/', { method: 'POST', body: 'note', redirect: 'error' });
    expect(calls[0][2].redirect).toBe('error');
    emit('HttpStream.open', { id: 9, status, url: 'https://a.example/', headers: {} });
    await expect(pending).rejects.toThrow(TypeError);
    expect(calls.at(-1)).toEqual(['abort', 9]);
    expect(g.__bnHostListeners['HttpStream.open']).toEqual([]);
  });

  it("passes every other status with redirect: 'error', and leaves the default request as it was", async () => {
    const { g, emit, calls } = redirectEnv();
    for (const status of [200, 300, 304, 404]) {
      const pending = g.fetch('https://a.example/', { redirect: 'error' });
      emit('HttpStream.open', { id: 9, status, url: 'https://a.example/', headers: {} });
      emit('HttpStream.done', { id: 9, status });
      expect((await pending).status).toBe(status);
    }
    const followed = g.fetch('https://a.example/');
    expect(calls.at(-1)![2]).not.toHaveProperty('redirect');
    emit('HttpStream.open', { id: 9, status: 307, headers: {} });
    emit('HttpStream.done', { id: 9, status: 307 });
    expect((await followed).status).toBe(307);
  });

  it('sends nothing when the host or the mode cannot stop at a redirect', async () => {
    const old = redirectEnv(false);
    await expect(old.g.fetch('https://a.example/', { redirect: 'error' })).rejects.toThrow(/installed app is too old/);
    const current = redirectEnv();
    await expect(current.g.fetch('https://a.example/', { redirect: 'manual' })).rejects.toThrow(/not supported/);
    const request = new current.g.Request('https://a.example/', { redirect: 'manual' });
    await expect(current.g.fetch(request)).rejects.toThrow(/not supported/);
    // A failed open must not fall back to the buffered transport, which follows.
    const { g, fetchStart } = redirectEnv();
    g.__bn.invokeModule = () => 0;
    await expect(g.fetch('https://a.example/', { redirect: 'error' })).rejects.toThrow(TypeError);
    for (const env of [old, current]) {
      expect(env.calls).toEqual([]);
      expect(env.fetchStart).not.toHaveBeenCalled();
    }
    expect(fetchStart).not.toHaveBeenCalled();
  });
});

describe('installSignalFetch prefetch metadata & credentials', () => {
  it('tracks prefetched claims and preserves url, redirected, and statusText from HttpStream.open', async () => {
    const invokeModule = vi.fn((mod: string, method: string) => {
      if (mod === 'HttpStream' && method === 'open') return 21;
      return undefined;
    });
    const { g, emit } = createSignalEnv({ invokeModule });

    const pending = g.fetch('https://api.example.test/items?id=7', {
      headers: { accept: 'application/json' },
      credentials: 'include',
    });

    expect(invokeModule).toHaveBeenCalledWith('HttpStream', 'open', [
      'https://api.example.test/items?id=7',
      {
        method: 'GET',
        headers: { accept: 'application/json' },
        binary: true,
        stream: false,
        body: '',
        credentials: 'include',
      },
    ]);

    emit('HttpStream.open', {
      id: 21,
      status: 200,
      statusText: 'OK',
      url: 'https://cdn.example.test/items/7',
      redirected: true,
      prefetched: true,
      headers: { 'content-type': 'application/json' },
    });
    emit('HttpStream.chunk', { id: 21, chunk: '{"ok":true}' });
    emit('HttpStream.done', { id: 21, status: 200, aborted: false });

    const res = await pending;
    expect(res.url).toBe('https://cdn.example.test/items/7');
    expect(res.redirected).toBe(true);
    expect(res.statusText).toBe('OK');
    expect(await res.json()).toEqual({ ok: true });
    expect(g.__bakePrefetchStats?.claimed).toBe(1);
  });
});

describe('signalFetch Request/Response WHATWG conformance', () => {
  it('validates requests via Request: method normalization, forbidden methods, header null->"null", Cookie guard, invalid signal', async () => {
    const fetchStart = vi.fn(async () => ({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: 'ok',
    }));
    const { g } = createSignalEnv({ fetchStart });

    // Standard methods normalize ('put' -> 'PUT'); custom valid tokens ('patch', 'custom') preserve case per WHATWG Fetch.
    await g.fetch('https://example.test/a', { method: 'put', body: '1' });
    expect(fetchStart.mock.calls.at(-1)![1]).toBe('PUT');

    await g.fetch('https://example.test/a', { method: 'patch', body: '1' });
    expect(fetchStart.mock.calls.at(-1)![1]).toBe('patch');

    await g.fetch('https://example.test/a', { method: 'custom', body: '1' });
    expect(fetchStart.mock.calls.at(-1)![1]).toBe('custom');

    // Forbidden methods and invalid method tokens reject with TypeError.
    for (const badMethod of ['CONNECT', 'connect', 'TRACE', 'TRACK', 'GET POST', '']) {
      await expect(g.fetch('https://example.test/a', { method: badMethod })).rejects.toThrow(TypeError);
    }

    // Header values convert null -> "null", invalid header names reject, and forbidden request headers (Cookie) are dropped.
    await g.fetch('https://example.test/b', {
      headers: { 'X-Null': null as any, Cookie: 'sid=secret', 'X-Ok': '1' },
    });
    const sentHeaders = fetchStart.mock.calls.at(-1)![2];
    expect(sentHeaders).toEqual({ 'x-null': 'null', 'x-ok': '1' });
    await expect(g.fetch('https://example.test/b', { headers: { 'bad name': '1' } })).rejects.toThrow(TypeError);

    // Custom [Symbol.iterator] on Headers subclass is honored.
    class CustomHeaders extends g.Headers {
      *[Symbol.iterator]() {
        yield ['x-from-iter', 'yes'];
      }
    }
    await g.fetch('https://example.test/c', { headers: new CustomHeaders([['x-ignored', 'no']]) });
    expect(fetchStart.mock.calls.at(-1)![2]).toEqual({ 'x-from-iter': 'yes' });

    // Invalid signal, mode, credentials, cache, window reject with TypeError.
    await expect(g.fetch('https://example.test/d', { signal: {} })).rejects.toThrow(TypeError);
    await expect(g.fetch('https://example.test/d', { mode: 'navigate' })).rejects.toThrow(TypeError);
    await expect(g.fetch('https://example.test/d', { credentials: 'bogus' })).rejects.toThrow(TypeError);
    await expect(g.fetch('https://example.test/d', { cache: 'only-if-cached', mode: 'cors' })).rejects.toThrow(
      TypeError,
    );
    await expect(g.fetch('https://example.test/d', { window: {} })).rejects.toThrow(TypeError);
  });

  it('returns instanceof Response with formData(), immutable headers, #fragment-stripped url, and null-body statuses', async () => {
    // 1. Buffered fetchStart path
    const fetchStart = vi.fn(async () => ({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1&b=hello+world',
    }));
    const { g } = createSignalEnv({ fetchStart });

    const res = await g.fetch('https://example.test/form?x=1#frag');
    expect(res).toBeInstanceOf(g.Response);
    expect(Object.prototype.toString.call(res)).toBe('[object Response]');
    expect(res.url).toBe('https://example.test/form?x=1');
    expect(res.headers).toBeInstanceOf(g.Headers);
    expect(() => res.headers.set('x-mut', '1')).toThrow(TypeError);
    expect(() => res.clone().headers.delete('content-type')).toThrow(TypeError);

    const fd = await res.formData();
    expect(fd).toBeInstanceOf(g.FormData);
    expect(fd.get('a')).toBe('1');
    expect(fd.get('b')).toBe('hello world');

    // 2. Streaming HttpStream path: fragment stripping, multipart formData(), and null-body statuses (101, 103, 204, 205, 304).
    let nextId = 100;
    const { g: sg, emit } = createSignalEnv({
      invokeModule: (mod, method) => (mod === 'HttpStream' && method === 'open' ? ++nextId : true),
    });

    const mpPending = sg.fetch('https://example.test/mp#top');
    const mpId = nextId;
    emit('HttpStream.open', {
      id: mpId,
      status: 200,
      url: 'https://cdn.example.test/mp#section',
      headers: { 'content-type': 'multipart/form-data; boundary=B' },
    });
    emit('HttpStream.chunk', {
      id: mpId,
      chunk: '--B\r\nContent-Disposition: form-data; name="field"\r\n\r\nval\r\n--B--\r\n',
    });
    emit('HttpStream.done', { id: mpId });
    const mpRes = await mpPending;
    expect(mpRes).toBeInstanceOf(sg.Response);
    expect(mpRes.url).toBe('https://cdn.example.test/mp');
    expect(() => mpRes.headers.append('x-no', '1')).toThrow(TypeError);
    const mpFd = await mpRes.formData();
    expect(mpFd.get('field')).toBe('val');

    for (const status of [101, 103, 204, 205, 304]) {
      const p = sg.fetch(`https://example.test/null/${status}`);
      const id = nextId;
      emit('HttpStream.open', { id, status, headers: {} });
      emit('HttpStream.done', { id });
      const r = await p;
      expect(r).toBeInstanceOf(sg.Response);
      expect(r.status).toBe(status);
      expect(r.body).toBeNull();
      expect(r.bodyUsed).toBe(false);
      expect(await r.text()).toBe('');
      expect(r.bodyUsed).toBe(false);
    }
  });
});
