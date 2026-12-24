import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { lockFile, pageDigest, readRecord, webBuildOnDisk } from './web-build-disk.ts';
import { ensureWebPage, type WebBuildDeps, type WebBuildRecord } from './web-build.ts';

/** A checkout in memory. `process()` is one test process: they share the page, its record and its lock. */
function checkout() {
  const disk = { commit: 'a'.repeat(40), source: 'v1', changed: 0, page: null as string | null };
  const lines: string[] = [];
  let record: WebBuildRecord | null = null;
  let builds = 0;
  let building = 0;
  let last = Promise.resolve();
  const process = (during: () => void = () => {}): WebBuildDeps => ({
    sources: () => ({ commit: disk.commit, digest: disk.source, changed: disk.changed }),
    output: () => disk.page,
    readRecord: () => record,
    writeRecord: (value) => void (record = value),
    removeRecord: () => void (record = null),
    build: async () => {
      expect(++building).toBe(1);
      builds++;
      const source = disk.source;
      await Promise.resolve();
      during();
      disk.page = `page of ${source}`;
      building--;
    },
    lock: async () => {
      const before = last;
      let release!: () => void;
      last = new Promise((done) => (release = done));
      await before;
      return release;
    },
    log: (line) => lines.push(line),
  });
  return { disk, lines, process, builds: () => builds, record: () => record };
}

test('the same sources are built once', async () => {
  const c = checkout();
  const first = await ensureWebPage('examples/app', c.process());
  expect(await ensureWebPage('examples/app', c.process())).toEqual(first);
  expect(c.builds()).toBe(1);
  expect(c.lines).toEqual([
    'Chromium page of examples/app: building it from commit aaaaaaaaa (there is none)',
    'Chromium page of examples/app: the one on the disk, built from commit aaaaaaaaa',
  ]);
});

test('two processes that ask at the same time build it once', async () => {
  const c = checkout();
  const [a, b] = await Promise.all([ensureWebPage('app', c.process()), ensureWebPage('app', c.process())]);
  expect(a).toEqual(b);
  expect(c.builds()).toBe(1);
});

test.each<[string, (c: ReturnType<typeof checkout>) => void, string]>([
  ['another commit', (c) => (c.disk.commit = 'b'.repeat(40)), 'the one on the disk is from commit aaaaaaaaa'],
  [
    'an edit that is not committed',
    (c) => Object.assign(c.disk, { source: 'v2', changed: 1 }),
    'the sources changed since',
  ],
  ['a page something else wrote', (c) => (c.disk.page = 'other'), 'something else wrote the one on the disk'],
  ['a page that is gone', (c) => (c.disk.page = null), 'there is none'],
])('%s: built again, and the run says why', async (_, change, reason) => {
  const c = checkout();
  await ensureWebPage('app', c.process());
  change(c);
  await ensureWebPage('app', c.process());
  expect(c.builds()).toBe(2);
  expect(c.disk.page).toBe(`page of ${c.disk.source}`);
  expect(c.lines.at(-1)).toContain(`(${reason})`);
});

test('a page without a record is built again: it may be from any commit', async () => {
  const c = checkout();
  c.disk.page = 'old';
  await ensureWebPage('app', c.process());
  expect(c.builds()).toBe(1);
  expect(c.lines[0]).toContain('nothing says what the one on the disk was built from');
});

test('sources that change during the build stop the run, and the next one builds again', async () => {
  const c = checkout();
  const edit = () => void (c.disk.source = 'v2');
  await expect(ensureWebPage('app', c.process(edit))).rejects.toThrow('changed while');
  expect(c.record()).toBeNull();
  await ensureWebPage('app', c.process());
  expect(c.builds()).toBe(2);
  expect(c.disk.page).toBe('page of v2');
});

test('a failed build stops the run, leaves no record and frees the page', async () => {
  const c = checkout();
  await ensureWebPage('app', c.process());
  c.disk.source = 'v2';
  const failing = { ...c.process(), build: () => Promise.reject(new Error('no build')) };
  await expect(ensureWebPage('app', failing)).rejects.toThrow('no build');
  expect(c.record()).toBeNull();
  await ensureWebPage('app', c.process());
  expect(c.disk.page).toBe('page of v2');
});

const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'web-build-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the digest of a page covers each of its files, and a folder without index.html is no page', () => {
  const dir = folder();
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/app.js'), 'one');
  expect(pageDigest(dir)).toBeNull();
  writeFileSync(join(dir, 'index.html'), 'page');
  const before = pageDigest(dir);
  expect(pageDigest(dir)).toBe(before);
  writeFileSync(join(dir, 'assets/app.js'), 'two');
  expect(pageDigest(dir)).not.toBe(before);
});

test('a missing, broken or incomplete record is none', () => {
  const file = join(folder(), 'record.json');
  expect(readRecord(file)).toBeNull();
  for (const text of ['{', '{"commit":"a","sources":"b"}', '{"commit":"a","sources":"b","output":""}']) {
    writeFileSync(file, text);
    expect(readRecord(file)).toBeNull();
  }
});

test('the lock file lets one in at a time, and one of a process that is gone holds nobody up', async () => {
  const file = join(folder(), 'page.lock');
  // A pid no system gives out.
  writeFileSync(file, JSON.stringify({ pid: 2 ** 30, token: 't', cwd: '/', since: 'then' }));
  const lines: string[] = [];
  const lock = () => lockFile(file, 'page', (line) => lines.push(line), 5);
  const release = await lock();
  let second = false;
  const waiting = lock().then((free) => ((second = true), free));
  await new Promise((done) => setTimeout(done, 30));
  expect(second).toBe(false);
  release();
  (await waiting)();
  expect(second).toBe(true);
  expect(lines).toHaveLength(1);
});

test('a changed file of the app, the packages, the registry or the lockfile makes the page build again', async () => {
  const repo = folder();
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { stdio: 'ignore' });
  const sources = ['examples/app/src/App.tsrx', 'packages/core/src/index.ts', 'registry/index.json', 'pnpm-lock.yaml'];
  for (const file of [...sources, 'docs/page.md']) write(file, 'one');
  write('.gitignore', 'dist/\n');
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c');
  let builds = 0;
  // All of it is real, also the list of what counts as a source; only `bake build` is not.
  const page = () =>
    ensureWebPage('examples/app', {
      ...webBuildOnDisk(repo, 'examples/app'),
      build: async () => write('examples/app/dist/web/index.html', `page ${++builds}`),
      log: () => {},
    });
  await page();
  await page();
  expect(builds).toBe(1);
  for (const [i, file] of [...sources, 'packages/cli/dist/bake.js'].entries()) {
    write(file, 'two');
    await page();
    expect([file, builds]).toEqual([file, i + 2]);
  }
  const before = builds;
  write('docs/page.md', 'two');
  await page();
  expect(builds).toBe(before);
});
