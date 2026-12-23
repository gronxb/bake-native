// make.ts --extra (extra-rows.ts): a fixture app as one more row of the Octane tab.
//   node --test examples/android-brownfield/extra-rows.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
  // No --extra: the catalog as generated.
  assert.equal(withExtraRows(catalog, []), catalog);
});

/** The fields each app reads from a row without a default, from its source: name -> JSON type. */
function requiredFields(platform) {
  const read = (path) => readFileSync(resolve(root, 'examples', path), 'utf8');
  const found =
    platform === 'android'
      ? read('android-brownfield/app/src/main/kotlin/com/bakenative/examples/brownfield/BrownfieldApp.kt').matchAll(
          /\bo\.get(?<type>String|Int)\("(?<field>\w+)"\)/g,
        )
      : read('ios-brownfield/App/CatalogModel.swift')
          .match(/struct Entry: Decodable[\s\S]*?\n {2}\}/)[0]
          .matchAll(/^ {4}let (?<field>\w+): (?<type>String|Int)$/gm);
  return Object.fromEntries(
    [...found].map(({ groups }) => [groups.field, groups.type === 'Int' ? 'number' : 'string']),
  );
}

test('a row outside the catalog has every field the apps require (one missing field removes every Octane row on iOS)', () => {
  const cli = (args, input = '') =>
    JSON.parse(
      execFileSync(process.execPath, [resolve(root, 'examples/brownfield-catalog.ts'), 'ios', ...args], {
        input,
        encoding: 'utf8',
      }),
    );
  const line = 'x|tests/x|A "title"|class="native" | more';
  const extra = cli(['json', '--renderer', 'octane', '--extra', line + '\n']).at(-1);
  const [listed, ...others] = cli(['test-list', '--renderer', 'octane'], 'x|tests/x|A "title"|say \\"hi\\"|mono\n\n');
  assert.deepEqual(others, []);
  assert.deepEqual([extra.title, extra.subtitle, extra.section], ['A "title"', 'class="native" | more', 'screen']);
  assert.deepEqual([listed.title, listed.subtitle, listed.section], ['A "title"', 'say "hi"', undefined]);
  const android = JSON.parse(withExtraRows('[]', parseExtras([REGISTRY], { root }).rows))[0];
  for (const [platform, rows] of Object.entries({ android: [android], ios: [extra, listed] })) {
    const required = requiredFields(platform);
    assert.deepEqual(
      Object.keys(required).sort(),
      ['category', 'categoryOrder', 'group', 'name', 'subtitle', 'title'],
      platform,
    );
    for (const row of rows)
      for (const [field, type] of Object.entries(required))
        assert.equal(typeof row[field], type, `${platform}: ${field}`);
  }
});
