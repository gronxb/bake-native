import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { test } from 'vitest';
import {
  HOST_APP_ID,
  type StageContext,
  type StageDisk,
  type TreeEntry,
  checkoutKey,
  desktopStage,
  protectedPlace,
  stageBundle,
  stagedBundleDir,
  treeDigest,
} from './desktop-stage.ts';
import { DESKTOP_APP } from '../prepare/desktop-host.ts';

const mac = (repo: string, env: StageContext['env'] = {}): StageContext => ({
  repo,
  home: '/Users/dev',
  hostOs: 'darwin',
  env,
  path: posix,
});

test('the stage is the cache directory of the app prepare builds', () => {
  assert.equal(HOST_APP_ID, DESKTOP_APP.id);
});

test('macOS protects volumes under /Volumes and the personal folders of a home directory', () => {
  const at = (dir: string) => protectedPlace(dir, { home: '/Users/dev', path: posix });
  assert.equal(at('/Volumes/SSD/work/bake-native'), 'a volume under /Volumes');
  assert.equal(at('/Users/dev/Desktop/bake-native'), 'the Desktop folder');
  assert.equal(at('/Users/dev/Documents/code/bake-native'), 'the Documents folder');
  assert.equal(at('/Users/dev/Downloads/bake-native'), 'the Downloads folder');
  assert.equal(at('/Users/dev/Library/Mobile Documents/com~apple~CloudDocs/bake-native'), 'iCloud Drive');
  assert.equal(at('/Users/dev/Library/CloudStorage/Dropbox/bake-native'), 'a cloud storage folder');
  // The file system ignores case.
  assert.equal(at('/users/DEV/documents/bake-native'), 'the Documents folder');
});

test('a checkout anywhere else is read in place', () => {
  const at = (dir: string) => protectedPlace(dir, { home: '/Users/dev', path: posix });
  for (const dir of [
    '/Users/dev/code/bake-native',
    '/Users/dev/Documents-old/bake-native',
    '/Users/other/Documents/bake-native',
    '/Users/runner/work/bake-native/bake-native',
    '/Volumes',
    '/opt/src/bake-native',
  ])
    assert.equal(at(dir), null, dir);
});

test('a protected checkout on a Mac stages its macOS launches in the host app cache', () => {
  const repo = '/Volumes/SSD/work/bake-native';
  const stage = desktopStage('macos', mac(repo));
  assert.equal(stage, `/Users/dev/Library/Caches/${HOST_APP_ID}/${checkoutKey(repo, posix)}`);
  assert.match(checkoutKey(repo, posix), /^bake-native-[0-9a-f]{8}$/);
});

test('two checkouts of one name have stage directories of their own', () => {
  assert.notEqual(checkoutKey('/Volumes/A/bake-native', posix), checkoutKey('/Volumes/B/bake-native', posix));
  assert.equal(checkoutKey('/Volumes/A/bake-native', posix), checkoutKey('/Volumes/A/bake-native', posix));
  assert.match(checkoutKey('/Volumes/A/my checkout (2)', posix), /^my-checkout-2--[0-9a-f]{8}$/);
});

test('nothing is staged where no app has to ask, on another platform, or off a Mac', () => {
  assert.equal(desktopStage('macos', mac('/Users/dev/code/bake-native')), null);
  assert.equal(desktopStage('windows', mac('/Volumes/SSD/bake-native')), null);
  assert.equal(desktopStage('web', mac('/Volumes/SSD/bake-native')), null);
  // The config builds the macOS target on Windows too: its launch file stays in the checkout.
  assert.equal(
    desktopStage('macos', {
      repo: 'D:\\Volumes\\bake-native',
      home: 'C:\\Users\\dev',
      hostOs: 'win32',
      env: {},
      path: win32,
    }),
    null,
  );
  assert.equal(desktopStage('macos', { ...mac('/Volumes/SSD/bake-native'), hostOs: 'linux' }), null);
});

test('$BAKE_E2E_DESKTOP_STAGE names the stage directory on any Mac', () => {
  assert.equal(
    desktopStage('macos', mac('/Users/dev/code/bake-native', { BAKE_E2E_DESKTOP_STAGE: '/Users/dev/stage' })),
    '/Users/dev/stage',
  );
  assert.equal(
    desktopStage('macos', mac('/Users/dev/code/bake-native', { BAKE_E2E_DESKTOP_STAGE: 'tests/e2e/.out/stage' })),
    '/Users/dev/code/bake-native/tests/e2e/.out/stage',
  );
  assert.equal(desktopStage('macos', mac('/Users/dev/code/bake-native', { BAKE_E2E_DESKTOP_STAGE: '  ' })), null);
  assert.equal(desktopStage('windows', mac('/Users/dev/code/x', { BAKE_E2E_DESKTOP_STAGE: '/stage' })), null);
});

test('each example has one staged bundle directory', () => {
  assert.equal(stagedBundleDir('/stage', 'examples/router/react', posix), '/stage/bundles/examples__router__react');
  assert.equal(stagedBundleDir('/stage', 'examples\\app', posix), '/stage/bundles/examples__app');
  assert.notEqual(
    stagedBundleDir('/stage', 'examples/router', posix),
    stagedBundleDir('/stage', 'examples/router/react', posix),
  );
});

