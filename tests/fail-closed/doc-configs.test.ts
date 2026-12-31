// Every `bake.config.ts` example of the public docs fits the types that `bake-native` publishes.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { configErrors, configFile, type Inside } from './doc-configs.ts';
import { type DocExample, docConfigs } from './doc-examples.ts';
import { repo } from './renderer-app.ts';

/** Pieces that the page places deeper than the top level of the config. */
const INSIDE: Inside[] = [
  {
    page: 'reference/config-mobile.mdx',
    first: 'android: {',
    key: 'app',
    why: 'the page says that the dark splash of Android goes under `app.android`',
  },
];

const docs = join(repo, 'docs/content/docs');
const pages = readdirSync(docs, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.mdx'))
  .map((path) => ({ page: path.replaceAll('\\', '/'), source: readFileSync(join(docs, path), 'utf8') }))
  .sort((a, b) => a.page.localeCompare(b.page));
const configs = pages.flatMap(({ page, source }) => docConfigs(page, source));

const planted = (line: number, code: string, page = 'planted.mdx'): DocExample => ({
  page,
  line,
  first: code.split('\n')[0]!,
  code,
});

test('every config example of the docs is found, and every entry of the list has its example', () => {
  const titles = pages.flatMap(
    ({ source }) => source.match(/^[ \t]*```\w+ [^\n]*title="[^"]*bake\.config\.ts"/gm) ?? [],
  );
  assert.ok(titles.length > 0);
  assert.equal(configs.length, titles.length);
  const stale = INSIDE.filter(({ page, first }) => !configs.some((at) => at.page === page && at.first === first));
  assert.deepEqual(stale, []);
});

test('the config examples of the docs have only keys and values that bake.config.ts takes', () => {
  assert.deepEqual(configErrors(repo, configs, INSIDE), []);
});

test('a wrong key, a wrong value and a piece in the wrong place are errors at their line of the page', () => {
  const page = 'reference/config-mobile.mdx';
  const errors = configErrors(
    repo,
    [
      planted(
        10,
        "import { defineConfig } from 'bake-native';\n\nexport default defineConfig({\n  target: ['ios'],\n});\n",
      ),
      planted(20, "app: {\n  appId: 'com.example.receipts',\n  splash: { picture: './splash.png' },\n},\n"),
      planted(30, "targets: ['iphone'],\n"),
      planted(40, "export default defineConfig({\n  targets: ['web', { target: 'ios', minSdk: 31 }],\n});\n"),
      planted(50, 'android: {\n  splash: { colour: 1 },\n},\n', page),
      planted(60, 'android: {\n  minSdk: 31,\n},\n'),
      planted(70, "vite: {\n  publicDirectory: 'static',\n},\n"),
    ],
    INSIDE,
  );
  assert.deepEqual(
    errors.map((error) => error.split(' ')[0]),
    ['planted.mdx:13', 'planted.mdx:22', 'planted.mdx:30', 'planted.mdx:41', `${page}:51`, 'planted.mdx:71'],
    errors.join('\n'),
  );
});

test('a piece becomes a config without a new line, so an error keeps its line', () => {
  assert.equal(
    configFile(planted(1, 'splash: {},\n'), { page: '', first: '', key: 'app', why: '' }),
    "import { defineConfig } from 'bake-native'; export default defineConfig({ app: { splash: {},\n} });\n",
  );
  const whole = "import { defineConfig } from 'bake-native';\nexport default defineConfig({});\n";
  assert.equal(configFile(planted(1, whole)), whole);
});
