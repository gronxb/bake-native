import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { sourceDisk, sourceState } from './source-digest.ts';

const ROOTS = ['packages', 'examples/app', 'lock.yaml'];

function checkout() {
  const repo = mkdtempSync(join(tmpdir(), 'source-digest-'));
  onTestFinished(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  const commit = () => {
    git('add', '-A');
    git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'c');
  };
  git('init', '-q');
  write('.gitignore', 'dist/\n');
  write('packages/core/src/index.ts', 'one');
  write('packages/cli/dist/bake.js', 'built one');
  write('examples/app/src/App.tsx', 'app');
  write('lock.yaml', 'lock');
  write('docs/page.md', 'page');
  commit();
  return {
    repo,
    write,
    commit,
    remove: (file: string) => rmSync(join(repo, file)),
    now: () => sourceState(ROOTS, sourceDisk(repo)),
  };
}

test('the same files have the same digest, whatever their times', () => {
  const c = checkout();
  const before = c.now();
  expect(before.commit).toMatch(/^[0-9a-f]{40}$/);
  utimesSync(join(c.repo, 'packages/core/src/index.ts'), 1, 1);
  expect(c.now()).toEqual({ ...before, changed: 0 });
});

test.each<[string, (c: ReturnType<typeof checkout>) => void]>([
  ['an edit that is not committed', (c) => c.write('packages/core/src/index.ts', 'two')],
  [
    'an edit with the time of the old file',
    (c) => {
      c.write('examples/app/src/App.tsx', 'apq');
      utimesSync(join(c.repo, 'examples/app/src/App.tsx'), 1, 1);
    },
  ],
  ['a new file git does not know', (c) => c.write('examples/app/src/New.tsx', 'new')],
  ['a file that is gone', (c) => c.remove('examples/app/src/App.tsx')],
  ['another lockfile', (c) => c.write('lock.yaml', 'lock 2')],
  ['a package built again from other code', (c) => c.write('packages/cli/dist/bake.js', 'built two')],
])('%s changes the digest', (_, change) => {
  const c = checkout();
  const before = c.now().digest;
  change(c);
  expect(c.now().digest).not.toBe(before);
});

test('an edit has one digest before and after its commit, and a commit elsewhere changes none', () => {
  const c = checkout();
  c.write('packages/core/src/index.ts', 'two');
  c.write('packages/core/src/new.ts', 'new');
  const edited = c.now();
  expect(edited.changed).toBe(2);
  c.commit();
  const committed = c.now();
  expect(committed).toMatchObject({ digest: edited.digest, changed: 0 });
  expect(committed.commit).not.toBe(edited.commit);
  c.write('docs/page.md', 'page 2');
  c.commit();
  expect(c.now().digest).toBe(edited.digest);
});

test('a folder that is no checkout has no state', () => {
  const dir = mkdtempSync(join(tmpdir(), 'source-digest-none-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  expect(() => sourceState(ROOTS, sourceDisk(dir))).toThrow();
});
