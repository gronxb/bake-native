import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  createWebDevServerConfig,
  createWebDevSession,
  normalizeDevModuleUrl,
} from '../src/dev-server.ts';

describe('normalizeDevModuleUrl', () => {
  test('strips /@id/ prefix and restores null byte markers', () => {
    assert.equal(normalizeDevModuleUrl('/src/App.tsx'), '/src/App.tsx');
    assert.equal(normalizeDevModuleUrl('/@id/__x00__bake-client'), '\0bake-client');
    assert.equal(normalizeDevModuleUrl('/@id/virtual:entry'), 'virtual:entry');
  });
});

describe('createWebDevServerConfig', () => {
  test('wires React Fast Refresh, prebundle deps, fs.allow, and hotUpdateEnvironments', async () => {
    let handled = 0;
    let refreshOpts: any = null;
    const httpServer = {} as any;
    const cfg = createWebDevServerConfig({
      root: '/real/app',
      projectRoot: '/app',
      publicDir: '/app/public',
      cacheDir: '/app/.bake/vite',
      isReact: true,
      define: { __BAKE_TARGET__: '"web"' },
      plugins: [{ name: 'bake-dev-client' }],
      refreshPluginFactory: (opts) => {
        refreshOpts = opts;
        return { name: 'react-refresh' };
      },
      httpServer,
      fsAllow: ['/app', '/real/app'],
      onHotUpdateHandled: () => {
        handled++;
      },
    });
    assert.equal(cfg.server?.middlewareMode, true);
    assert.equal(cfg.publicDir, '/app/public');
    assert.equal(cfg.server?.watch, null);
    const hmr = cfg.server?.hmr as any;
    assert.equal(hmr.server, httpServer);
    assert.equal((cfg as any).oxc.jsx.refresh, true);
    assert.equal(refreshOpts.cwd, '/app');
    assert.equal((cfg.plugins as any[]).length, 2);
    assert.ok(cfg.optimizeDeps?.include?.includes('react-dom/client'));

    let hmrEnv: any = null;
    await (cfg.server as any).hotUpdateEnvironments(
      { environments: { client: { name: 'client' } } },
      async (env: any) => {
        hmrEnv = env;
      },
    );
    assert.deepEqual(hmrEnv, { name: 'client' });
    assert.equal(handled, 1);

    await assert.rejects(
      () =>
        (cfg.server as any).hotUpdateEnvironments(
          { environments: { client: { name: 'client' } } },
          async () => {
            throw new Error('hmr failed');
          },
        ),
      /hmr failed/,
    );
    assert.equal(handled, 2);
  });

  test('configures Octane without React OXC JSX and handles React without refresh plugin', () => {
    const octaneCfg = createWebDevServerConfig({
      root: '/real/app',
      projectRoot: '/app',
      publicDir: '/app/public',
      cacheDir: '/app/.bake/vite',
      isReact: false,
      define: {},
      plugins: [{ name: 'bake-dev-client' }],
      httpServer: {} as any,
      fsAllow: ['/app'],
      onHotUpdateHandled: () => {},
    });
    assert.deepEqual(octaneCfg.resolve?.dedupe, ['octane']);
    assert.equal((octaneCfg as any).oxc, undefined);
    assert.deepEqual(octaneCfg.optimizeDeps?.include, []);
    assert.equal((octaneCfg.plugins as any[]).length, 1);

    const reactNoRefresh = createWebDevServerConfig({
      root: '/real/app',
      projectRoot: '/app',
      publicDir: '/app/public',
      cacheDir: '/app/.bake/vite',
      isReact: true,
      define: {},
      plugins: [],
      refreshPluginFactory: undefined,
      httpServer: {} as any,
      fsAllow: ['/app'],
      onHotUpdateHandled: () => {},
    });
    assert.equal((reactNoRefresh as any).oxc.jsx.refresh, false);
    assert.equal((reactNoRefresh.plugins as any[]).length, 0);
  });
});

