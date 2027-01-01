// pnpm exec vitest run packages/cli/src/file-lookup.test.ts packages/cli/src/platform-files.test.ts
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'vitest';
import { createFileLookup, diskIo, type FileLookupIo } from './file-lookup.ts';

function folder(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-file-lookup-')));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** The disk, with a count of what it was asked. */
function counted() {
  const asked = { list: 0, stat: 0, isLink: 0, realpath: 0 };
  const io = Object.fromEntries(
    Object.keys(asked).map((name) => [
      name,
      (path: string) => {
        asked[name as keyof typeof asked]++;
        return (diskIo as any)[name](path);
      },
    ]),
  ) as unknown as FileLookupIo;
  return { asked, io };
}

const onDisk = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};
const realOnDisk = (path: string) => {
  try {
    return realpathSync(path);
  } catch {
    return 'nothing';
  }
};
const realBy = (lookup: ReturnType<typeof createFileLookup>, path: string) => {
  try {
    return lookup.realpath(path);
  } catch {
    return 'nothing';
  }
};

test('answers as the disk does: files, folders, other case, links, names outside ASCII, nothing', (t) => {
  const root = folder(t);
  mkdirSync(join(root, 'real/deep'), { recursive: true });
  mkdirSync(join(root, 'folder.tsx'));
  for (const file of ['Screen.tsx', 'real/Inner.ts', 'real/deep/Leaf.ts', 'caf\u00e9.tsx', 'long name.tsx'])
    writeFileSync(join(root, file), '');
  symlinkSync(join(root, 'real'), join(root, 'linked'), 'junction');
  symlinkSync(join(root, 'gone'), join(root, 'broken'), 'junction');
  const names = [
    'Screen.tsx',
    'screen.tsx',
    'SCREEN.TSX',
    'Screen.ts',
    'folder.tsx',
    'folder.tsx/index.tsx',
    'real',
    'real/Inner.ts',
    'real/inner.ts',
    'REAL/Inner.ts',
    'linked',
    'linked/Inner.ts',
    'linked/deep/Leaf.ts',
    'linked/deep/None.ts',
    'broken',
    'broken/Inner.ts',
    'caf\u00e9.tsx',
    'cafe\u0301.tsx',
    'long name.tsx',
    'Screen.tsx/index.tsx',
    'none/index.tsx',
    'real/../Screen.tsx',
  ];
  const lookup = createFileLookup();
  for (const name of names) {
    const path = `${root}/${name}`;
    assert.equal(lookup.isFile(path), onDisk(path), `isFile ${name}`);
    assert.equal(realBy(lookup, path), realOnDisk(path), `realpath ${name}`);
  }
});

test('a link to a file, a folder that cannot be listed and a listed name of another case ask the disk', () => {
  const stats: string[] = [];
  const io: FileLookupIo = {
    *list(dir) {
      if (dir.endsWith('closed')) throw Object.assign(new Error('no'), { code: 'EACCES' });
      yield { name: 'link.tsx', file: false };
      yield { name: 'Plain.tsx', file: true };
      yield { name: 'closed', file: false };
    },
    stat(path) {
      stats.push(path);
      return true;
    },
    isLink: (path) => path.endsWith('link.tsx'),
    realpath: (path) => (path.endsWith('link.tsx') ? '/elsewhere/file.tsx' : path),
  };
  const lookup = createFileLookup(io);
  assert.equal(lookup.isFile('/app/Plain.tsx'), true);
  assert.equal(lookup.isFile('/app/other.tsx'), false);
  assert.deepEqual(stats, []);
  assert.equal(lookup.isFile('/app/link.tsx'), true);
  assert.equal(lookup.isFile('/app/plain.tsx'), true);
  assert.equal(lookup.isFile('/app/closed/Any.tsx'), true);
  assert.deepEqual(stats, ['/app/link.tsx', '/app/plain.tsx', '/app/closed/Any.tsx']);
  assert.equal(lookup.realpath('/app/link.tsx'), '/elsewhere/file.tsx');
});

// The folder for temporary files of a Windows user with a long name is such a path.
test('a short Windows name gives the long one, once for a folder', () => {
  const asked: string[] = [];
  const lookup = createFileLookup({
    list: () => [],
    stat: () => true,
    isLink: () => false,
    realpath(path) {
      asked.push(path);
      return path.replace('RUNNER~1', 'runneradmin');
    },
  });
  for (const file of ['a.ts', 'b.ts'])
    assert.equal(lookup.realpath(resolve('/users/RUNNER~1/app', file)), resolve('/users/runneradmin/app', file));
  assert.deepEqual(
    asked.filter((path) => path.includes('~')),
    [resolve('/users/RUNNER~1')],
  );
});

test('a folder is listed once and a file is asked for its link once, however many names are tried', (t) => {
  const root = folder(t);
  mkdirSync(join(root, 'src'));
  for (let i = 0; i < 20; i++) writeFileSync(join(root, `src/File${i}.tsx`), '');
  const { asked, io } = counted();
  const lookup = createFileLookup(io);
  for (let i = 0; i < 20; i++)
    for (const name of [`File${i}.web.tsx`, `File${i}.web.ts`, `File${i}.tsx`, `File${i}.ts`])
      assert.equal(lookup.isFile(join(root, 'src', name)), name === `File${i}.tsx`);
  assert.deepEqual(asked, { list: 1, stat: 0, isLink: 0, realpath: 0 });
  lookup.realpath(join(root, 'src/File0.tsx'));
  const first = asked.isLink;
  for (let i = 1; i < 20; i++) lookup.realpath(join(root, `src/File${i}.tsx`));
  assert.equal(asked.isLink - first, 19);
});

test('forget() sees files, folders and links that came, went or changed', (t) => {
  const root = folder(t);
  for (const dir of ['a', 'b']) {
    mkdirSync(join(root, dir));
    writeFileSync(join(root, dir, 'File.ts'), '');
  }
  symlinkSync(join(root, 'a'), join(root, 'link'), 'junction');
  const lookup = createFileLookup();
  const paths = ['a/File.ts', 'a/New.ts', 'late/index.ts', 'link/File.ts', 'b/File.ts'].map((p) => join(root, p));
  const check = () => {
    for (const path of paths) {
      assert.equal(lookup.isFile(path), onDisk(path), path);
      assert.equal(realBy(lookup, path), realOnDisk(path), path);
    }
  };
  check();
  writeFileSync(join(root, 'a/New.ts'), '');
  mkdirSync(join(root, 'late'));
  writeFileSync(join(root, 'late/index.ts'), '');
  rmSync(join(root, 'link'), { recursive: true });
  symlinkSync(join(root, 'b'), join(root, 'link'), 'junction');
  lookup.forget();
  check();
  rmSync(join(root, 'late'), { recursive: true });
  rmSync(join(root, 'b'), { recursive: true });
  lookup.forget();
  check();
});
