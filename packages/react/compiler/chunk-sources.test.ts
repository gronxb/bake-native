import assert from 'node:assert/strict';
import { win32 } from 'node:path';
import { test } from 'vitest';
import { moduleNames } from './chunk-sources.ts';

test('a file has the name of its module, however the output folder is written', () => {
  const named = moduleNames(['C:/Repo/react/src/primitives.js', 'C:\\Repo\\app\\src\\App.tsx', '\0virtual'], true);
  for (const dir of ['C:\\Repo\\app\\dist', 'c:\\Repo\\app\\dist', 'C:\\REPO\\App\\dist']) {
    const source = (path: string) => named(win32.resolve(dir, path));
    assert.equal(source('../../react/src/primitives.js'), 'C:/Repo/react/src/primitives.js', dir);
    assert.equal(source('..\\src\\App.tsx'), 'C:/Repo/app/src/App.tsx', dir);
  }
  // A source that is no module keeps the name that the map gives.
  assert.equal(named('c:\\Repo\\app\\lib\\a.ts'), 'c:/Repo/app/lib/a.ts');
});

test('two modules whose names differ only in case stay two', () => {
  const named = moduleNames(['C:/app/src/View.tsx', 'C:/app/src/view.tsx', 'C:/app/src/App.tsx'], true);
  assert.equal(named('C:\\app\\src\\View.tsx'), 'C:/app/src/View.tsx');
  assert.equal(named('C:\\app\\src\\view.tsx'), 'C:/app/src/view.tsx');
  // From another spelling of the folder nobody knows which one it is.
  assert.equal(named('c:\\app\\src\\view.tsx'), 'c:/app/src/view.tsx');
  assert.equal(named('c:\\app\\src\\App.tsx'), 'C:/app/src/App.tsx');
});

test('a third module with the same letters decides nothing', () => {
  const ids = ['C:/app/src/View.tsx', 'C:/app/src/view.tsx', 'C:/app/src/VIEW.tsx'];
  const named = moduleNames(ids, true);
  for (const id of ids) assert.equal(named(id), id);
  assert.equal(named('c:\\app\\src\\view.tsx'), 'c:/app/src/view.tsx');
});

test('elsewhere two spellings are two files, and a backslash is a letter', () => {
  const named = moduleNames(['/Repo/app/src/App.tsx'], false);
  for (const path of ['/repo/app/src/App.tsx', '/Repo/a\\b/src/App.tsx']) assert.equal(named(path), path);
});
