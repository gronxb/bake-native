import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { bundleNative } from '../src/build-bundle.ts';
import { fontAssets } from '../src/build-css.ts';
import { type NativeDevState } from '../src/build-hmr.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { buildWeb } from '../src/build-web.ts';
import { sha256 } from '../src/native-chunks.ts';
import { rebuildNativeCssIncremental } from '../src/native-hmr-css.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function createDualExportProject(appFiles: Record<string, string>) {
  const outer = mkdtempSync(join(tmpdir(), 'bake-export-condition-'));
  onTestFinished(() => rmSync(outer, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(outer, 'node_modules'), 'junction');

  const root = join(outer, 'app');
  mkdirSync(join(root, 'node_modules/dual-entry-pkg'), { recursive: true });
  writeFileSync(
    join(root, 'node_modules/dual-entry-pkg/package.json'),
    JSON.stringify(
      {
        name: 'dual-entry-pkg',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': {
            'bake-native': {
              types: './native.d.ts',
              default: './native.js',
            },
            types: './web.d.ts',
            default: './web.js',
          },
          './theme.css': {
            'bake-native': './native.css',
            default: './web.css',
          },
        },
      },
      null,
      2,
    ),
  );
  // Web entry uses DOM-only globals (would fail closed if ever resolved on native!).
  writeFileSync(
    join(root, 'node_modules/dual-entry-pkg/web.js'),
    `export function getEntryLabel() {\n  const tag = typeof document !== 'undefined' ? document.createElement('div').tagName : 'WEB';\n  return 'WEB_ENTRY:' + tag;\n}\nexport const webOnlyFlag = true;\n`,
  );
  writeFileSync(
    join(root, 'node_modules/dual-entry-pkg/web.d.ts'),
    `export declare function getEntryLabel(): string;\nexport declare const webOnlyFlag: true;\n`,
  );
  // Native entry uses only Hermes-safe JS.
  writeFileSync(
    join(root, 'node_modules/dual-entry-pkg/native.js'),
    `export function getEntryLabel() {\n  return 'NATIVE_ENTRY';\n}\nexport const nativeOnlyFlag = true;\n`,
  );
  writeFileSync(
    join(root, 'node_modules/dual-entry-pkg/native.d.ts'),
    `export declare function getEntryLabel(): string;\nexport declare const nativeOnlyFlag: true;\n`,
  );
  writeFileSync(join(root, 'node_modules/dual-entry-pkg/native.css'), `.dual-theme { padding: 12px; }\n`);
  writeFileSync(join(root, 'node_modules/dual-entry-pkg/web.css'), `.dual-theme { padding: 99px; }\n`);

  const write = (rel: string, content: string) => {
    const abs = join(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  };
  write('package.json', JSON.stringify({ name: 'dual-export-app', private: true, type: 'module' }, null, 2));
  for (const [rel, content] of Object.entries(appFiles)) write(rel, content);
  return { root, write };
}

