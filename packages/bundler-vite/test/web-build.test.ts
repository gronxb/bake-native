import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { buildWebBundle, createWebBuildConfig } from '../src/web-build.ts';

describe('createWebBuildConfig', () => {
  test('configures React automatic JSX and dedupes react packages', () => {
    const cfg = createWebBuildConfig({
      root: '/tmp/gen',
      publicDir: '/app/public',
      outDir: '/tmp/dist/web',
      isReact: true,
      plugins: [{ name: 'p1' }],
      define: { __BAKE_TARGET__: '"web"' },
    });
    assert.equal(cfg.root, '/tmp/gen');
    assert.equal(cfg.publicDir, '/app/public');
    assert.equal(cfg.base, './');
    assert.equal(cfg.configFile, false);
    assert.deepEqual(cfg.resolve?.dedupe, ['react', 'react-dom']);
    assert.deepEqual((cfg as any).oxc, { jsx: { runtime: 'automatic', development: false } });
    assert.equal(cfg.build?.outDir, '/tmp/dist/web');
    assert.equal(cfg.build?.target, 'es2022');
    assert.equal(cfg.build?.sourcemap, 'hidden');
    const noMap = createWebBuildConfig({
      root: '/tmp/gen',
      publicDir: '/app/public',
      outDir: '/tmp/dist/web',
      isReact: true,
      sourcemap: false,
      plugins: [],
      define: {},
    });
    assert.equal(noMap.build?.sourcemap, false);
  });

  test('configures Octane without React OXC JSX and prevents font inlining', () => {
    const cfg = createWebBuildConfig({
      root: '/tmp/gen',
      publicDir: '/app/public',
      outDir: '/tmp/dist/web',
      isReact: false,
      plugins: [],
      define: {},
    });
    assert.deepEqual(cfg.resolve?.dedupe, ['octane']);
    assert.equal((cfg as any).oxc, undefined);
    const limit = cfg.build?.assetsInlineLimit as (file: string) => boolean | undefined;
    assert.equal(limit('/fonts/Inter.woff2'), false);
    assert.equal(limit('/fonts/Inter.TTF'), false);
    assert.equal(limit('/fonts/Inter.otf'), false);
    assert.equal(limit('/images/logo.png'), undefined);
  });

  test('puts what has to run first, with everything it imports, into a file of its own', () => {
    const params = { root: '/tmp/gen', publicDir: false, outDir: '/tmp/out', isReact: true, plugins: [], define: {} } as const;
    const output = (loadFirst?: (id: string) => boolean): any =>
      createWebBuildConfig({ ...params, plugins: [], loadFirst }).build?.rolldownOptions?.output;
    const loadFirst = (id: string) => id === '/app/native/echo/Echo.web.ts';
    assert.deepEqual(output(loadFirst).codeSplitting.groups, [
      { name: 'web-modules', test: loadFirst, includeDependenciesRecursively: true },
    ]);
    // An app without such modules is split as the bundler does it.
    assert.equal(output(), undefined);
  });

  test('buildWebBundle passes generated config to injected build function', async () => {
    let received: any = null;
    const result = await buildWebBundle(
      async (config) => {
        received = config;
        return { ok: true };
      },
      {
        root: '/tmp/gen',
        publicDir: '/app/public',
        outDir: '/tmp/out',
        isReact: true,
        plugins: [],
        define: { __X__: '1' },
      },
    );
    assert.deepEqual(result, { ok: true });
    assert.equal(received.build.outDir, '/tmp/out');
  });
});