describe('createWebDevSession', () => {
  test('walks module graph, delegates dev hooks, tracks hot stats, and closes cleanly', async () => {
    const sent: any[] = [];
    const emitted: string[] = [];
    const invalidated: string[] = [];
    const hotListeners = new Map<string, (...args: any[]) => void>();
    let closed = false;
    let invalidatedAll = 0;
    let nextCalled = false;
    const graph = new Map<string, any>([
      [
        '/entry.js',
        { id: '/app/entry.js', importedModules: new Set([{ url: '/@id/__x00__virt' }, { url: '/bad.js' }]) },
      ],
      ['\0virt', { id: '\0virt', importedModules: new Set() }],
    ]);
    const mockServer = {
      transformIndexHtml: async (url: string, html: string) => `${url}:${html}`,
      middlewares: (_req: any, _res: any, next: () => void) => next(),
      watcher: { emit: (_evt: string, file: string) => emitted.push(file) },
      close: async () => {
        closed = true;
      },
      environments: {
        client: {
          transformRequest: async (url: string) => {
            if (url === '/bad.js') throw new Error('syntax error');
            return { code: `import "/bad.js"; // ${url}` };
          },
          moduleGraph: {
            getModuleByUrl: async (url: string) => graph.get(url) ?? null,
            getModuleById: (id: string) =>
              id === '/app/controls.css'
                ? { id, file: '/app/controls.css' }
                : id === '\0virtual'
                  ? { id }
                  : null,
            onFileChange: (file: string) => invalidated.push(`change:${file}`),
            invalidateAll: () => {
              invalidatedAll++;
            },
            invalidateModule: (mod: any) => invalidated.push(`mod:${mod.id}`),
          },
          hot: {
            send: (...args: any[]) => sent.push(args),
            on: (event: string, listener: (...args: any[]) => void) => hotListeners.set(event, listener),
          },
        },
      },
    };

    const session = createWebDevSession(mockServer);
    assert.equal(await session.transformIndexHtml('/', '<html/>'), '/:<html/>');
    session.handleMiddleware({} as any, {} as any, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.deepEqual(await session.transformModule('/entry.js'), { code: 'import "/bad.js"; // /entry.js' });
    assert.equal((await session.getModuleByUrl('/entry.js')).id, '/app/entry.js');

    const walked = await session.walkModules(['/entry.js']);
    assert.deepEqual([...walked.ids].sort(), ['\0virt', '/app/entry.js']);
    assert.equal(walked.errors.length, 1);
    assert.match(walked.errors[0].message, /syntax error/);

    let receivedEvent: any = null;
    session.onHot('bake:page', (data) => {
      receivedEvent = data;
    });
    hotListeners.get('bake:page')?.({ build: 2 });
    assert.deepEqual(receivedEvent, { build: 2 });

    session.sendHot('bake:build', { build: 2 });
    assert.deepEqual(sent.at(-1), ['bake:build', { build: 2 }]);
    session.sendHot({ type: 'update', updates: [] });
    session.sendHot({ type: 'full-reload', path: '*' });
    assert.deepEqual(session.getHotStats(), { updates: 1, reload: true });
    session.resetHotStats();
    assert.deepEqual(session.getHotStats(), { updates: 0, reload: false });

    assert.deepEqual(session.invalidateModuleById('/app/controls.css'), {
      invalidated: true,
      file: '/app/controls.css',
    });
    assert.deepEqual(session.invalidateModuleById('\0virtual'), { invalidated: true });
    assert.deepEqual(session.invalidateModuleById('/missing'), { invalidated: false });
    session.invalidateAll();
    session.onFileChange('/app/src/App.tsx');
    session.emitFileChange('/app/src/App.tsx');
    session.reload();
    assert.equal(invalidatedAll, 2);
    assert.deepEqual(emitted, ['/app/src/App.tsx']);
    assert.deepEqual(invalidated, ['mod:/app/controls.css', 'mod:\0virtual', 'change:/app/src/App.tsx']);
    assert.equal(sent.at(-1)?.[0]?.type, 'full-reload');

    await session.close();
    assert.equal(closed, true);
  });
});
