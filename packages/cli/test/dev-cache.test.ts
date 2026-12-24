import assert from 'node:assert/strict';
import { beforeEach, test } from 'vitest';
import {
  BoundedCache,
  cachedProbeLines,
  chunkCheckCacheKey,
  clearDevCaches,
  cssLoweringCacheKey,
  extractClassTokens,
  hasNewClassToken,
} from '../src/dev-cache.ts';

beforeEach(() => {
  clearDevCaches();
});

test('BoundedCache promotes hits and evicts oldest entry past capacity', () => {
  const cache = new BoundedCache<string, number>(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // 'a' becomes MRU; 'b' is now LRU
  cache.set('c', 3); // evicts 'b'
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size, 2);
});

test('cachedProbeLines batches only unseen lines and isolates targets', () => {
  const calls: string[] = [];
  const lint = (css: string) => {
    calls.push(css);
    const lines = css.split('\n');
    const bad: any[] = [];
    lines.forEach((line, i) => {
      if (line.includes('bad-prop')) {
        bad.push({ line: i + 1, column: 1, id: 'css-unsupported', kind: 'property', message: 'unsupported' });
      }
    });
    return bad;
  };

  const first = cachedProbeLines('ios:', ['.s{color:red}', '.s{bad-prop:1}'], lint);
  assert.deepEqual(first, [true, false]);
  assert.equal(calls.length, 1);

  // Full cache hit: lint is not called again.
  const second = cachedProbeLines('ios:', ['.s{bad-prop:1}', '.s{color:red}'], lint);
  assert.deepEqual(second, [false, true]);
  assert.equal(calls.length, 1);

  // Partial hit: only the new line is sent to lint.
  const third = cachedProbeLines('ios:', ['.s{color:red}', '.s{display:flex}'], lint);
  assert.deepEqual(third, [true, true]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1], '.s{display:flex}');

  // Different target does not reuse ios results.
  const android = cachedProbeLines('android:26', ['.s{color:red}'], lint);
  assert.deepEqual(android, [true]);
  assert.equal(calls.length, 3);
});

test('extractClassTokens and hasNewClassToken detect added Tailwind utilities', () => {
  const baseline = extractClassTokens(`
    export function App() {
      return <div className="flex items-center px-4 py-2 text-sm bg-[#112233] sm:gap-2">Hello</div>;
    }
  `);
  assert.equal(baseline.has('flex'), true);
  assert.equal(baseline.has('bg-[#112233]'), true);
  assert.equal(baseline.has('sm:gap-2'), true);

  const sameClasses = extractClassTokens(`
    export function App() {
      return <div className="flex px-4 text-sm">Updated label</div>;
    }
  `);
  // Plain text words outside quotes are ignored; existing classes match.
  assert.equal(hasNewClassToken(sameClasses, baseline), false);

  const newClass = extractClassTokens(`
    export function App() {
      return <div className="flex px-4 bg-emerald-500">Updated</div>;
    }
  `);
  assert.equal(hasNewClassToken(newClass, baseline), true);

  // Apostrophes in JSX prose/comments must never desync quote scanning, template ternaries must split cleanly,
  // and Tailwind v4 arbitrary/variant syntax must stay intact.
  const tw4 = extractClassTokens(`
    // don't break on apostrophes in comments
    export function Card({ ok }: { ok: boolean }) {
      return (
        <div>
          <span>It's ready</span>
          <div className="data-[state=open]:bg-red-500 [&>svg]:size-4 *:p-2 w-[calc(50%+1rem)]" />
          <div className={\`px-2 \${ok ? "bg-emerald-500" : "bg-rose-500"}\`} />
          <span>That's all</span>
        </div>
      );
    }
  `);
  assert.equal(tw4.has('data-[state=open]:bg-red-500'), true);
  assert.equal(tw4.has('[&>svg]:size-4'), true);
  assert.equal(tw4.has('*:p-2'), true);
  assert.equal(tw4.has('w-[calc(50%+1rem)]'), true);
  assert.equal(tw4.has('bg-emerald-500'), true);
  assert.equal(tw4.has('bg-rose-500'), true);
});

test('cache keys reflect every input dimension', () => {
  const baseCss = cssLoweringCacheKey({
    marked: '.a { color: red; }',
    baseline: ['controls.css'],
    webOnly: ['resize'],
    target: 'ios',
  });
  assert.notEqual(
    baseCss,
    cssLoweringCacheKey({
      marked: '.a { color: red; }',
      baseline: ['controls.css'],
      webOnly: ['resize'],
      target: 'android',
      androidMinSdk: 26,
    }),
  );
  assert.notEqual(
    baseCss,
    cssLoweringCacheKey({
      marked: '.a { color: blue; }',
      baseline: ['controls.css'],
      webOnly: ['resize'],
      target: 'ios',
    }),
  );

  const baseChunk = chunkCheckCacheKey({
    code: 'exports.x = 1;',
    mappings: 'AAAA',
    fileName: 'a.js',
    root: '/app',
    target: 'ios',
    renderer: 'react',
    factory: true,
    intl: false,
    isRegistryChunk: false,
  });
  assert.notEqual(
    baseChunk,
    chunkCheckCacheKey({
      code: 'exports.x = 2;',
      mappings: 'AAAA',
      fileName: 'a.js',
      root: '/app',
      target: 'ios',
      renderer: 'react',
      factory: true,
      intl: false,
      isRegistryChunk: false,
    }),
  );
});
