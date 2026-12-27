import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultServerConditions, defaultServerMainFields } from 'vite';
import { describe, onTestFinished, test } from 'vitest';
import { createViteTools } from '../src/runtime.ts';
import {
  buildNativeBundle,
  createNativeBuildConfig,
  DEV_ENTRY,
  DEV_REFRESH,
  devAppSources,
  NATIVE_EXPORT_CONDITION,
  NATIVE_MAIN_FIELDS,
  NATIVE_RESOLVE_CONDITIONS,
  nativeResolveConfig,
  normalizeBuildOutputs,
  OCTANE_PURE_FUNCTIONS,
  resolveConditionsForTarget,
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
      rendererEntry: 'the-renderer',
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
    assert.equal(rolldown.output.codeSplitting.groups[0].name, 'vendor');
  });

  test('builds HMR config with preserveModules, inlineConst: false, and optional refresh entry', () => {
    const withRefresh = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      rendererEntry: 'the-renderer',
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
      rendererEntry: 'the-renderer',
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

  test('dedupes the one Octane of an Octane app', () => {
    const cfg = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      rendererEntry: 'the-renderer',
      isReact: false,
      hmr: false,
      plugins: [],
      define: {},
    });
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
        rendererEntry: 'the-renderer',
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

describe('bake-native export condition resolution', () => {
  test('native targets take bake-native and what Vite takes where there is no browser', () => {
    assert.equal(NATIVE_EXPORT_CONDITION, 'bake-native');
    // Vite's list for Node.js, without `node`: Hermes is neither a browser nor Node.js.
    const conditions = ['bake-native', ...defaultServerConditions.filter((name) => name !== 'node')];
    assert.deepEqual([...NATIVE_RESOLVE_CONDITIONS], conditions);
    assert.deepEqual([...NATIVE_MAIN_FIELDS], [...defaultServerMainFields]);
    for (const target of ['ios', 'android', 'mac', 'windows', undefined]) {
      assert.deepEqual(resolveConditionsForTarget(target), conditions);
    }
    assert.equal(resolveConditionsForTarget('web'), undefined);
    assert.deepEqual(nativeResolveConfig(true, 'ios'), {
      dedupe: ['react', 'react-dom'],
      conditions,
      mainFields: [...defaultServerMainFields],
    });
    assert.deepEqual(nativeResolveConfig(false, 'web'), {
      dedupe: ['octane'],
    });
  });

  test('createNativeBuildConfig enables bake-native condition for native targets only', () => {
    for (const target of ['ios', 'android', 'mac', 'windows', undefined]) {
      const cfg = createNativeBuildConfig({
        root: '/app',
        entryFile: '/app/.bake/native-entry.js',
        rendererEntry: 'the-renderer',
        target,
        isReact: true,
        hmr: false,
        plugins: [],
        define: {},
      });
      assert.deepEqual(cfg.resolve?.conditions, [...NATIVE_RESOLVE_CONDITIONS]);
      assert.deepEqual(cfg.resolve?.mainFields, [...NATIVE_MAIN_FIELDS]);
    }

    const webCfg = createNativeBuildConfig({
      root: '/app',
      entryFile: '/app/.bake/native-entry.js',
      rendererEntry: 'the-renderer',
      target: 'web',
      isReact: true,
      hmr: false,
      plugins: [],
      define: {},
    });
    assert.equal(webCfg.resolve?.conditions, undefined);
  });

  test('Vite native build resolves bake-native exports on native targets and default/browser on web', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-export-cond-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));

    const dualPkgDir = join(root, 'node_modules/dual-entry-pkg');
    mkdirSync(dualPkgDir, { recursive: true });
    writeFileSync(
      join(dualPkgDir, 'package.json'),
      JSON.stringify({
        name: 'dual-entry-pkg',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': {
            'bake-native': './native.js',
            browser: './browser.js',
            default: './web.js',
          },
          './sub': {
            'bake-native': './sub-native.js',
            default: './sub-web.js',
          },
        },
      }),
    );
    writeFileSync(join(dualPkgDir, 'native.js'), `export const kind = 'NATIVE_ROOT_ENTRY';\n`);
    writeFileSync(join(dualPkgDir, 'browser.js'), `export const kind = 'BROWSER_ROOT_ENTRY';\n`);
    writeFileSync(join(dualPkgDir, 'web.js'), `export const kind = 'WEB_ROOT_ENTRY';\n`);
    writeFileSync(join(dualPkgDir, 'sub-native.js'), `export const subKind = 'NATIVE_SUB_ENTRY';\n`);
    writeFileSync(join(dualPkgDir, 'sub-web.js'), `export const subKind = 'WEB_SUB_ENTRY';\n`);

    const browserOnlyPkgDir = join(root, 'node_modules/browser-only-pkg');
    mkdirSync(browserOnlyPkgDir, { recursive: true });
    writeFileSync(
      join(browserOnlyPkgDir, 'package.json'),
      JSON.stringify({
        name: 'browser-only-pkg',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': {
            browser: './browser.js',
            default: './fallback.js',
          },
        },
      }),
    );
    writeFileSync(join(browserOnlyPkgDir, 'browser.js'), `export const env = 'STANDARD_BROWSER_CONDITION';\n`);
    writeFileSync(join(browserOnlyPkgDir, 'fallback.js'), `export const env = 'FALLBACK_CONDITION';\n`);

    mkdirSync(join(root, 'src'), { recursive: true });
    const entryFile = join(root, 'src/entry.js');
    writeFileSync(
      entryFile,
      [
        `import { kind } from 'dual-entry-pkg';`,
        `import { subKind } from 'dual-entry-pkg/sub';`,
        `import { env } from 'browser-only-pkg';`,
        `export const summary = [kind, subKind, env].join('|');`,
      ].join('\n'),
    );

    const tools = await createViteTools();

    for (const target of ['ios', 'android', 'mac', 'windows']) {
      const outputs = await buildNativeBundle(tools.build, {
        root,
        entryFile,
        rendererEntry: 'dual-entry-pkg',
        target,
        isReact: false,
        hmr: false,
        plugins: [],
        define: {},
      });
      const code = outputs
        .filter((o) => o.type === 'chunk')
        .map((o) => o.code)
        .join('\n');
      assert.match(code, /NATIVE_ROOT_ENTRY/, `${target} should resolve bake-native root entry`);
      assert.match(code, /NATIVE_SUB_ENTRY/, `${target} should resolve bake-native subpath entry`);
      assert.match(code, /FALLBACK_CONDITION/, `${target} should not take the file for browsers`);
      assert.doesNotMatch(code, /BROWSER_ROOT_ENTRY|WEB_ROOT_ENTRY|WEB_SUB_ENTRY|STANDARD_BROWSER_CONDITION/);
    }

    const webOutputs = await buildNativeBundle(tools.build, {
      root,
      entryFile,
      rendererEntry: 'dual-entry-pkg',
      target: 'web',
      isReact: false,
      hmr: false,
      plugins: [],
      define: {},
    });
    const webCode = webOutputs
      .filter((o) => o.type === 'chunk')
      .map((o) => o.code)
      .join('\n');
    assert.match(webCode, /BROWSER_ROOT_ENTRY/, 'web target should NOT resolve bake-native root entry');
    assert.match(webCode, /STANDARD_BROWSER_CONDITION/, 'web target should take the file for browsers');
    assert.match(webCode, /WEB_SUB_ENTRY/, 'web target should resolve default subpath entry');
    assert.doesNotMatch(webCode, /NATIVE_ROOT_ENTRY|NATIVE_SUB_ENTRY/);

    // User-configured resolve.conditions in bake.config.ts still preserve bake-native on native targets.
    const customTools = await createViteTools({ resolve: { conditions: ['custom-cond'] } });
    const customOutputs = await buildNativeBundle(customTools.build, {
      root,
      entryFile,
      rendererEntry: 'dual-entry-pkg',
      target: 'ios',
      isReact: false,
      hmr: false,
      plugins: [],
      define: {},
    });
    const customCode = customOutputs
      .filter((o) => o.type === 'chunk')
      .map((o) => o.code)
      .join('\n');
    assert.match(customCode, /NATIVE_ROOT_ENTRY/);
    assert.match(customCode, /FALLBACK_CONDITION/);
  });
});