test('the digest of a bundle follows its files, not the order they are listed in', () => {
  const a: TreeEntry = { file: 'app.hbc', size: 10, mtimeMs: 1000.4 };
  const b: TreeEntry = { file: 'chunks/a.hbc', size: 20, mtimeMs: 2000 };
  assert.equal(treeDigest([a, b]), treeDigest([b, a]));
  assert.equal(treeDigest([a, b]), treeDigest([{ ...a, mtimeMs: 1000.9 }, b]));
  assert.notEqual(treeDigest([a, b]), treeDigest([a]));
  assert.notEqual(treeDigest([a, b]), treeDigest([{ ...a, size: 11 }, b]));
  assert.notEqual(treeDigest([a, b]), treeDigest([{ ...a, mtimeMs: 3000 }, b]));
  assert.notEqual(treeDigest([a, b]), treeDigest([{ ...a, file: 'app.js' }, b]));
});

function fakeDisk(built: TreeEntry[] | null) {
  const files = new Map<string, string>();
  const dirs = new Set<string>();
  const calls: string[] = [];
  const disk: StageDisk = {
    list: () => built,
    read: (file) => files.get(file) ?? null,
    write: (file, text) => {
      calls.push(`write ${file}`);
      files.set(file, text);
    },
    remove: (path) => {
      calls.push(`remove ${path}`);
      files.delete(path);
      dirs.delete(path);
    },
    copy: (from, to) => {
      calls.push(`copy ${from} -> ${to}`);
      dirs.add(to);
    },
    exists: (path) => dirs.has(path),
  };
  return { disk, calls, files, dirs };
}

test('a bundle is copied once and kept until its build changes', () => {
  const entries: TreeEntry[] = [{ file: 'app.hbc', size: 10, mtimeMs: 1 }];
  const { disk, calls } = fakeDisk(entries);
  assert.equal(
    stageBundle('/repo/examples/app/dist/mac', '/stage/bundles/examples__app', disk),
    '/stage/bundles/examples__app',
  );
  assert.deepEqual(calls, [
    'remove /stage/bundles/examples__app.digest',
    'remove /stage/bundles/examples__app',
    'copy /repo/examples/app/dist/mac -> /stage/bundles/examples__app',
    'write /stage/bundles/examples__app.digest',
  ]);

  calls.length = 0;
  stageBundle('/repo/examples/app/dist/mac', '/stage/bundles/examples__app', disk);
  assert.equal(calls.length, 0, 'the same build is not copied again');

  entries[0] = { file: 'app.hbc', size: 12, mtimeMs: 2 };
  stageBundle('/repo/examples/app/dist/mac', '/stage/bundles/examples__app', disk);
  assert.equal(calls.filter((call) => call.startsWith('copy ')).length, 1, 'a new build is copied');
});

test('a copy that is gone, or was cut short, is made again', () => {
  const { disk, calls, dirs, files } = fakeDisk([{ file: 'app.hbc', size: 10, mtimeMs: 1 }]);
  stageBundle('/built', '/stage/b', disk);
  dirs.delete('/stage/b');
  calls.length = 0;
  stageBundle('/built', '/stage/b', disk);
  assert.equal(calls.filter((call) => call.startsWith('copy ')).length, 1);

  // No digest beside the directory: the copy never finished.
  files.delete('/stage/b.digest');
  calls.length = 0;
  stageBundle('/built', '/stage/b', disk);
  assert.equal(calls.filter((call) => call.startsWith('copy ')).length, 1);
});

test('a bundle that was never built says how to build it', () => {
  for (const built of [null, []])
    assert.throws(
      () => stageBundle('/repo/examples/app/dist/mac', '/stage/b', fakeDisk(built).disk),
      /no bundle at \/repo\/examples\/app\/dist\/mac: build it with node tests\/e2e\/prepare\.ts macos/,
    );
});

test('on a real disk the staged directory is the built one, file for file', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-desktop-stage-'));
  try {
    const built = join(root, 'dist', 'mac');
    const staged = join(root, 'stage', 'bundles', 'examples__app');
    mkdirSync(join(built, 'chunks'), { recursive: true });
    writeFileSync(join(built, 'app.hbc'), 'one');
    writeFileSync(join(built, 'chunks', 'a.hbc'), 'chunk');

    stageBundle(built, staged);
    assert.equal(readFileSync(join(staged, 'app.hbc'), 'utf8'), 'one');
    assert.equal(readFileSync(join(staged, 'chunks', 'a.hbc'), 'utf8'), 'chunk');

    // Kept while the build is the same: a file put in the copy stays.
    writeFileSync(join(staged, 'marker'), 'kept');
    stageBundle(built, staged);
    assert.equal(readFileSync(join(staged, 'marker'), 'utf8'), 'kept');

    // A rebuild replaces the copy whole: the file the build no longer writes is gone.
    rmSync(join(built, 'chunks'), { recursive: true });
    writeFileSync(join(built, 'app.hbc'), 'two!');
    utimesSync(join(built, 'app.hbc'), new Date(), new Date(Date.now() + 5000));
    stageBundle(built, staged);
    assert.equal(readFileSync(join(staged, 'app.hbc'), 'utf8'), 'two!');
    assert.throws(() => readFileSync(join(staged, 'chunks', 'a.hbc')));
    assert.throws(() => readFileSync(join(staged, 'marker')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
