// make.ts --extra (extra-rows.ts): a fixture app as one more row of the Octane tab.
//   node --test examples/android-brownfield/extra-rows.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { examplesJson } from '../brownfield-catalog.ts';
import { extraValues, parseExtras, withExtraRows } from './extra-rows.ts';

const root = resolve(fileURLToPath(import.meta.url), '../../..');
const REGISTRY = 'registry-modules|tests/registry-modules|Registry modules|app-info, store-review, secure-storage';

test('every --extra, in order', () => {
  assert.deepEqual(extraValues(['--no-run', '--extra', 'a|x|A|', '--abis', 'x86_64', '--extra', 'b|y|B|']), [
    'a|x|A|',
    'b|y|B|',
  ]);
  assert.deepEqual(extraValues(['--no-run']), []);
});

test('the row is the BAKE_EXTRA_EXAMPLES format, built from the app directory', () => {
  const { rows, problems } = parseExtras([REGISTRY], { root, taken: ['app'] });
  assert.equal(problems, undefined);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'registry-modules');
  assert.equal(rows[0].project, resolve(root, 'tests/registry-modules'));
  assert.equal(rows[0].description, 'app-info, store-review, secure-storage');
  // A description may contain the separator.
  assert.equal(parseExtras(['x|tests/registry-modules|X|a | b'], { root }).rows[0].description, 'a | b');
});

test('a bad --extra says what is wrong', () => {
  const problems = (v, taken = []) => parseExtras(v, { root, taken }).problems ?? [];
  assert.match(problems([undefined]).join(), /give <name>\|<dir>\|<title>\|<description>/);
  assert.match(problems(['--no-run']).join(), /give/);
  assert.match(problems(['Registry|tests/registry-modules|R|']).join(), /lowercase/);
  assert.match(problems(['app|tests/registry-modules|R|'], ['app']).join(), /app is already a row/);
  assert.match(problems([REGISTRY, REGISTRY]).join(), /registry-modules is already a row/);
  assert.match(problems(['x|tests/no-such-app|X|']).join(), /tests\/no-such-app is not an app/);
  assert.match(problems(['x|tests/registry-modules||']).join(), /no title/);
});

test("extra rows follow the catalog's rows", () => {
  const catalog = examplesJson('android', undefined, { renderer: 'octane' });
  const before = JSON.parse(catalog);
  const after = JSON.parse(withExtraRows(catalog, parseExtras([REGISTRY], { root }).rows));
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.at(-1), {
    name: 'registry-modules',
    category: 'Apps',
    categoryOrder: 0,
    group: 'registry-modules',
    title: 'Registry modules',
    subtitle: 'app-info, store-review, secure-storage',
    section: 'screen',
    bundle: 'registry-modules',
    edgeToEdge: false,
    promo: false,
  });
  // Every field the app reads without a default: a missing one ends the app at every start.
  const app = 'app/src/main/kotlin/com/bakenative/examples/brownfield/BrownfieldApp.kt';
  const source = readFileSync(new URL(app, import.meta.url), 'utf8');
  const required = [...source.matchAll(/\bo\.get(String|Int)\("(\w+)"\)/g)];
  assert.ok(required.length >= 6, 'BrownfieldApp.catalog reads its rows another way');
  for (const [, type, field] of required)
    assert.equal(typeof after.at(-1)[field], type === 'Int' ? 'number' : 'string', field);
  // No --extra: the catalog as generated.
  assert.equal(withExtraRows(catalog, []), catalog);
});
