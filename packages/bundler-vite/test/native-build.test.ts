import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  buildNativeBundle,
  createNativeBuildConfig,
  DEV_ENTRY,
  DEV_REFRESH,
  devAppSources,
  normalizeBuildOutputs,
  OCTANE_PURE_FUNCTIONS,
  VENDOR_CHUNK_PATTERN,
} from '../src/native-build.ts';

describe('devAppSources', () => {
  test('matches app sources and excludes node_modules and .bake', () => {
    const re = devAppSources('/repo/app', (p) => p);
    assert.equal(re.test('/repo/app/src/App.tsx'), true);
    assert.equal(re.test('/repo/app/src/util.js'), true);
    assert.equal(re.test('/repo/app/node_modules/react/index.js'), false);
    assert.equal(re.test('/repo/app/.bake/native-entry.js'), false);
    assert.equal(re.test('/repo/app/src/nested/node_modules/pkg/a.ts'), false);
    assert.equal(re.test('/repo/app/src/styles.css'), false);
  });

  test('escapes regex metacharacters and normalizes Windows paths', () => {
    const re = devAppSources('C:\\work\\app (v1)+[a]', (p) => p);
    assert.equal(re.test('C:/work/app (v1)+[a]/src/Screen.tsx'), true);
  });
});

describe('createNativeBuildConfig', () => {
  test('builds React production config with vendor code splitting and manualPureFunctions', () => {
    const cfg = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      isReact: true,
      hmr: false,
      resumableVendorSplit: true,
      plugins: [],
      define: { __BAKE_TARGET__: '"ios"' },
      realpath: (p) => p,
    });
    const lib = cfg.build?.lib as any;
    assert.deepEqual(lib.entry, { app: '/app/.bake/native-entry.js' });
    assert.deepEqual(lib.formats, ['cjs']);
    assert.deepEqual((cfg as any).oxc, { jsx: { runtime: 'automatic', development: false } });
    const rolldown = (cfg.build as any).rolldownOptions;
    assert.deepEqual(rolldown.treeshake.manualPureFunctions, [...OCTANE_PURE_FUNCTIONS]);
    assert.equal(rolldown.output.entryFileNames, 'app.js');
    assert.equal(rolldown.output.codeSplitting.groups[0].minShareCount, 1);
    assert.equal(VENDOR_CHUNK_PATTERN.test('/app/node_modules/react/index.js'), true);
    assert.equal(VENDOR_CHUNK_PATTERN.test('/app/packages/core/src/host.js'), true);
  });

  test('builds HMR config with preserveModules, inlineConst: false, and optional refresh entry', () => {
    const withRefresh = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      refreshEntryFile: '/pkg/react/refresh-native.js',
      isReact: true,
      hmr: true,
      plugins: [],
      define: {},
      realpath: (p) => p,
    });
    const withRefreshLib = withRefresh.build?.lib as any;
    assert.deepEqual(withRefreshLib.entry, {
      [DEV_ENTRY]: '/app/.bake/native-entry.js',
      [DEV_REFRESH]: '/pkg/react/refresh-native.js',
    });
    assert.equal((withRefresh as any).oxc.jsx.refresh, true);
    const rolldown = (withRefresh.build as any).rolldownOptions;
    assert.equal(rolldown.output.preserveModules, true);
    assert.equal(rolldown.optimization.inlineConst, false);

    const withoutRefresh = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      isReact: true,
      hmr: true,
      plugins: [],
      define: {},
      realpath: (p) => p,
    });
    const withoutRefreshLib = withoutRefresh.build?.lib as any;
    assert.deepEqual(withoutRefreshLib.entry, {
      [DEV_ENTRY]: '/app/.bake/native-entry.js',
    });
  });

  test('uses minShareCount 2 when resumable vendor split is off', () => {
    const cfg = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      isReact: false,
      hmr: false,
      resumableVendorSplit: false,
      plugins: [],
      define: {},
    });
    assert.equal((cfg.build as any).rolldownOptions.output.codeSplitting.groups[0].minShareCount, 2);
    assert.deepEqual(cfg.resolve?.dedupe, ['octane']);
  });
});

describe('normalizeBuildOutputs and buildNativeBundle', () => {
  test('flattens single, array, and empty build results safely', async () => {
    assert.deepEqual(normalizeBuildOutputs(null), []);
    assert.deepEqual(normalizeBuildOutputs({}), []);
    assert.deepEqual(normalizeBuildOutputs({ output: [{ type: 'chunk', fileName: 'app.js' }] }), [
      { type: 'chunk', fileName: 'app.js' },
    ]);
    const outputs = await buildNativeBundle(
      async () => [
        { output: [{ type: 'chunk', fileName: 'app.js' }] },
        { output: [{ type: 'asset', fileName: 'app.css' }] },
      ],
      {
        root: '/app',
        entryFile: '/app/.bake/native-entry.js',
        isReact: false,
        hmr: false,
        plugins: [],
        define: {},
      },
    );
    assert.deepEqual(
      outputs.map((o) => o.fileName),
      ['app.js', 'app.css'],
    );
  });
});
