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
        ],
      },
      { href: 'https://app.example.test/?api=https://evil.example', storage: { token: 't123' } },
    );
    expect(storageRun.origFetch).toHaveBeenCalledTimes(0);
  });
});
