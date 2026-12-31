// Check the public React and Octane examples with the CLI for both mobile targets.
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
import { test, type TestContext } from 'vitest';
import { frameworks } from '../../docs/src/lib/framework-markdown.ts';
import { docExamples } from './doc-examples.ts';
import { AROUND, docApp, type DocApp, MODULES, NOT_RUN, permissionsOf } from './doc-examples-app.ts';
import { repo } from './renderer-app.ts';

const docs = join(repo, 'docs/content/docs');
const pages = readdirSync(docs, { recursive: true, encoding: 'utf8' })
  .filter((path) => path.endsWith('.mdx'))
  .map((path) => ({ page: path.replaceAll('\\', '/'), source: readFileSync(join(docs, path), 'utf8') }))
  .sort((a, b) => a.page.localeCompare(b.page));
const apps = frameworks.map((framework) => {
  const sources = pages.map(({ page, source }) => ({ page, source, examples: docExamples(page, source, framework) }));
  // The SwiftUI guide also shows how to branch on the target. Those examples must work on both hosts.
  const shared = sources.map(({ page, source, examples }) => ({
    page,
    source,
    examples: examples.filter(({ code, first }) => {
      const wrapped = AROUND.some((entry) => entry.page === page && first.startsWith(entry.first) && entry.inHost);
      return (
        !source.includes('<Availability scope="renderer" targets="ios" />') ||
        code.includes('import.meta.env.BAKE_TARGET') ||
        (!wrapped && !code.includes('/ui/swift-ui'))
      );
    }),
  }));
  return { framework, app: docApp(sources, framework), shared: docApp(shared, framework) };
});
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

// Every SwiftUI opening tag in an iOS-only example must be rejected at its own source position.
function swiftLocations(file: string, source: string) {
  const names = new Set<string>();
  for (const [, imports] of source.matchAll(
    /import\s*\{([^{}]*)\}\s*from\s*['"]@bake-native\/\w+\/ui\/swift-ui['"]/g,
  )) {
    for (const name of imports!.split(',')) {
      const local = name
        .trim()
        .split(/\s+as\s+/)
        .at(-1);
      if (local) names.add(local);
    }
  }
  return source
    .split('\n')
    .flatMap((line, row) =>
      [...line.matchAll(/<([A-Z]\w*)\b/g)]
        .filter(([, tag]) => names.has(tag!))
        .map((match) => `${file}:${row + 1}:${match.index + 2}`),
    );
}

// Each check owns its installed modules and generated files, including when setup fails.
function installExamples(t: TestContext, framework: string, target: string, app: DocApp) {
  const root = mkdtempSync(join(tmpdir(), `bake-native-docs-${framework}-${target}-`));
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
    `export default { targets: ['${target}'], permissions: {\n${permissions}} };\n`,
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
  return bake;
}

for (const { framework, app, shared } of apps) {
  test.for(['ios', 'android'])(`the ${framework} examples of the docs build for %s`, (target, t) => {
    const bake = installExamples(t, framework, target, target === 'ios' ? app : shared);
    const { status, stdout, stderr } = bake('check', '--target', target);
    assert.equal(status, 0, `${stdout}${stderr}`.replace(/^warning: .*\n/gm, ''));
  });

  test(`android rejects every iOS-only SwiftUI tag in the ${framework} examples of the docs`, (t) => {
    const bake = installExamples(t, framework, 'android', app);
    const entry = framework === 'react' ? 'src/App.tsx' : 'src/App.tsrx';
    const iosOnly = Object.entries(app.files).filter(
      ([file]) => !(file in shared.files) && app.files[entry]!.includes(`'../${file}'`),
    );
    assert.equal(iosOnly.length, app.run.length - shared.run.length);
    assert.ok(iosOnly.length > 0);
    const expected = iosOnly.flatMap(([file, code]) => {
      const locations = swiftLocations(file, code);
      assert.ok(locations.length, file);
      return locations;
    });
    const refused = bake('check', '--target', 'android', '--json');
    assert.equal(refused.status, 1, refused.stderr || refused.stdout);
    const report = JSON.parse(refused.stdout);
    assert.deepEqual(report.diagnostics, []);
    const { errors, diagnostics } = report.targets.android;
    assert.equal(diagnostics.length, expected.length, diagnostics.join('\n'));
    const actual = errors.map(({ file, line, column, id }) => {
      assert.equal(id, 'ui-swift-ui-target', `${file}:${line}:${column}`);
      return `${file}:${line}:${column}`;
    });
    assert.deepEqual(actual.sort(), expected.sort());
  });
}
