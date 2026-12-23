import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, test } from 'vitest';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { configBuildFields, resolveStyleArg, resolveTargets, targetList, viewportParser } from './cli-args.ts';
import { ANDROID_MIN_SDK, ConfigError, type LoadedConfig } from './types.ts';

describe('targetList', () => {
  test('parses comma- and space-separated target lists and deduplicates', () => {
    const r1 = targetList.parse('web,ios,web');
    assert.equal(r1.success, true);
    if (r1.success) assert.deepEqual(r1.value, ['web', 'ios']);

    const r2 = targetList.parse('mac windows, android');
    assert.equal(r2.success, true);
    if (r2.success) assert.deepEqual(r2.value, ['mac', 'windows', 'android']);

    assert.equal(targetList.format(['web', 'ios']), 'web,ios');
  });

  test('rejects unknown targets and empty lists', () => {
    const unknown = targetList.parse('web,linux');
    assert.equal(unknown.success, false);
    const empty = targetList.parse(' ,  ');
    assert.equal(empty.success, false);
  });
});

describe('viewportParser', () => {
  test('accepts positive integer and decimal WIDTHxHEIGHT strings', () => {
    assert.deepEqual(viewportParser.parse('800x600'), { success: true, value: '800x600' });
    assert.deepEqual(viewportParser.parse('390.5x844.25'), { success: true, value: '390.5x844.25' });
    assert.equal(viewportParser.format('800x600'), '800x600');
  });

  test('rejects zero, negative, or malformed viewport values', () => {
    for (const bad of ['0x600', '800x0', '-800x600', '800', '800X600', 'abcxdef', '']) {
      assert.equal(viewportParser.parse(bad).success, false, bad);
    }
  });
});

describe('resolveStyleArg (in-memory ConfigFs)', () => {
  test('resolves files relative to root, passes through bare package specifiers, and errors on bad paths', () => {
    const root = resolve('/virtual/app');
    const fs = createMemoryFs({ root, files: { 'styles/app.css': 'body {}' } });

    assert.equal(resolveStyleArg(root, 'styles/app.css', fs), resolve(root, 'styles/app.css'));
    assert.equal(resolveStyleArg(root, './styles/app.css', fs), resolve(root, 'styles/app.css'));
    assert.equal(resolveStyleArg(root, '@acme/theme/index.css', fs), '@acme/theme/index.css');

    assert.throws(() => resolveStyleArg(root, '   ', fs), /stylesheet path cannot be empty/);
    assert.throws(() => resolveStyleArg(root, './styles', fs), /expected a CSS file, not a directory/);
    assert.throws(() => resolveStyleArg(root, './styles/missing.css', fs), /stylesheet not found/);
  });

  test('resolves cwd-fallback paths against injected fs.cwd() rather than process.cwd()', () => {
    const root = resolve('/virtual/workspace/apps/demo');
    const cwd = resolve('/virtual/workspace');
    const fs = createMemoryFs({
      root,
      cwd,
      files: {
        [resolve(cwd, 'shared/cwd.css')]: 'body {}',
      },
      dirs: [resolve(cwd, 'shared-dir')],
    });

    assert.equal(resolveStyleArg(root, './shared/cwd.css', fs), resolve(cwd, 'shared/cwd.css'));
    assert.equal(resolveStyleArg(root, 'shared/cwd.css', fs), resolve(cwd, 'shared/cwd.css'));
    assert.throws(() => resolveStyleArg(root, './shared-dir', fs), /expected a CSS file, not a directory/);
  });
});

