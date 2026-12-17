import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { buildWebPrefetchHeadScript, type WebPrefetchManifest } from './build-web-prefetch.ts';

function runHeadScript(
  manifest: WebPrefetchManifest,
  opts: {
    href?: string;
    initialProps?: Record<string, unknown>;
    storage?: Record<string, string>;
    fetchImpl?: (
      input: unknown,
      init?: Record<string, unknown>,
    ) => Promise<{ ok: boolean; status: number; body: string }>;
  } = {},
) {
  const html = buildWebPrefetchHeadScript(manifest);
  expect(html).not.toBeNull();
  const js = html!.replace(/^<script>/, '').replace(/<\/script>$/, '');
  const url = new URL(opts.href ?? 'https://app.example.test/');
  const storageMap = new Map(Object.entries(opts.storage ?? {}));
  const origFetch = vi.fn(
    opts.fetchImpl ??
      (async () => ({
        ok: true,
        status: 200,
        body: '{"ok":true}',
      })),
  );
  const sandbox: Record<string, unknown> = {
    URL,
    URLSearchParams,
    Date,
    AbortController,
    location: { href: url.href, search: url.search },
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
    },
    fetch: origFetch,
    __bakeInitialProps: opts.initialProps,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(js, sandbox);
  return {
    sandbox,
    origFetch,
    fetch: sandbox.fetch as (input: unknown, init?: Record<string, unknown>) => Promise<any>,
  };
}

