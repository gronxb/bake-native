import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, test } from 'vitest';
import { mergeViteConfig, resolvePublicDir, validateViteConfig } from '../src/config.ts';
import { mergeConfig } from 'vite';
import { createNativeBuildConfig } from '../src/native-build.ts';
import { createWebBuildConfig } from '../src/web-build.ts';
import { MANAGED_VITE_BUILD_KEYS } from '../src/types.ts';

describe('validateViteConfig', () => {
  test('accepts undefined and plain user options', () => {
    assert.equal(validateViteConfig(undefined), undefined);
    assert.equal(validateViteConfig({}), undefined);
    assert.equal(validateViteConfig({ plugins: [], define: { __A__: '1' }, build: { sourcemap: true } }), undefined);
  });

  test('rejects non-object values', () => {
    for (const value of [null, [], 'vite.config.ts', 42, () => ({})]) {
      assert.match(validateViteConfig(value) ?? '', /vite must be an object/);
    }
  });

  test('rejects invalid plugins or managed top-level keys', () => {
    assert.match(validateViteConfig({ plugins: {} }) ?? '', /vite\.plugins must be an array/);
    assert.match(validateViteConfig({ configFile: 'vite.config.ts' }) ?? '', /vite\.configFile/);
    assert.match(validateViteConfig({ root: '/tmp/app' }) ?? '', /vite\.root/);
  });

  test('rejects non-object build and every Bake-managed build key', () => {
    for (const bad of [null, true, [], 'dist']) {
      assert.match(validateViteConfig({ build: bad }) ?? '', /vite\.build must be an object/);
    }
    for (const key of MANAGED_VITE_BUILD_KEYS) {
      assert.match(validateViteConfig({ build: { [key]: {} } }) ?? '', new RegExp(`vite\\.build\\.${key}`));
    }
  });
});

describe('mergeViteConfig', () => {
  test("CSS source maps are on, and the app's own css options stay", () => {
    const css = {
      transformer: 'lightningcss' as const,
      modules: { localsConvention: 'camelCase' as const },
      preprocessorOptions: { scss: { additionalData: '$gap: 8px;' } },
      devSourcemap: false,
    };
    const bases = [
      createNativeBuildConfig({
        root: '/app',
        entryFile: '/app/entry.js',
        isReact: true,
        plugins: [],
        define: {},
      } as any),
      createWebBuildConfig({ root: '/app', outDir: '/app/dist', isReact: true, plugins: [], define: {} } as any),
    ];
    for (const base of bases)
      assert.deepEqual(mergeViteConfig({ css }, base, mergeConfig).css, { ...css, devSourcemap: true });
  });

  test('forces configFile: false and appends user plugins after base plugins', () => {
    const basePlugin = { name: 'base' };
    const userPlugin = { name: 'user' };
    const calls: any[] = [];
    const merged = mergeViteConfig(
      { define: { __USER__: '1', __SHARED__: '"user"' }, plugins: [userPlugin] },
      { root: '/app', define: { __SHARED__: '"base"' }, plugins: [basePlugin] },
      (defaults, overrides) => {
        calls.push({ defaults, overrides });
        return {
          ...defaults,
          ...overrides,
          define: { ...(defaults.define ?? {}), ...(overrides.define ?? {}) },
        };
      },
    );
    assert.equal(calls.length, 1);
    assert.equal('plugins' in calls[0].defaults, false);
    assert.equal(merged.configFile, false);
    assert.deepEqual(merged.define, { __USER__: '1', __SHARED__: '"base"' });
    assert.deepEqual(merged.plugins, [basePlugin, userPlugin]);
  });
});

describe('resolvePublicDir', () => {
  const root = resolve('/work/app');

  test('is public/ in the app folder unless the app names another one', () => {
    assert.equal(resolvePublicDir(root), resolve(root, 'public'));
    assert.equal(resolvePublicDir(root, {}), resolve(root, 'public'));
    assert.equal(resolvePublicDir(root, { publicDir: 'static' }), resolve(root, 'static'));
    assert.equal(resolvePublicDir(root, { publicDir: '../shared' }), resolve('/work/shared'));
    assert.equal(resolvePublicDir(root, { publicDir: resolve('/files') }), resolve('/files'));
  });

  test('is off for the values that turn it off in Vite', () => {
    assert.equal(resolvePublicDir(root, { publicDir: false }), false);
    assert.equal(resolvePublicDir(root, { publicDir: '' }), false);
  });
});
