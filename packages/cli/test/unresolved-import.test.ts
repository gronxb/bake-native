import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { prepareBundleCheck } from '../src/build-checks.ts';
import { lookupFailClosedRule } from '@bake-native/compiler';

const root = process.cwd();
const fileName = 'chunks/feature.js';

test('unresolved imports in a native chunk point back through the factory and source map', () => {
  const chunk = {
    fileName,
    code: 'function load(name) {\n  return import(name);\n}',
    map: { version: 3, names: [], sources: ['src/feature.ts'], mappings: ';SASK' },
  };
  for (const factory of ['cjs', true] as const) {
    const { errors } = prepareBundleCheck(chunk, root, 'android', parseAst, 'react', factory);
    assert.deepEqual(
      errors.map(({ id, file, line, column }) => [id, file, line, column]),
      [['unresolved-import', 'src/feature.ts', 10, 6]],
    );
    assert.equal(lookupFailClosedRule(errors[0].id).category, 'imports');
  }
});

test('only retained import syntax fails, including inside a guard Hermes must still parse', () => {
  const check = (code: string, target = 'ios') =>
    prepareBundleCheck({ fileName, code }, root, target, parseAst, 'octane', 'cjs').errors.map((e) => e.id);
  assert.deepEqual(check('Promise.resolve().then(() => require("./chunk.js"));'), []);
  assert.deepEqual(check('const example = "import(x)"; const api = { import() {} }; api.import();'), []);
  assert.deepEqual(check('if (false) import("./external.js");'), ['unresolved-import']);
  assert.deepEqual(check('function run(name) { return import(name); }', 'web'), []);
});
