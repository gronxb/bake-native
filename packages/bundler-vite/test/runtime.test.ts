import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { createViteTools, loadReactRefreshWrapper, vitePostcss } from '../src/runtime.ts';

describe('runtime loaders', () => {
  test('createViteTools loads Vite lazily and exposes parseAst, build, and createServer', async () => {
    const tools = await createViteTools();
    assert.equal(typeof tools.build, 'function');
    assert.equal(typeof tools.createServer, 'function');
    assert.equal(typeof tools.parseAst, 'function');
    const ast = tools.parseAst('export const answer = 42;');
    assert.equal(ast.type, 'Program');
    assert.equal(ast.body.length, 1);
  });

  test('vitePostcss resolves PostCSS from the bundler package Vite dependency', () => {
    const postcss = vitePostcss();
    const root = postcss.parse('.box { color: red; }');
    assert.equal(root.nodes.length, 1);
    let output = '';
    postcss.stringify(root, (part: string) => {
      output += part;
    });
    assert.match(output, /color:\s*red/);
  });

  test('loadReactRefreshWrapper resolves reactRefreshWrapperPlugin from vite/internal', async () => {
    const wrapper = await loadReactRefreshWrapper();
    assert.equal(typeof wrapper, 'function');
  });
});
