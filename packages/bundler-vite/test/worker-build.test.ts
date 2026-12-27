import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { NATIVE_MAIN_FIELDS, NATIVE_RESOLVE_CONDITIONS } from '../src/native-build.ts';
import { createViteTools } from '../src/runtime.ts';
import { buildWorkerBundle, createWorkerBuildConfig } from '../src/worker-build.ts';

describe('createWorkerBuildConfig', () => {
  test('builds an isolated IIFE config with codeSplitting disabled', () => {
    const cfg = createWorkerBuildConfig({
      root: '/app',
      entryPath: '/app/src/calc.worker.ts',
      stem: 'calc-worker',
      define: { __BAKE_TARGET__: '"ios"' },
      plugins: [{ name: 'paths' }],
    });
    assert.equal(cfg.root, '/app');
    assert.equal(cfg.configFile, false);
    assert.equal(cfg.build?.sourcemap, 'hidden');
    const lib = cfg.build?.lib as any;
    assert.equal(lib.entry, '/app/src/calc.worker.ts');
    assert.equal(lib.name, '__bakeWorker');
    assert.deepEqual(lib.formats, ['iife']);
    assert.equal(lib.fileName(), 'calc-worker.js');
    assert.equal((cfg.build as any).rolldownOptions.output.codeSplitting, false);
  });

  test('buildWorkerBundle normalizes outputs from injected build', async () => {
    const outputs = await buildWorkerBundle(
      async () => ({ output: [{ type: 'chunk', fileName: 'calc-worker.js', code: 'var x = 1;' }] }),
      {
        root: '/app',
        entryPath: '/app/src/calc.worker.ts',
        stem: 'calc-worker',
        define: {},
      },
    );
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0]?.fileName, 'calc-worker.js');
  });

  test('enables bake-native resolve condition for native workers and omits it on web', () => {
    const nativeCfg = createWorkerBuildConfig({
      root: '/app',
      entryPath: '/app/src/calc.worker.ts',
      stem: 'calc-worker',
      define: {},
    });
    assert.deepEqual(nativeCfg.resolve?.conditions, [...NATIVE_RESOLVE_CONDITIONS]);

    const iosCfg = createWorkerBuildConfig({
      root: '/app',
      entryPath: '/app/src/calc.worker.ts',
      stem: 'calc-worker',
      target: 'ios',
      define: {},
    });
    assert.deepEqual(iosCfg.resolve?.conditions, [...NATIVE_RESOLVE_CONDITIONS]);
    assert.deepEqual(iosCfg.resolve?.mainFields, [...NATIVE_MAIN_FIELDS]);

    const webCfg = createWorkerBuildConfig({
      root: '/app',
      entryPath: '/app/src/calc.worker.ts',
      stem: 'calc-worker',
      target: 'web',
      define: {},
    });
    assert.equal(webCfg.resolve?.conditions, undefined);
  });

  test('Vite worker build resolves bake-native export condition on native targets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-worker-export-cond-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));

    const pkgDir = join(root, 'node_modules/worker-dual-pkg');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({
        name: 'worker-dual-pkg',
        version: '1.0.0',
        type: 'module',
        exports: {
          '.': {
            'bake-native': './native.js',
            default: './web.js',
          },
        },
      }),
    );
    writeFileSync(join(pkgDir, 'native.js'), `export const workerMode = 'WORKER_NATIVE_ENTRY';\n`);
    writeFileSync(join(pkgDir, 'web.js'), `export const workerMode = 'WORKER_WEB_ENTRY';\n`);

    mkdirSync(join(root, 'src'), { recursive: true });
    const entryPath = join(root, 'src/calc.worker.ts');
    writeFileSync(entryPath, `import { workerMode } from 'worker-dual-pkg';\nself.postMessage(workerMode);\n`);

    const tools = await createViteTools();
    const nativeOut = await buildWorkerBundle(tools.build, {
      root,
      entryPath,
      stem: 'calc-worker',
      target: 'ios',
      define: {},
    });
    const nativeCode = nativeOut.find((o) => o.type === 'chunk')?.code ?? '';
    assert.match(nativeCode, /WORKER_NATIVE_ENTRY/);
    assert.doesNotMatch(nativeCode, /WORKER_WEB_ENTRY/);

    const webOut = await buildWorkerBundle(tools.build, {
      root,
      entryPath,
      stem: 'calc-worker',
      target: 'web',
      define: {},
    });
    const webCode = webOut.find((o) => o.type === 'chunk')?.code ?? '';
    assert.match(webCode, /WORKER_WEB_ENTRY/);
    assert.doesNotMatch(webCode, /WORKER_NATIVE_ENTRY/);
  });
});