test(
  'package.json bake-native export condition resolves native entry on native builds, workers, and HMR, and default on web',
  { timeout: 120_000 },
  async () => {
    const { root, write } = createDualExportProject({
      'src/App.tsx': [
        `import React from 'react';`,
        `import { View, Text } from '@bake-native/react';`,
        `import { getEntryLabel } from 'dual-entry-pkg';`,
        `import 'dual-entry-pkg/theme.css';`,
        `export function App() {`,
        `  return <View className="dual-theme"><Text>{getEntryLabel()}</Text></View>;`,
        `}`,
      ].join('\n'),
      'src/calc.worker.ts': [
        `import { getEntryLabel } from 'dual-entry-pkg';`,
        `self.onmessage = () => self.postMessage(getEntryLabel());`,
      ].join('\n'),
    });

    const baseOpts = {
      command: 'build',
      root,
      out: join(root, 'dist'),
      targets: ['ios', 'android', 'mac', 'windows', 'web'],
      hermesc: null,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      prefetch: false,
      viewport: '393x852',
      json: true,
      locales: [],
      styles: [],
    };
    const pre = await preflight(baseOpts);
    assert.equal(pre.report.ok, true);
    const buildOpts = { ...baseOpts, ...pre.opts };

    // 1. All four native targets resolve ./native.js and ./native.css (not ./web.js or ./web.css).
    for (const target of ['ios', 'android', 'mac', 'windows']) {
      const sources = await buildNativeSources(buildOpts, pre.gen, target, pre.tools);
      assert.match(sources.js, /NATIVE_ENTRY/, `${target} bundle should use bake-native entry`);
      assert.doesNotMatch(sources.js, /WEB_ENTRY/, `${target} bundle must not use default web entry`);
      assert.match(sources.css, /padding:\s*12px/, `${target} CSS should use bake-native CSS export`);
      assert.doesNotMatch(sources.css, /padding:\s*99px/, `${target} CSS must not use default web CSS export`);
    }

    // 2. Web prefetch probe (`bundleNative(..., 'web', ...)`) resolves ./web.js (NOT ./native.js).
    const webProbe = await bundleNative(buildOpts, pre.gen, 'web', pre.tools, [], fontAssets(root));
    const webProbeCode = webProbe.outputs
      .filter((o: any) => o.type === 'chunk')
      .map((o: any) => o.code)
      .join('\n');
    assert.match(webProbeCode, /WEB_ENTRY/, 'web prefetch probe must use web/default entry');
    assert.doesNotMatch(webProbeCode, /NATIVE_ENTRY/, 'web prefetch probe must not use bake-native entry');

    // 3. Web production build resolves ./web.js and ./web.css (NOT ./native.js or ./native.css).
    const webOutDir = join(root, 'dist/web');
    await buildWeb({ ...buildOpts, out: join(root, 'dist') }, pre.gen, pre.tools);
    const webAssets = readdirSync(join(webOutDir, 'assets'));
    const webJsFiles = webAssets.filter((f) => f.endsWith('.js'));
    const webBundleCode = webJsFiles.map((f) => readFileSync(join(webOutDir, 'assets', f), 'utf8')).join('\n');
    assert.match(webBundleCode, /WEB_ENTRY/, 'web production build must use web/default entry');
    assert.doesNotMatch(webBundleCode, /NATIVE_ENTRY/, 'web production build must not use bake-native entry');
    const webCssFiles = webAssets.filter((f) => f.endsWith('.css'));
    const webBundleCss = webCssFiles.map((f) => readFileSync(join(webOutDir, 'assets', f), 'utf8')).join('\n');
    assert.match(webBundleCss, /padding:\s*99px/, 'web production CSS must use default web CSS export');
    assert.doesNotMatch(webBundleCss, /padding:\s*12px/, 'web production CSS must not use bake-native CSS export');

    // 4. Native worker bundle resolves ./native.js inside the compiled worker chunk.
    write(
      'src/App.tsx',
      [
        `import React from 'react';`,
        `import { Pressable, Text } from '@bake-native/react';`,
        `import { getEntryLabel } from 'dual-entry-pkg';`,
        `export function App() {`,
        `  const run = () => new Worker(new URL('./calc.worker.ts', import.meta.url));`,
        `  return <Pressable onPress={run}><Text>{getEntryLabel()}</Text></Pressable>;`,
        `}`,
      ].join('\n'),
    );
    const workerSources = await buildNativeSources(buildOpts, pre.gen, 'ios', pre.tools);
    assert.equal(workerSources.bundle.workerChunks.length, 1);
    assert.match(workerSources.bundle.workerChunks[0]!.code, /NATIVE_ENTRY/);
    assert.doesNotMatch(workerSources.bundle.workerChunks[0]!.code, /WEB_ENTRY/);

    // 5. Incremental native HMR rebuild resolves dual-entry-pkg to the same native entry (no fallback!).
    write(
      'src/App.tsx',
      [
        `import React from 'react';`,
        `import { View, Text } from '@bake-native/react';`,
        `import { getEntryLabel } from 'dual-entry-pkg';`,
        `export function App() {`,
        `  return <View><Text>v1 {getEntryLabel()}</Text></View>;`,
        `}`,
      ].join('\n'),
    );
    const devBase = { ...baseOpts, command: 'dev', targets: ['ios'], out: join(root, '.bake/dev/1') };
    const preDev = await preflight(devBase);
    const devOpts = { ...devBase, ...preDev.opts, hmr: {} };
    const fullHmr = await buildNativeSources(devOpts, preDev.gen, 'ios', preDev.tools);
    assert.ok(fullHmr.dev);
    assert.match(fullHmr.js, /NATIVE_ENTRY/);
    assert.doesNotMatch(fullHmr.js, /WEB_ENTRY/);

    const graph = createNativeHmrGraph({
      opts: devOpts,
      target: 'ios',
      dev: fullHmr.dev,
      stylesSources: fullHmr.stylesSources,
      capabilities: fullHmr.bundle.capabilities,
      direct: fullHmr.bundle.direct,
      nativeModuleNames: fullHmr.support.linked,
      viewTags: fullHmr.viewTags,
      hasIntl: Boolean(fullHmr.bundle.intl),
      hasWorkers: false,
      assetEntries: fullHmr.bundle.images.assets,
      loadedModules: fullHmr.bundle.loadedModules,
    });
    const state: NativeDevState = {
      target: 'ios',
      modules: new Map(fullHmr.dev.modules.map((m) => [m.id, m.hash])),
      css: fullHmr.css,
      base: sha256('base'),
      dir: join(root, '.bake/dev/1/ios'),
      capabilities: fullHmr.bundle.capabilities,
      incremental: graph,
    };

    write(
      'src/App.tsx',
      [
        `import React from 'react';`,
        `import { View, Text } from '@bake-native/react';`,
        `import { getEntryLabel } from 'dual-entry-pkg';`,
        `export function App() {`,
        `  return <View><Text>v2 {getEntryLabel()}</Text></View>;`,
        `}`,
      ].join('\n'),
    );
    let fallbackReason: string | null = null;
    const patch = await tryIncrementalNativeHmr(
      {
        ...devOpts,
        out: join(root, '.bake/dev/2'),
        changedFiles: ['src/App.tsx'],
        onIncrementalFallback(reason: string) {
          fallbackReason = reason;
        },
      },
      'ios',
      preDev.tools,
      state,
    );
    assert.equal(fallbackReason, null, `expected fast incremental HMR without fallback, got: ${fallbackReason}`);
    assert.ok(patch && patch.kind === 'patch');
    const patchJs = patch.hbc.toString('utf8');
    assert.match(patchJs, /v2/);
    assert.match(patchJs, /dual-entry-pkg\/native\.js/);
    assert.doesNotMatch(patchJs, /dual-entry-pkg\/web\.js/);

    // 6. Incremental native CSS HMR resolves CSS package exports via the bake-native condition.
    const incCss = await rebuildNativeCssIncremental({
      opts: devOpts,
      target: 'ios',
      tools: preDev.tools,
      cssEntryFiles: ['dual-entry-pkg/theme.css'],
      prevFontFilesHash: sha256('{}'),
      prevAssetPaths: new Map(),
      appFilePaths: [join(root, 'src/App.tsx')],
      outDir: join(root, '.bake/dev/css/ios'),
    });
    assert.ok(incCss);
    assert.match(incCss.css, /padding:\s*12px/);
    assert.doesNotMatch(incCss.css, /padding:\s*99px/);
  },
);

