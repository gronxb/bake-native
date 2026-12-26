// The platform files a dev server finds while files come and go. What each target builds is tested
// through the CLI in tests/fail-closed/platform-files.test.ts.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'vitest';
import { createFileLookup, diskIo, type FileLookupIo } from './file-lookup.ts';
import { platformFiles } from './platform-files.ts';

function app(t: TestContext, files: string[]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bake-platform-rounds-')));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'));
  const add = (file: string) => writeFileSync(join(root, 'src', file), '');
  files.forEach(add);
  return { root, add, remove: (file: string) => rmSync(join(root, 'src', file), { recursive: true }) };
}

const resolver = (root: string, plugin: ReturnType<typeof platformFiles>['plugin']) => (source: string) =>
  plugin.resolveId.handler(source, join(root, 'src/App.tsx'))?.replaceAll('\\', '/').split('/src/')[1] ?? null;

test('a platform file that comes or goes counts from the next round on', (t) => {
  const { root, add, remove } = app(t, ['App.tsx', 'Screen.tsx']);
  const { plugin, errors, forget } = platformFiles(root, 'web');
  const resolved = resolver(root, plugin);
  assert.equal(resolved('./Screen'), null);
  add('Screen.web.tsx');
  forget();
  assert.equal(resolved('./Screen'), 'Screen.web.tsx');
  remove('Screen.web.tsx');
  forget();
  assert.equal(resolved('./Screen'), null);
  mkdirSync(join(root, 'src/Card'));
  add('Card/index.web.tsx');
  forget();
  assert.equal(resolved('./Card'), 'Card/index.web.tsx');
  remove('Card');
  forget();
  assert.equal(resolved('./Card'), null);
  assert.deepEqual(errors, []);
});

test('more imports from a folder ask the disk nothing more', (t) => {
  const files = Array.from({ length: 30 }, (_, i) => `Part${i}.tsx`);
  const { root } = app(t, ['App.tsx', ...files]);
  let asked = 0;
  const count =
    <A extends unknown[], R>(call: (...args: A) => R) =>
    (...args: A) => {
      asked++;
      return call(...args);
    };
  const io: FileLookupIo = {
    list: count(diskIo.list),
    stat: count(diskIo.stat),
    isLink: count(diskIo.isLink),
    realpath: count(diskIo.realpath),
  };
  const resolved = resolver(root, platformFiles(root, 'web', createFileLookup(io)).plugin);
  resolved('./Part0');
  const first = asked;
  for (let i = 1; i < 30; i++) assert.equal(resolved(`./Part${i}`), null);
  assert.equal(asked - first, 0);
});
