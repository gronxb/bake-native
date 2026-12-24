import assert from 'node:assert/strict';
import { existsSync, globSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  appDirectories,
  buildProblem,
  bundledApps,
  generatedApps,
  KNOWN_FAILURES,
  REPO,
  reportErrors,
} from './example-apps.ts';

test('an app is a directory with src/App.tsx or src/App.tsrx, nested ones too', () => {
  assert.deepEqual(
    appDirectories([
      'examples/a/src/App.tsrx',
      'examples\\a\\b\\src\\App.tsx',
      'examples/c/src/Row.tsx',
      'examples/d/App.tsx',
    ]),
    ['examples/a', 'examples/a/b'],
  );
});

test('every package under examples/ and benchmarks/apps/ is bundled', () => {
  const apps = new Set(bundledApps());
  const packages = globSync(['examples/**/package.json', 'benchmarks/apps/**/package.json'], {
    cwd: REPO,
    exclude: (path) => /node_modules|dist|build|\.bake/.test(String(path)),
  }).map((file) => file.replaceAll('\\', '/').replace('/package.json', ''));
  assert.ok(packages.length > 50);
  assert.deepEqual(
    packages.filter((dir) => !apps.has(dir)),
    [],
  );
  for (const app of ['examples/bench/signals', 'benchmarks/apps/bake-native/coinlist-octane']) assert.ok(apps.has(app));
});

test('the generated BakeNative benchmark apps are bundled, the other frameworks are not', async () => {
  const names = (await generatedApps()).map(({ name }) => name);
  assert.deepEqual(names.sort(), [
    'generateLarge20BakeOctane',
    'generateLarge20BakeReact',
    'generateLarge20FetchBakeReact',
  ]);
});

test('a known failure must fail with its own error, and must leave the list when it builds', () => {
  const known = { 'examples/x': { error: 'no x', issue: '#1' } };
  assert.equal(buildProblem('examples/x', 'there is no x here', known), null);
  assert.equal(buildProblem('examples/x', 'something else', known), 'something else');
  assert.match(buildProblem('examples/x', null, known)!, /builds now.*#1/);
  assert.equal(buildProblem('examples/y', null, known), null);
  assert.equal(buildProblem('examples/y', 'no x', known), 'no x');
  for (const app of Object.keys(KNOWN_FAILURES)) assert.ok(existsSync(join(REPO, app)), app);
});

test('the errors of a report are its messages, each once', () => {
  const bad = { ok: false, diagnostics: ['tag "x"'] };
  const report = {
    diagnostics: [],
    targets: { ios: bad, mac: bad, android: { ok: true, diagnostics: ['a warning'] } },
  };
  assert.equal(reportErrors(JSON.stringify(report)), 'tag "x"');
  assert.equal(reportErrors('Error: no report'), 'Error: no report');
});
