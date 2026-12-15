// The pass cache of `pnpm check` (tools/check-cache.ts): what a stage's key depends on, and where
// passes are kept.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import {
  cacheDirs,
  cacheRoot,
  passCacheDir,
  passStore,
  pruneEntries,
  relevantEnv,
  stageKey,
  worktreeFiles,
} from './check-cache.ts';

const files = [
  ['packages/react/src/list.ts', 'a1'],
  ['native/rust/crates/bake-core/src/lib.rs', 'b1'],
  ['docs/content/docs/index.mdx', 'c1'],
  ['pnpm-lock.yaml', 'd1'],
  ['native/uikit/Sources/Root.swift', 'e1'],
] as const;
const key = (id: string, fs: ReadonlyArray<readonly [string, string]> = files, extra: Partial<Parameters<typeof stageKey>[0]> = {}) =>
  stageKey({
    id,
    steps: [{ label: 'x', cmd: 'node', args: ['/repo/a/tools/t.ts'] }],
    inputs: fs,
    toolchain: ['node v24'],
    repo: '/repo/a',
    ...extra,
  });
const edit = (path: string, oid: string) => files.map(([p, o]) => [p, p === path ? oid : o] as const);

test('an edit anywhere in the worktree changes every stage\'s key: areas trigger stages, they do not bound what one reads', () => {
  for (const id of ['react', 'docs', 'rust', 'apple-host'])
    for (const [path] of files) assert.notEqual(key(id, edit(path, 'zz')), key(id), `${id}: ${path}`);
});

test('a new or deleted input changes the key; the order git lists paths in does not', () => {
  assert.notEqual(key('react', [...files, ['packages/react/src/new.ts', 'f1']]), key('react'));
  assert.notEqual(key('react', files.filter(([p]) => p !== 'packages/react/src/list.ts')), key('react'));
  assert.notEqual(key('react', edit('packages/react/src/list.ts', 'deleted')), key('react'));
  assert.equal(key('react', [...files].reverse()), key('react'));
});

test('the steps, the toolchain and the stage change the key; the worktree path does not', () => {
  assert.notEqual(key('react', files, { steps: [{ label: 'x', cmd: 'node', args: ['other.ts'] }] }), key('react'));
  assert.notEqual(key('react', files, { toolchain: ['node v25'] }), key('react'));
  assert.notEqual(key('deps'), key('react'));
  assert.equal(
    key('react', files, { repo: '/repo/b', steps: [{ label: 'x', cmd: 'node', args: ['/repo/b/tools/t.ts'] }] }),
    key('react'),
  );
  assert.notEqual(
    key('react', files, { steps: [{ label: 'x', fn: function headerStamp() {} }] }),
    key('react', files, { steps: [{ label: 'x', fn: function rustApple() {} }] }),
  );
});

test('the environment a stage can read is in the key; scheduling knobs are not', () => {
  const env = relevantEnv({
    BAKE_HEADLESS: '/x',
    CARGO_TARGET_DIR: '/t',
    RUSTFLAGS: '-C x',
    BAKE_CHECK_JOBS: '8',
    BAKE_CHECK_NICE: '0',
    BAKE_CHECK_CACHE: '/c',
    BAKE_RUST_APPLE_CACHE: '/r',
    HOME: '/home',
    PATH: '/bin',
  });
  assert.deepEqual(env, ['BAKE_HEADLESS=/x', 'CARGO_TARGET_DIR=/t', 'RUSTFLAGS=-C x']);
});

test('the cache is off with --no-cache, BAKE_CHECK_CACHE=0 and on CI unless a directory is given', () => {
  assert.equal(passCacheDir({}, true), null);
  assert.equal(passCacheDir({ BAKE_CHECK_CACHE: '0' }), null);
  assert.equal(passCacheDir({ CI: 'true' }), null);
  assert.equal(passCacheDir({ CI: 'true', BAKE_CHECK_CACHE: '/c' }), '/c');
  assert.equal(passCacheDir({ BAKE_CACHE_DIR: '/b' }), join('/b', 'check'));
  assert.equal(cacheRoot({}, 'darwin', '/h'), join('/h', 'Library/Caches/bake-native'));
  assert.equal(cacheRoot({ XDG_CACHE_HOME: '/x' }, 'linux', '/h'), join('/x', 'bake-native'));
  assert.equal(cacheRoot({ LOCALAPPDATA: 'C:/L' }, 'win32', '/h'), join('C:/L', 'bake-native'));
});

