// web-build.ts on the real checkout: `bake build`, the record files and the lock between processes.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { load as loadCatalog } from '../../../../examples/brownfield-catalog.ts';
import { tryWindowsHost } from '../../control/windows-host.ts';
import { waitForWindowsHost } from '../../control/windows-policy.ts';
import { catalogExamples, sourceRoots } from '../../prepare/plan.ts';
import { sourceDisk, sourceState } from '../source-digest.ts';
import type { WebBuildDeps, WebBuildRecord } from './web-build.ts';

const LOCK_TIMEOUT_MS = 10 * 60_000;

/** The digest of every file under `dir`, or null when it has no index.html. */
export function pageDigest(dir: string): string | null {
  if (!existsSync(join(dir, 'index.html'))) return null;
  const hash = createHash('sha256');
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  for (const file of files)
    hash
      .update(file.slice(dir.length + 1).replaceAll('\\', '/'))
      .update('\0')
      .update(createHash('sha256').update(readFileSync(file)).digest());
  return hash.digest('hex');
}

export function readRecord(file: string): WebBuildRecord | null {
  try {
    const { commit, sources, output } = JSON.parse(readFileSync(file, 'utf8'));
    return [commit, sources, output].every((value) => typeof value === 'string' && value)
      ? { commit, sources, output }
      : null;
  } catch {
    return null;
  }
}

/** The lock file `file`, held by one process at a time. One left by a process that is gone is taken over. */
export function lockFile(file: string, what: string, log: (line: string) => void, pollMs = 250): Promise<() => void> {
  return waitForWindowsHost({
    tryLock: () => tryWindowsHost(file),
    wait: (ms) => delay(ms),
    announce: () => log(`${what}: another test process is at it, waiting`),
    formatTimeout: (ms) => `${what}: another process held ${file} for ${Math.round(ms / 1000)} s`,
    timeoutMs: LOCK_TIMEOUT_MS,
    pollMs,
  });
}

export function webBuildOnDisk(repo: string, example: string): WebBuildDeps {
  // Every path whose change can make the page another one.
  const roots = sourceRoots(catalogExamples(loadCatalog().rows));
  const root = join(repo, ...example.split('/'));
  const record = join(repo, 'tests/e2e/.out/visual-parity', `${example.replaceAll('/', '__')}.json`);
  const log = (line: string) => console.error(line);
  const disk = sourceDisk(repo);
  return {
    sources: () => sourceState(roots, disk),
    output: () => pageDigest(join(root, 'dist', 'web')),
    readRecord: () => readRecord(record),
    writeRecord: (value) => {
      mkdirSync(dirname(record), { recursive: true });
      writeFileSync(record, JSON.stringify(value, null, 2) + '\n');
    },
    removeRecord: () => rmSync(record, { force: true }),
    build: async () => {
      await promisify(execFile)(
        process.execPath,
        [join(repo, 'packages', 'cli', 'dist', 'bake.js'), 'build', '--root', root, '--target', 'web'],
        { cwd: repo, env: { ...process.env, NODE_ENV: 'production' }, maxBuffer: 16 * 1024 * 1024 },
      );
    },
    lock: () => lockFile(`${record}.lock`, `Chromium page of ${example}`, log),
    log,
  };
}
