// Every React and Octane example of the public docs builds for a native target and draws its first screen.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import { frameworks } from '../../docs/src/lib/framework-markdown.ts';
import { docExamples } from './doc-examples.ts';
import { AROUND, docApp, MODULES, NOT_RUN, permissionsOf } from './doc-examples-app.ts';
import { repo } from './renderer-app.ts';

const docs = join(repo, 'docs/content/docs');
const pages = readdirSync(docs, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.mdx'))
  .map((path) => ({ page: path.replaceAll('\\', '/'), source: readFileSync(join(docs, path), 'utf8') }))
  .sort((a, b) => a.page.localeCompare(b.page));
const apps = frameworks.map((framework) => ({
  framework,
  app: docApp(
    pages.map(({ page, source }) => ({ page, source, examples: docExamples(page, source, framework) })),
    framework,
  ),
}));
const ASSETS = { png: 'tests/fail-closed/apps/element-img/src/photo.png', mp4: 'examples/video/src/clip.mp4' };

test('every entry of the lists still has its example in the docs', () => {
  const stale = [...AROUND, ...NOT_RUN].filter((entry) => !apps.some(({ app }) => app.used.has(entry)));
  assert.deepEqual(
    stale.map(({ page, first }) => `${page}: ${first}`),
    [],
  );
});

// React refuses `id` where an example is built. Octane's `Image` drops it on native without an error.
test('an example names a view with nativeID where id does not reach the native view', () => {
  const wrong = pages.flatMap(({ page, source }) => [
    ...docExamples(page, source, 'react')
      .filter((example) => NOT_RUN.some(({ page, first }) => page === example.page && example.first.startsWith(first)))
      .filter(({ code }) => /<[A-Z][^<]*?\sid=/.test(code)),
    ...docExamples(page, source, 'octane').filter(({ code }) => /<Image\b[^<]*?\sid=/.test(code)),
  ]);
  assert.deepEqual(
    wrong.map(({ page, line }) => `${page}:${line}`),
    [],
  );
});

for (const { framework, app } of apps) {
  test(`the ${framework} examples of the docs build for iOS`, (t) => {
    const root = mkdtempSync(join(tmpdir(), `bake-native-docs-${framework}-`));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    assert.deepEqual(
      app.unknown.map(({ page, line, first }) => `${page}:${line} ${first}`),
      [],
      'an example that cannot run alone needs an entry in NOT_RUN',
    );

    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    writeFileSync(join(root, 'package.json'), '{ "name": "docs", "private": true, "type": "module" }');
    const permissions = permissionsOf(pages, MODULES);
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default { targets: ['ios'], permissions: {\n${permissions}} };\n`,
    );
    for (const path of [...Object.keys(app.files), ...app.assets])
      mkdirSync(dirname(join(root, path)), { recursive: true });
    for (const [path, code] of Object.entries(app.files)) writeFileSync(join(root, path), code);
    for (const path of app.assets)
      copyFileSync(join(repo, ASSETS[path.endsWith('.mp4') ? 'mp4' : 'png']), join(root, path));
    const bake = (...args: string[]) =>
      spawnSync(process.execPath, [join(repo, 'packages/cli/dist/bake.js'), ...args], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 << 20,
      });
    const added = bake('add', ...MODULES, '--registry', join(repo, 'registry/r'));
    assert.equal(added.status, 0, added.stderr || added.stdout);

    const { status, stdout, stderr } = bake('check', '--target', 'ios');
    assert.equal(status, 0, `${stdout}${stderr}`.replace(/^warning: .*\n/gm, ''));
  });
}