test('passes are stored per stage and key and pruned by age', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-cache-'));
  try {
    const s = passStore(dir);
    assert.equal(s.get('react', 'k1'), null);
    s.put('react', 'k1', { at: '2026-01-01T00:00:00Z', worktree: '/w', ms: 1 });
    assert.equal(s.get('react', 'k1')?.worktree, '/w');
    assert.equal(s.get('react', 'k2'), null);
    assert.equal(s.get('deps', 'k1'), null);
    // A record that is not a whole pass of this stage on this key is a miss.
    for (const bad of ['', '{"at":', '{}', '{"stage":"react","key":"k9","status":"ok","at":"x"}', '{"stage":"react","key":"k5","status":"failed","at":"x"}']) {
      writeFileSync(join(dir, 'react', 'k5.json'), bad);
      assert.equal(s.get('react', 'k5'), null, bad);
    }
    const old = new Date(Date.now() - 40 * 86_400_000);
    utimesSync(join(dir, 'react', 'k1.json'), old, old);
    s.put('react', 'k3', { at: '2026-01-01T00:00:00Z', worktree: '/w', ms: 1 });
    s.prune(30);
    assert.equal(s.get('react', 'k1'), null);
    assert.ok(s.get('react', 'k3'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the shared xcframework store keeps the entries used last', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-cache-'));
  try {
    for (const [i, n] of ['a', 'b', 'c'].entries()) {
      mkdirSync(join(dir, n));
      const t = new Date(Date.now() - (3 - i) * 60_000);
      utimesSync(join(dir, n), t, t);
    }
    pruneEntries(dir, 2);
    assert.deepEqual(readdirSync(dir).sort(), ['b', 'c']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('worktree files: the index id of a clean file, the content of an edited or new one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'check-cache-git-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir });
    git('init', '-q');
    writeFileSync(join(dir, 'a.ts'), 'a\n');
    writeFileSync(join(dir, 'b.ts'), 'b\n');
    writeFileSync(join(dir, '.gitignore'), 'ignored.txt\n');
    git('add', '.');
    git('commit', '-qm', 'x');
    const before = new Map(worktreeFiles(dir));
    writeFileSync(join(dir, 'a.ts'), 'a2\n');
    writeFileSync(join(dir, 'c.ts'), 'c\n');
    writeFileSync(join(dir, 'ignored.txt'), 'i\n');
    rmSync(join(dir, 'b.ts'));
    const after = new Map(worktreeFiles(dir));
    assert.notEqual(after.get('a.ts'), before.get('a.ts'));
    assert.equal(after.get('b.ts'), 'deleted');
    assert.ok(after.get('c.ts'), 'an untracked file is an input');
    assert.equal(after.has('ignored.txt'), false, 'an ignored file is not');
    writeFileSync(join(dir, 'a.ts'), 'a\n');
    assert.equal(new Map(worktreeFiles(dir)).get('a.ts'), before.get('a.ts'), 'same content, same id');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('clear:check-cache removes the stage passes and the shared xcframeworks, wherever env puts them', () => {
  assert.deepEqual(cacheDirs({ BAKE_CACHE_DIR: '/b' }), [join('/b', 'check'), join('/b', 'rust-apple')]);
  assert.deepEqual(cacheDirs({ BAKE_CHECK_CACHE: '/c', BAKE_RUST_APPLE_CACHE: '/r' }), ['/c', '/r']);
  assert.deepEqual(cacheDirs({ BAKE_CACHE_DIR: '/b', BAKE_CHECK_CACHE: '0' }), [join('/b', 'check'), join('/b', 'rust-apple')]);
});
