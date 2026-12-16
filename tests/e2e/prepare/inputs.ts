// What the reuse rule of plan.ts (`staleReason`) is told about the disk: the input files of the
// bundles (git's list of the source roots, plus the packages' built `dist`, which git ignores)
// and prepare's stamps.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { InputState, Stamp } from './plan.ts';

export function mtimeMs(file: string): number | null {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
}

/** The files git knows or would add under `roots` (tracked, and untracked ones it does not ignore). */
export function gitFiles(repo: string, roots: readonly string[]): string[] | null {
  try {
    return execFileSync(
      'git',
      ['-C', repo, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...roots],
      { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .split('\0')
      .filter(Boolean);
  } catch {
    return null;
  }
}

/** Every file under packages/<name>/dist: what the CLI and the packages built from source run as. */
export function packageDistFiles(repo: string): string[] {
  const files: string[] = [];
  let packages: string[];
  try {
    packages = readdirSync(join(repo, 'packages'));
  } catch {
    return files;
  }
  for (const name of packages) {
    const dist = join(repo, 'packages', name, 'dist');
    let entries;
    try {
      entries = readdirSync(dist, { recursive: true, withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries)
      if (entry.isFile())
        files.push(
          join(entry.parentPath, entry.name)
            .slice(repo.length + 1)
            .replaceAll('\\', '/'),
        );
  }
  return files;
}

/** The state of a file list: a digest of the paths that exist and the newest of their times. */
export function inputState(files: readonly string[], time: (file: string) => number | null): InputState {
  const hash = createHash('sha1');
  let newestMs = 0;
  let newestPath = '';
  // A file git lists but the disk does not have was deleted: it leaves the digest, which reports it.
  for (const file of [...new Set(files)].sort()) {
    const ms = time(file);
    if (ms === null) continue;
    hash.update(file).update('\n');
    if (ms > newestMs) [newestMs, newestPath] = [ms, file];
  }
  return { digest: hash.digest('hex'), newestMs, newestPath };
}

/** The inputs of every bundle, or null when they cannot be listed (not a git checkout): build then. */
export function snapshotInputs(repo: string, roots: readonly string[]): InputState | null {
  const tracked = gitFiles(repo, roots);
  if (!tracked?.length) return null;
  return inputState([...tracked, ...packageDistFiles(repo)], (file) => mtimeMs(join(repo, file)));
}

export function readStamp(file: string): Stamp | null {
  try {
    const stamp = JSON.parse(readFileSync(file, 'utf8'));
    const valid =
      typeof stamp?.command === 'string' &&
      typeof stamp.inputs === 'string' &&
      Number.isFinite(stamp.startedAt) &&
      Number.isFinite(stamp.finishedAt);
    return valid ? stamp : null;
  } catch {
    return null;
  }
}

export function writeStamp(file: string, stamp: Stamp): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(stamp, null, 2) + '\n');
}
