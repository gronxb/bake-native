import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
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
});
