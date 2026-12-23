import assert from 'node:assert/strict';
import { test } from 'vitest';
import { moduleSource } from './web-view-checks.ts';

test('an offset belongs to the module whose path comment comes before it', () => {
  const code = [
    '// native/swatch/generated/Swatch.ts',
    'var Swatch = view();',
    '// not a path of the chunk',
    'var still = Swatch;',
    '//#region ../app/src/App.tsx',
    'var App = Swatch;',
  ].join('\n');
  const at = moduleSource(code, ['C:\\work\\app\\native\\swatch\\generated\\Swatch.ts', '/work/app/src/App.tsx?v=1']);
  assert.equal(at(code.indexOf('var Swatch')), 'C:/work/app/native/swatch/generated/Swatch.ts');
  assert.equal(at(code.indexOf('var still')), 'C:/work/app/native/swatch/generated/Swatch.ts');
  assert.equal(at(code.indexOf('var App')), '/work/app/src/App.tsx');
  assert.equal(moduleSource('var a;', [])(0), '');
});