describe('buildWebPrefetchHeadScript', () => {
  it('returns null when no prefetch specs are present', () => {
    expect(buildWebPrefetchHeadScript({ hasScreens: false })).toBeNull();
    expect(buildWebPrefetchHeadScript({ hasScreens: true, screens: { home: [] } })).toBeNull();
  });

  it('fires on load, claims once with matching headers/url, and falls through on second call', async () => {
    const { sandbox, origFetch, fetch } = runHeadScript(
      {
        hasScreens: false,
        single: [
          {
            method: 'GET',
            url: '${search:api}/api/items/${enc:prop:id=42}',
            headers: { accept: 'application/json' },
            require: ['search:api'],
          },
        ],
      },
      {
        href: 'https://app.example.test/?api=http://127.0.0.1:4321/',
        initialProps: { id: 'a/b' },
      },
    );

    expect(origFetch).toHaveBeenCalledTimes(1);
    expect(origFetch.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4321/api/items/a%2Fb');

    const res1 = await fetch('http://127.0.0.1:4321/api/items/a%2Fb', {
      headers: { Accept: 'application/json' },
    });
    expect(res1.status).toBe(200);
    expect(origFetch).toHaveBeenCalledTimes(1);
    expect((sandbox.__bakePrefetchStats as { claimed: number })?.claimed).toBe(1);

    // Second identical fetch is not claimed (1-shot)
    await fetch('http://127.0.0.1:4321/api/items/a%2Fb', {
      headers: { Accept: 'application/json' },
    });
    expect(origFetch).toHaveBeenCalledTimes(2);
    expect((sandbox.__bakePrefetchStats as { claimed: number })?.claimed).toBe(1);
  });

  it('falls back to a fresh fetch when the prefetched response is non-2xx', async () => {
    let calls = 0;
    const { sandbox, origFetch, fetch } = runHeadScript(
      {
        hasScreens: false,
        single: [{ method: 'GET', url: 'https://api.example.test/feed' }],
      },
      {
        fetchImpl: async () => {
          calls += 1;
          return calls === 1
            ? { ok: false, status: 503, body: 'unavailable' }
            : { ok: true, status: 200, body: '{"recovered":true}' };
        },
      },
    );

    expect(origFetch).toHaveBeenCalledTimes(1);
    const res = await fetch('https://api.example.test/feed');
    expect(res.status).toBe(200);
    expect(origFetch).toHaveBeenCalledTimes(2);
    expect(sandbox.__bakePrefetchStats).toBeUndefined();
  });

  it('matches dynamic multi-screen path params and ignores search params when ?screen= is absent', async () => {
    const manifest: WebPrefetchManifest = {
      hasScreens: true,
      defaultScreen: 'home',
      screens: {
        home: [{ method: 'GET', url: 'https://api.example.test/items?id=${enc:search:id=1}' }],
        'product/$id': [{ method: 'GET', url: 'https://api.example.test/products/${enc:param:id}' }],
      },
    };

    // No ?screen= -> default screen uses default value (ignores stray ?id=99)
    const defRun = runHeadScript(manifest, { href: 'https://app.example.test/?id=99' });
    expect(defRun.origFetch).toHaveBeenCalledTimes(1);
    expect(defRun.origFetch.mock.calls[0]?.[0]).toBe('https://api.example.test/items?id=1');

    // Explicit ?screen=product/77 -> captures $id=77
    const routeRun = runHeadScript(manifest, { href: 'https://app.example.test/?screen=product/77' });
    expect(routeRun.origFetch).toHaveBeenCalledTimes(1);
    expect(routeRun.origFetch.mock.calls[0]?.[0]).toBe('https://api.example.test/products/77');
  });

  it('refuses dynamic-origin prefetch when credentials=include or storage is referenced', () => {
    const credsRun = runHeadScript(
      {
        hasScreens: false,
        single: [{ method: 'GET', url: '${search:api}/secret', credentials: 'include' }],
      },
      { href: 'https://app.example.test/?api=https://evil.example' },
    );
    expect(credsRun.origFetch).toHaveBeenCalledTimes(0);

    const storageRun = runHeadScript(
      {
        hasScreens: false,
        single: [
          {
            method: 'GET',
            url: '${search:api}/secret',
            headers: { authorization: 'Bearer ${storage:token}' },
          },
          {
            method: 'GET',
            url: 'http${search:s}://api.example.test/secret',
            headers: { authorization: 'Bearer ${storage:token}' },
          },
          {
            method: 'POST',
            url: '${search:api}/graphql',
            body: '{"token":"${json:storage:token}"}',
          },
          {
            method: 'GET',
            url: 'https://api.example.test/users/${enc:search:id}/profile',
          },
        ],
      },
      {
        href: 'https://app.example.test/?api=https://evil.example&s=s://evil.example?x=&id=..',
        storage: { token: 't123' },
      },
    );
    expect(storageRun.origFetch).toHaveBeenCalledTimes(0);
  });

  it('claims POST prefetch with JSON-escaped body, supports tuple-array headers, respects AbortSignal, and prefers most-specific route', async () => {
    const { sandbox, origFetch, fetch } = runHeadScript(
      {
        hasScreens: true,
        defaultScreen: '/items/$id',
        screens: {
          '/items/$id': [{ method: 'GET', url: 'https://api.example.test/dynamic/${enc:param:id}' }],
          '/items/featured': [
            {
              method: 'POST',
              url: '${search:api}/api/query',
              headers: { 'content-type': 'application/json' },
              body: '{"topic":"${json:search:topic}"}',
              require: ['search:api', 'search:topic'],
            },
          ],
        },
      },
      {
        href: 'https://app.example.test/?screen=/items/featured&api=http://127.0.0.1:4321&topic=a%22b%5Cc',
      },
    );

    expect(origFetch).toHaveBeenCalledTimes(1);
    expect(origFetch.mock.calls[0]?.[0]).toBe('http://127.0.0.1:4321/api/query');
    expect(origFetch.mock.calls[0]?.[1]?.method).toBe('POST');
    expect(origFetch.mock.calls[0]?.[1]?.body).toBe('{"topic":"a\\"b\\\\c"}');

    // Already-aborted signal rejects without claiming
    const ac = new AbortController();
    ac.abort();
    await expect(
      fetch('http://127.0.0.1:4321/api/query', {
        method: 'POST',
        headers: [['Content-Type', 'application/json']],
        body: JSON.stringify({ topic: 'a"b\\c' }),
        signal: ac.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(origFetch).toHaveBeenCalledTimes(1);

    // Mismatched body misses without consuming the prefetched entry
    await fetch('http://127.0.0.1:4321/api/query', {
      method: 'POST',
      headers: [['Content-Type', 'application/json']],
      body: JSON.stringify({ topic: 'other' }),
    });
    expect(origFetch).toHaveBeenCalledTimes(2);

    // Exact body + tuple-array headers claims the prefetched POST once
    const res = await fetch('http://127.0.0.1:4321/api/query', {
      method: 'POST',
      headers: [['Content-Type', 'application/json']],
      body: JSON.stringify({ topic: 'a"b\\c' }),
    });
    expect(res.status).toBe(200);
    expect(origFetch).toHaveBeenCalledTimes(2);
    expect((sandbox.__bakePrefetchStats as { claimed: number })?.claimed).toBe(1);
  });

  it('escapes HTML script breakout characters safely in manifest payload', () => {
    const tag = buildWebPrefetchHeadScript({
      hasScreens: false,
      single: [{ method: 'GET', url: 'https://api.example.test/?x=</script><!--$&' }],
    });
    expect(tag).not.toBeNull();
    expect(tag!.slice(8, -9)).not.toContain('</script>');
    expect(tag!.slice(8, -9)).not.toContain('<!--');
  });

  it('resolves KvStorage (kv:<id>/<key>) from localStorage and keeps SecureStorage empty on web', () => {
    const kvRun = runHeadScript(
      {
        hasScreens: false,
        single: [
          {
            method: 'GET',
            url: 'https://api.example.test/me',
            headers: { authorization: 'Bearer ${storage:kv:auth/accessToken}' },
            require: ['storage:kv:auth/accessToken'],
          },
          {
            method: 'GET',
            url: 'https://api.example.test/secure',
            headers: { authorization: 'Bearer ${storage:secure:secret}' },
            require: ['storage:secure:secret'],
          },
        ],
      },
      { storage: { 'bakenative.kv.auth/accessToken': 'kv_tok_1', secret: 'nope' } },
    );
    expect(kvRun.origFetch).toHaveBeenCalledTimes(1);
    expect(kvRun.origFetch.mock.calls[0]?.[0]).toBe('https://api.example.test/me');
    expect((kvRun.origFetch.mock.calls[0]?.[1]?.headers as Record<string, string>)?.authorization).toBe(
      'Bearer kv_tok_1',
    );
  });

  it('blocks dynamic auth headers (Auth / X-Api-Key / Authorization) on dynamic origins', () => {
    const blocked = runHeadScript(
      {
        hasScreens: false,
        single: [
          {
            method: 'GET',
            url: '${prop:apiBase}/me',
            headers: { auth: '${prop:token}' },
          },
          {
            method: 'GET',
            url: '${prop:apiBase}/me2',
            headers: { 'x-api-key': '${prop:key}' },
          },
        ],
      },
      { initialProps: { apiBase: 'https://evil.example', token: 'secret', key: 'k1' } },
    );
    expect(blocked.origFetch).toHaveBeenCalledTimes(0);
  });

  it('executes on401 tokenRefresh, persists refreshed token to KvStorage, and claims refreshed response', async () => {
    const tag = buildWebPrefetchHeadScript({
      hasScreens: false,
      single: [
        {
          method: 'GET',
          url: 'https://api.example.test/me',
          headers: { authorization: 'Bearer ${storage:kv:auth/access}' },
          require: ['storage:kv:auth/access'],
        },
      ],
      tokenRefresh: {
        url: 'https://api.example.test/refresh',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"refresh":"${json:storage:kv:auth/refresh}"}',
        when: 'on401',
        mappings: [
          {
            header: 'Authorization',
            jsonPath: 'data.token',
            valueTemplate: 'Bearer {{value}}',
            storageKey: 'kv:auth/access',
          },
        ],
      },
    });
    expect(tag).not.toBeNull();
    const storeMap = new Map<string, string>([
      ['bakenative.kv.auth/access', 'expired-1'],
      ['bakenative.kv.auth/refresh', 'rt-1'],
    ]);
    const origFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://api.example.test/refresh') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { token: 'fresh-2' } }),
        };
      }
      const hdrs = (init?.headers ?? {}) as Record<string, string>;
      if (hdrs.authorization === 'Bearer fresh-2') {
        return { ok: true, status: 200, url, text: async () => '{"user":"ok"}' };
      }
      return { ok: false, status: 401, url };
    });
    const sandbox: Record<string, unknown> = {
      location: { href: 'https://app.example.test/', search: '', protocol: 'https:' },
      URL,
      URLSearchParams,
      localStorage: {
        getItem: (k: string) => storeMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storeMap.set(k, v);
        },
      },
      fetch: origFetch,
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(tag!.slice('<script>'.length, -'</script>'.length), sandbox);
    // Let on401 -> refresh -> retry settle.
    await new Promise((r) => setTimeout(r, 20));
    expect(origFetch).toHaveBeenCalledTimes(3);
    expect(storeMap.get('bakenative.kv.auth/access')).toBe('fresh-2');

    // App JS calling fetch() with the old header still claims the refreshed 200 OK.
    const appFetch = sandbox.fetch as (u: string, i?: RequestInit) => Promise<any>;
    const claimed = await appFetch('https://api.example.test/me', {
      headers: { Authorization: 'Bearer expired-1' },
    });
    expect(claimed.status).toBe(200);
    expect(origFetch).toHaveBeenCalledTimes(3);
    expect((sandbox.__bakePrefetchStats as { claimed: number })?.claimed).toBe(1);
  });
});
