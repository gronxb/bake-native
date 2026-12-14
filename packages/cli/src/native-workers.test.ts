import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { parseSync } from '@tsrx/oxc/parser';
import { applyWorkerPlaceholders, rewriteWorkerConstructors, type DiscoveredWorker } from './native-workers.ts';

function parseAst(code: string) {
  return parseSync('test.ts', code, { sourceType: 'module' }).program;
}

test('rewriteWorkerConstructors lowers standard new Worker(new URL(..., import.meta.url)) and deduplicates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-workers-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/search.worker.ts'), 'self.onmessage = (e) => self.postMessage(e.data);\n');
    const appFile = join(dir, 'src/App.tsx');
    const source = [
      "const w1 = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });",
      "const w2 = new Worker(new URL('./search.worker.js', import.meta.url));",
    ].join('\n');
    const registry = new Map<string, DiscoveredWorker>();
    const res = rewriteWorkerConstructors(source, appFile, dir, parseAst, registry);
    assert.equal(res.errors.length, 0);
    assert.equal(res.changed, true);
    assert.equal(registry.size, 1);
    const [entry] = [...registry.values()];
    assert.equal(entry.placeholder, '__BAKE_WORKER_0__');
    assert.equal(entry.stem, 'search_worker');
    assert.ok(res.code.includes('new Worker("__BAKE_WORKER_0__", { type: \'module\' })'));
    assert.ok(res.code.includes('new Worker("__BAKE_WORKER_0__")'));

    const finalCode = applyWorkerPlaceholders(res.code, [
      {
        placeholder: '__BAKE_WORKER_0__',
        code: '',
        jsRel: 'chunks/worker-search_worker-deadbeef.js',
        hbcRel: 'chunks/worker-search_worker-deadbeef.hbc',
      },
    ]);
    assert.ok(finalCode.includes('new Worker("chunks/worker-search_worker-deadbeef.hbc"'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rewriteWorkerConstructors fails closed on dynamic or missing worker specifiers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-workers-fail-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    const appFile = join(dir, 'src/App.tsx');
    const source = [
      'const u = "./dyn.ts";',
      'const a = new Worker(u);',
      'const b = new Worker("https://example.com/w.js");',
      "const c = new Worker(new URL('./missing.worker.ts', import.meta.url));",
    ].join('\n');
    const registry = new Map<string, DiscoveredWorker>();
    const res = rewriteWorkerConstructors(source, appFile, dir, parseAst, registry);
    assert.equal(registry.size, 0);
    assert.equal(res.changed, false);
    assert.deepEqual(
      res.errors.map((e) => e.id),
      ['worker-specifier', 'worker-specifier', 'worker-missing'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
