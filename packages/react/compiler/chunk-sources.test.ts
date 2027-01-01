import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import { test } from 'vitest';
import { chunkSources } from './chunk-sources.ts';

test('on Windows a source gets the name of its module, whatever the spelling of the output folder', () => {
  const ids = ['C:/Repo/react/src/primitives.js', 'C:\\Repo\\app\\src\\App.tsx', '\0virtual'];
  for (const dir of ['C:\\Repo\\app\\dist', 'c:\\Repo\\app\\dist', 'C:\\REPO\\App\\dist']) {
    const named = chunkSources(ids, dir, win32);
    assert.equal(named('../../react/src/primitives.js'), 'C:/Repo/react/src/primitives.js', dir);
    assert.equal(named('..\\src\\App.tsx'), 'C:/Repo/app/src/App.tsx', dir);
  }
  // A source that is no module keeps the name that the map gives.
  assert.equal(chunkSources(ids, 'c:\\Repo\\app\\dist', win32)('../lib/a.ts'), 'c:/Repo/app/lib/a.ts');
});

test('two modules whose names differ only in case stay two', () => {
  const named = chunkSources(
    ['C:/app/src/View.tsx', 'C:/app/src/view.tsx', 'C:/app/src/App.tsx'],
    'C:\\app\\dist',
    win32,
  );
  assert.equal(named('../src/View.tsx'), 'C:/app/src/View.tsx');
  assert.equal(named('../src/view.tsx'), 'C:/app/src/view.tsx');
  // From another spelling of the folder nobody knows which one it is.
  const other = chunkSources(
    ['C:/app/src/View.tsx', 'C:/app/src/view.tsx', 'C:/app/src/App.tsx'],
    'c:\\app\\dist',
    win32,
  );
  assert.equal(other('../src/view.tsx'), 'c:/app/src/view.tsx');
  assert.equal(other('../src/App.tsx'), 'C:/app/src/App.tsx');
});

test('elsewhere two spellings are two files', () => {
  const named = chunkSources(['/Repo/app/src/App.tsx'], '/repo/app/dist', posix);
  assert.equal(named('../src/App.tsx'), '/repo/app/src/App.tsx');
});
