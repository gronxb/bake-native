import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { test } from 'vitest';
import {
  applyWorkerPlaceholders,
  checkWorkerChunkGlobals,
  rewriteWorkerConstructors,
  validateNativeWorkerCalls,
  type DiscoveredWorker,
} from './native-workers.ts';

test('rewriteWorkerConstructors lowers Worker & globalThis.Worker with vite.parseAst and deduplicates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-workers-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'src/search.worker.ts'), 'self.onmessage = (e) => self.postMessage(e.data);\n');
    const appFile = join(dir, 'src/App.tsx');
    // Post-oxc plain JS matching what Vite hands normal-phase plugins
    const source = [
      "const w1 = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });",
      "const w2 = new globalThis.Worker(new URL('./search.worker.js', import.meta.url));",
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
    assert.ok(res.code.includes('new globalThis.Worker("__BAKE_WORKER_0__")'));

    const finalCode = applyWorkerPlaceholders(res.code, [
      {
        placeholder: '__BAKE_WORKER_0__',
        code: '',
        jsRel: 'chunks/worker-search_worker-deadbeef.js',
        hbcRel: 'chunks/worker-search_worker-deadbeef.hbc',
        entryPath: entry.entryPath,
        isWorker: true,
      },
    ]);
    assert.ok(finalCode.includes('new Worker("chunks/worker-search_worker-deadbeef.hbc"'));
    assert.equal(validateNativeWorkerCalls([{ code: finalCode, fileName: 'app.js' }], parseAst).length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('shadowed Worker classes are ignored and surviving dynamic new Worker calls fail closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-workers-fail-'));
  try {
    mkdirSync(join(dir, 'src'), { recursive: true });
    const appFile = join(dir, 'src/App.tsx');
    const shadowed = 'class Worker { constructor(id) { this.id = id; } }\nconst local = new Worker("custom");';
    const registry = new Map<string, DiscoveredWorker>();
    const shadowedRes = rewriteWorkerConstructors(shadowed, appFile, dir, parseAst, registry);
    assert.equal(shadowedRes.changed, false);
    assert.equal(shadowedRes.errors.length, 0);
    assert.equal(validateNativeWorkerCalls([{ code: shadowed, fileName: 'app.js' }], parseAst).length, 0);

    const missingSrc = "const c = new Worker(new URL('./missing.worker.ts', import.meta.url));";
    const missingRes = rewriteWorkerConstructors(missingSrc, appFile, dir, parseAst, registry);
    assert.deepEqual(
      missingRes.errors.map((e) => e.id),
      ['worker-missing'],
    );

    const dynamicChunk = [
      'const u = "./dyn.ts";',
      'const a = new Worker(u);',
      'const b = new globalThis.Worker("https://example.com/w.js");',
    ].join('\n');
    const findings = validateNativeWorkerCalls([{ code: dynamicChunk, fileName: 'app.js' }], parseAst);
    assert.deepEqual(
      findings.map((e) => e.id),
      ['worker-specifier', 'worker-specifier'],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkWorkerChunkGlobals enforces worker runtime global allowlist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-workers-globals-'));
  try {
    const entryPath = join(dir, 'src/calc.worker.ts');
    const okWorker = {
      placeholder: '__BAKE_WORKER_0__',
      code: 'self.onmessage = (e) => { const id = crypto.randomUUID(); const u = new URL("https://a.test"); if (typeof window !== "undefined") console.log(window); self.postMessage({ id, h: u.host }); };',
      jsRel: 'chunks/worker-calc-12345678.js',
      hbcRel: 'chunks/worker-calc-12345678.hbc',
      entryPath,
      isWorker: true as const,
    };
    assert.equal(checkWorkerChunkGlobals(okWorker, parseAst, dir).length, 0);

    const unresolved = { ...okWorker, code: 'self.onmessage = (e) => import(e.data);' };
    assert.deepEqual(
      checkWorkerChunkGlobals(unresolved, parseAst, dir).map((e) => e.id),
      ['unresolved-import'],
    );

    const badWorker = {
      ...okWorker,
      code: 'self.onmessage = () => { document.title = "x"; fetch("https://a.test"); native.Storage.get("k"); new Worker("nested.js"); };',
    };
    const errs = checkWorkerChunkGlobals(badWorker, parseAst, dir);
    assert.equal(
      errs.every((e) => e.id === 'worker-global'),
      true,
    );
    assert.deepEqual(errs.map((e) => e.message.match(/`([^`]+)`/)?.[1]).sort(), [
      'Worker',
      'document',
      'fetch',
      'native',
    ]);

    const memberBadWorker = {
      ...okWorker,
      code: 'self.onmessage = () => { importScripts("a.js"); performance.memory; URL.createObjectURL(b); console.timeStamp("x"); crypto.subtle; setTimeout("1", 10); new RegExp("a", "v"); new Intl.PluralRules("en"); };',
    };
    const memberIds = new Set(checkWorkerChunkGlobals(memberBadWorker, parseAst, dir, 'ios').map((e) => e.id));
    for (const id of [
      'worker-import-scripts',
      'global-performance',
      'global-url-member',
      'global-console',
      'global-crypto-subtle',
      'global-timer-string',
      'regexp-flag',
      'intl-unsupported',
    ]) {
      assert.ok(memberIds.has(id), `expected worker rule ${id} in ${[...memberIds].join(', ')}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