test('tsconfig.native.json enables customConditions: ["bake-native"] for TypeScript typechecking', () => {
  const { root, write } = createDualExportProject({
    'tsconfig.json': JSON.stringify(
      {
        extends: join(repo, 'packages/react/tsconfig.native.json'),
        compilerOptions: { strict: true },
        include: ['src'],
      },
      null,
      2,
    ),
    'src/ok.ts': [
      `import { getEntryLabel, nativeOnlyFlag } from 'dual-entry-pkg';`,
      `export const check: [string, true] = [getEntryLabel(), nativeOnlyFlag];`,
    ].join('\n'),
  });

  const ext = process.platform === 'win32' ? '.cmd' : '';
  const execOpts = { encoding: 'utf8' as const, shell: process.platform === 'win32', windowsHide: true };
  for (const bin of ['tsrs', 'tsc']) {
    const checker = join(repo, 'node_modules/.bin', `${bin}${ext}`);
    let r = spawnSync(checker, ['--noEmit', '-p', join(root, 'tsconfig.json')], execOpts);
    assert.equal(
      r.status,
      0,
      `${bin}: expected native.d.ts to resolve via customConditions:\n${r.stdout}\n${r.stderr}`,
    );

    // Confirm webOnlyFlag from web.d.ts is NOT visible under tsconfig.native.json.
    write('src/bad.ts', `import { webOnlyFlag } from 'dual-entry-pkg';\nexport const bad = webOnlyFlag;\n`);
    r = spawnSync(checker, ['--noEmit', '-p', join(root, 'tsconfig.json')], execOpts);
    assert.notEqual(
      r.status,
      0,
      `${bin}: expected webOnlyFlag to fail typechecking when bake-native condition is active`,
    );
    assert.match(r.stdout + r.stderr, /TS2305/);
    rmSync(join(root, 'src/bad.ts'));
  }
});
