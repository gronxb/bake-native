import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { nodeGlobalReads } from '../src/node-global.ts';

const reads = (code: string) => nodeGlobalReads(parseAst(code));

test('a read that throws where `global` is missing is found', () => {
  assert.deepEqual(reads('const a = global.x;'), [10]);
  assert.deepEqual(reads('const list = [global, globalThis];'), [14]);
  assert.deepEqual(reads('const { Math: M } = global;'), [20]);
  assert.equal(reads('typeof global; global.x;').length, 1);
});

test('`typeof global`, what it guards, and other things of that name are not', () => {
  for (const code of [
    'typeof global;',
    "const g = typeof global !== 'undefined' ? global : globalThis;",
    "if (typeof global !== 'undefined') global.x = 1;",
    'const f = (global) => global.x;',
    'const o = { global: 1 }; o.global;',
    'globalThis.global;',
  ])
    assert.deepEqual(reads(code), [], code);
});