describe('configBuildFields', () => {
  test('returns safe defaults when config is null', () => {
    const fields = configBuildFields(null);
    assert.equal(fields.androidMinSdk, ANDROID_MIN_SDK);
    assert.equal(fields.iosMinimumOSVersion, undefined);
    assert.deepEqual(fields.direct, { on: true, exclude: [] });
    assert.deepEqual(fields.css, { webOnly: [] });
    assert.deepEqual(fields.intl, { strict: false });
    assert.deepEqual(fields.notices, []);
    assert.deepEqual(fields.locales, []);
    assert.equal(fields.unbaked, false);
    assert.equal(fields.prefetch, true);
    assert.equal('prefetchTokenRefresh' in fields, false);
    assert.equal(fields.resumable, true);
    assert.equal(fields.resumableWake, 'frame');
    assert.equal(fields.sourcemap, true);
    assert.deepEqual(fields.plugins, []);
    assert.equal(fields.webIcon, undefined);
  });

  test('maps populated LoadedConfig fields including unbaked inversion and optional tokenRefresh', () => {
    const cfg = {
      file: resolve('/app/bake.config.ts'),
      name: 'bake.config.ts',
      targets: ['web', 'ios', 'android'],
      desktopPackages: {},
      iosTarget: { minimumOSVersion: '17.0', minimumOSVersionExplicit: true, infoPlist: {} },
      androidMinSdk: 31,
      permissions: { iosInfoPlist: {}, androidUsesPermissions: [], androidUsesFeatures: [] },
      locales: ['en', 'ko'],
      bake: false,
      prefetch: false,
      prefetchTokenRefresh: {
        url: 'https://api.example.com/refresh',
        method: 'POST',
        when: 'on401',
        onFailure: 'skip',
        mappings: [{ header: 'Authorization', jsonPath: 'token' }],
      },
      resumable: { enabled: false, wake: 'interaction' },
      registries: {},
      direct: { on: false, exclude: ['legacy/**'] },
      css: { webOnly: [':has()'] },
      intl: { strict: true },
      fontSettings: undefined,
      notices: [],
      sourcemap: false,
      devtools: { enabled: true, open: false, port: 9000 },
      plugins: [],
      config: { renderer: 'react', app: { icon: './icon.png' } },
    } as unknown as LoadedConfig;

    const fields = configBuildFields(cfg);
    assert.equal(fields.androidMinSdk, 31);
    assert.equal(fields.iosMinimumOSVersion, '17.0');
    assert.equal(fields.renderer, 'react');
    assert.equal(fields.unbaked, true);
    assert.deepEqual(fields.intl, { strict: true });
    assert.equal(fields.prefetch, false);
    assert.deepEqual(fields.prefetchTokenRefresh, cfg.prefetchTokenRefresh);
    assert.equal(fields.resumable, false);
    assert.equal(fields.resumableWake, 'interaction');
    assert.equal(fields.sourcemap, false);
    assert.deepEqual(fields.devtools, { enabled: true, open: false, port: 9000 });
    assert.equal(fields.webIcon, resolve('/app/icon.png'));
  });
});

describe('resolveTargets', () => {
  const mockConfig = { name: 'bake.config.ts', targets: ['web', 'ios'] } as LoadedConfig;

  test('uses fallback when neither requested nor config is present', () => {
    assert.deepEqual(resolveTargets(undefined, null, ['web']), ['web']);
  });

  test('uses config targets with optional narrowing callback when requested is omitted', () => {
    assert.deepEqual(resolveTargets(undefined, mockConfig, ['android']), ['web', 'ios']);
    assert.deepEqual(
      resolveTargets(undefined, mockConfig, ['web'], (declared) => declared.filter((t) => t === 'ios')),
      ['ios'],
    );
  });

  test('allows requested targets when no config exists or all are declared, and errors on undeclared targets', () => {
    assert.deepEqual(resolveTargets(['mac'], null, ['web']), ['mac']);
    assert.deepEqual(resolveTargets(['ios'], mockConfig, ['web']), ['ios']);

    assert.throws(
      () => resolveTargets(['android'], mockConfig, ['web']),
      (e: unknown) =>
        e instanceof ConfigError &&
        e.message === 'this app does not target android; add it to targets in bake.config.ts (declared: web, ios)',
    );
    assert.throws(
      () => resolveTargets(['android', 'mac'], mockConfig, ['web']),
      (e: unknown) =>
        e instanceof ConfigError &&
        e.message ===
          'this app does not target android, mac; add them to targets in bake.config.ts (declared: web, ios)',
    );
  });
});
