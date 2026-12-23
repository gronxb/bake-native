// A value read while a module loads (`const now = Date.now()` at its top level) is the build
// machine's: it must never reach frame.baked, with either renderer, from the app or from a package (#713).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const APPS = {
  react: {
    file: 'src/App.tsx',
    app: (head: string, value: string) =>
      `${head}\nexport function App() {\n  return <bake-text>{String(${value})}</bake-text>;\n}\n`,
  },
  octane: {
    file: 'src/App.tsrx',
    app: (head: string, value: string) => `${head}\nexport function App() @{\n  <text>{String(${value})}</text>\n}\n`,
  },
};

const READS = { 'Date.now()': 'Date.now()', 'new Date()': 'new Date().getTime()', 'Math.random()': 'Math.random()' };

/** Builds an app of `files` for mac; `node_modules` holds the repository's packages and the app's own. */
function build(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-load-reads-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'node_modules'));
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const run = spawnSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'mac', '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  const report = JSON.parse(run.stdout).targets.mac;
  return {
    reads: (report.errors ?? [])
      .filter((e: any) => e.id === 'first-screen-read')
      .map((e: any) => [e.file, e.line, e.message.split('\n')[0]]),
    baked: existsSync(join(root, 'dist/mac/frame.baked')),
    text: JSON.stringify(report.errors ?? report.diagnostics),
  };
}

for (const [renderer, { file, app }] of Object.entries(APPS)) {
  for (const [name, code] of Object.entries(READS)) {
    test(`${renderer}: ${name} at the top level of the app is an error at its line`, () => {
      const r = build({ [file]: app(`const value = ${code};`, 'value') });
      assert.deepEqual(r.reads, [[file, 1, `the first render reads ${name}`]], r.text);
      assert.equal(r.baked, false);
    }, 60_000);

    test(`${renderer}: ${name} at the top level of a package is an error at the package's line`, () => {
      const r = build({
        [file]: app("import { value } from 'load-reader';", 'value'),
        'node_modules/load-reader/package.json':
          '{"name":"load-reader","version":"1.0.0","type":"module","main":"index.js"}',
        'node_modules/load-reader/index.js': `// A package.\nexport const value = ${code};\n`,
      });
      assert.deepEqual(r.reads, [['node_modules/load-reader/index.js', 2, `the first render reads ${name}`]], r.text);
      assert.equal(r.baked, false);
    }, 60_000);
  }

  test(`${renderer}: a CommonJS package that reads while it loads is named, not the app's import`, () => {
    const r = build({
      [file]: app("import reader from 'load-reader';", 'reader.value'),
      'node_modules/load-reader/package.json': '{"name":"load-reader","version":"1.0.0","main":"index.js"}',
      'node_modules/load-reader/index.js': `// A package.\nexports.value = Date.now();\n`,
    });
    assert.deepEqual(r.reads, [['node_modules/load-reader/index.js', 2, 'the first render reads Date.now()']], r.text);
    assert.equal(r.baked, false);
  }, 60_000);

  test(`${renderer}: a module that only defines a reader still bakes`, () => {
    const r = build({
      [file]: app('export const read = () => Date.now() + Math.random();\nconst value = 1;', 'value'),
    });
    assert.deepEqual(r.reads, [], r.text);
    assert.equal(r.baked, true, r.text);
  }, 60_000);
}

test('react: alert() in the first render is an error, though the host adds it after the prelude', () => {
  const r = build({
    'src/App.tsx': `export function App() {\n  alert('Hi');\n  return <bake-text>hi</bake-text>;\n}\n`,
  });
  assert.deepEqual(r.reads, [['src/App.tsx', 2, 'the first render reads alert()']], r.text);
  assert.equal(r.baked, false);
}, 60_000);
