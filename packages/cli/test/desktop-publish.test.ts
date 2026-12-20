import assert from 'node:assert/strict';
import { join, sep } from 'node:path';
import { test } from 'vitest';
import { commitDesktopPublish, planDesktopPublish, type PublishFs } from '../src/desktop-publish.ts';

const work = join('/out', 'standalone', '.desktop-x');
const dest = join('/out', 'standalone');

/** In-memory tree: a path is a file (string) or a directory (`dir:` marker); renames never overwrite. */
function memoryFs(entries: Record<string, string>, failAt = -1): PublishFs & { tree: Map<string, string>; renames: number } {
  const tree = new Map(Object.entries(entries));
  const fs = {
    tree,
    renames: 0,
    exists: (p: string) => tree.has(p),
    mkdir: (p: string) => void tree.set(p, 'dir:'),
    rename(from: string, to: string) {
      if (fs.renames++ === failAt) throw Object.assign(new Error(`injected failure ${from} -> ${to}`), { code: 'EIO' });
      if (!tree.has(from)) throw Object.assign(new Error(`ENOENT ${from}`), { code: 'ENOENT' });
      if (tree.has(to)) {
        // POSIX: a directory can't replace a file and vice versa; don't let the model silently overwrite either way.
        throw Object.assign(new Error(`ENOTDIR/EEXIST rename ${from} -> ${to}`), { code: 'ENOTDIR' });
      }
      for (const [key, value] of [...tree]) {
        if (key === from || key.startsWith(`${from}${sep}`)) {
          tree.delete(key);
          tree.set(to + key.slice(from.length), value);
        }
      }
    },
  };
  return fs;
}

const leaves = ['App_1.0.0_aarch64.dmg', 'App.app', 'latest-mac.json'];
const previousRelease = {
  [join(dest, 'App_1.0.0_aarch64.dmg')]: 'old-dmg',
  [join(dest, 'App.app')]: 'dir:',
  [join(dest, 'App.app/Contents/Info.plist')]: 'old-plist',
  [join(dest, 'latest-mac.json')]: 'old-feed',
};
const staged = {
  [work]: 'dir:',
  [join(work, 'App_1.0.0_aarch64.dmg')]: 'new-dmg',
  [join(work, 'App.app')]: 'dir:',
  [join(work, 'App.app/Contents/Info.plist')]: 'new-plist',
  [join(work, 'latest-mac.json')]: 'new-feed',
};
const destView = (tree: Map<string, string>) =>
  Object.fromEntries([...tree].filter(([key]) => key.startsWith(`${dest}${sep}`) && !key.startsWith(`${work}`)).sort());

test('planDesktopPublish gives every artifact its own backup path, so a file and a directory never collide', () => {
  const moves = planDesktopPublish(work, dest, leaves);
  assert.deepEqual(
    moves.map((m) => m.output),
    leaves.map((leaf) => join(dest, leaf)),
  );
  assert.equal(new Set(moves.map((m) => m.backup)).size, leaves.length);
  for (const m of moves) assert.ok(m.backup.startsWith(`${work}${sep}`) && !leaves.includes(m.backup.slice(work.length + 1)));
});

test('planDesktopPublish rejects duplicate or nested leaves', () => {
  assert.throws(() => planDesktopPublish(work, dest, ['a.dmg', 'a.dmg']), /more than once/);
  assert.throws(() => planDesktopPublish(work, dest, ['../a.dmg']), /plain file name/);
  assert.throws(() => planDesktopPublish(work, dest, ['x/a.dmg']), /plain file name/);
  assert.throws(() => planDesktopPublish(work, dest, ['']), /plain file name/);
});

test('commitDesktopPublish replaces a previous dmg + .app + feed together (re-package)', () => {
  const fs = memoryFs({ ...previousRelease, ...staged });
  const published = commitDesktopPublish(planDesktopPublish(work, dest, leaves), fs);
  assert.deepEqual(
    published,
    leaves.map((leaf) => join(dest, leaf)),
  );
  assert.deepEqual(destView(fs.tree), {
    [join(dest, 'App.app')]: 'dir:',
    [join(dest, 'App.app/Contents/Info.plist')]: 'new-plist',
    [join(dest, 'App_1.0.0_aarch64.dmg')]: 'new-dmg',
    [join(dest, 'latest-mac.json')]: 'new-feed',
  });
});

test('commitDesktopPublish publishes into an empty destination', () => {
  const fs = memoryFs({ ...staged });
  commitDesktopPublish(planDesktopPublish(work, dest, leaves), fs);
  assert.equal(fs.tree.get(join(dest, 'latest-mac.json')), 'new-feed');
});

test('commitDesktopPublish leaves the previous release untouched when any rename fails', () => {
  const before = destView(memoryFs({ ...previousRelease, ...staged }).tree);
  const moves = planDesktopPublish(work, dest, leaves);
  // Every rename the commit makes: 3 backups + 3 installs.
  for (let failAt = 0; failAt < 6; failAt++) {
    const fs = memoryFs({ ...previousRelease, ...staged }, failAt);
    assert.throws(() => commitDesktopPublish(moves, fs), /injected failure/, `failAt=${failAt}`);
    assert.deepEqual(destView(fs.tree), before, `dest changed after a failure at rename #${failAt}`);
    // The staged artifacts are back in work too.
    assert.equal(fs.tree.get(join(work, 'latest-mac.json')), 'new-feed', `failAt=${failAt}`);
  }
});

test('commitDesktopPublish refuses to start when a staged artifact is missing', () => {
  const { [join(work, 'latest-mac.json')]: _feed, ...partial } = staged;
  const fs = memoryFs({ ...previousRelease, ...partial });
  assert.throws(() => commitDesktopPublish(planDesktopPublish(work, dest, leaves), fs), /latest-mac\.json/);
  assert.equal(fs.renames, 0);
});

test('commitDesktopPublish re-publishes the Windows set (installers, windows/ directory, feed) all or nothing', () => {
  const winLeaves = ['App_1.0.0_x64-setup.exe', 'App_1.0.0_x64.msix', 'windows', 'latest-windows.json'];
  const tree = (root: string, tag: string) => ({
    [join(root, 'App_1.0.0_x64-setup.exe')]: `${tag}-nsis`,
    [join(root, 'App_1.0.0_x64.msix')]: `${tag}-msix`,
    [join(root, 'windows')]: 'dir:',
    [join(root, 'windows/App.exe')]: `${tag}-exe`,
    [join(root, 'latest-windows.json')]: `${tag}-feed`,
  });
  const moves = planDesktopPublish(work, dest, winLeaves);
  const ok = memoryFs({ ...tree(dest, 'old'), [work]: 'dir:', ...tree(work, 'new') });
  commitDesktopPublish(moves, ok);
  assert.deepEqual(destView(ok.tree), tree(dest, 'new'));
  const before = tree(dest, 'old');
  for (let failAt = 0; failAt < 8; failAt++) {
    const fs = memoryFs({ ...before, [work]: 'dir:', ...tree(work, 'new') }, failAt);
    assert.throws(() => commitDesktopPublish(moves, fs), /injected failure/, `failAt=${failAt}`);
    assert.deepEqual(destView(fs.tree), Object.fromEntries(Object.entries(before).sort()), `failAt=${failAt}`);
  }
});
