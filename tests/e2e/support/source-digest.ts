// Which sources something was built from, by content. The commit alone does not say it (edits that
// are not committed count too), and neither do file times (a checkout or a copy sets them anew).
// Every file git knows or would add counts with git's own hash of its content, so an edit has the
// same digest before and after its commit, and on Windows with other line endings. The packages'
// built `dist` counts too: git ignores it, and it is what `bake build` runs as.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { packageDistFiles } from '../prepare/inputs.ts';

/** What the workspace gives to every app that is built in it (prepare/plan.ts `sourceRoots` adds the apps). */
export const FRAMEWORK_ROOTS = ['packages', 'registry', 'pnpm-lock.yaml'] as const;

export interface SourceState {
  /** The commit that is checked out. */
  commit: string;
  /** The digest of every source file's path and content. */
  digest: string;
  /** How many files under the roots differ from the index, or are new to git. */
  changed: number;
}

export interface SourceDisk {
  /** git's stdout for `args`, run in the repository. Throws when git fails. */
  git: (args: readonly string[], input?: string) => string;
  kind: (file: string) => 'file' | 'link' | 'missing' | 'other';
  link: (file: string) => string;
  /** The built files of the packages, with repository paths. */
  built: () => readonly string[];
  read: (file: string) => Uint8Array;
}

const names = (text: string) => text.split('\0').filter(Boolean);

/** The state of the files under `roots` (repository paths). Throws when it cannot be told. */
export function sourceState(roots: readonly string[], disk: SourceDisk): SourceState {
  const commit = disk.git(['rev-parse', 'HEAD']).trim();
  const hashes = new Map<string, string>();
  for (const entry of names(disk.git(['ls-files', '-s', '-z', '--', ...roots]))) {
    const tab = entry.indexOf('\t');
    hashes.set(entry.slice(tab + 1), entry.slice(0, tab).split(' ')[1]!);
  }
  if (!hashes.size) throw new Error(`git lists no source file under ${roots.join(', ')}`);
  // Also files that only have another time than the index knows: hashing tells them apart.
  const changed = new Set([
    ...names(disk.git(['diff-files', '--name-only', '-z', '--', ...roots])),
    ...names(disk.git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...roots])),
  ]);
  const before = new Map(hashes);
  const files: string[] = [];
  for (const file of changed) {
    const kind = disk.kind(file);
    if (kind === 'file') files.push(file);
    else if (kind === 'missing') hashes.delete(file);
    else if (kind === 'link') hashes.set(file, disk.git(['hash-object', '--stdin'], disk.link(file)).trim());
    else throw new Error(`${file} is neither a file nor a link: its content cannot be compared`);
  }
  if (files.length) {
    const found = disk
      .git(['hash-object', '--stdin-paths'], files.join('\n') + '\n')
      .trim()
      .split('\n');
    if (found.length !== files.length) throw new Error('git did not hash every changed source file');
    files.forEach((file, i) => hashes.set(file, found[i]!));
  }
  const edited = [...changed].filter((file) => hashes.get(file) !== before.get(file)).length;
  for (const file of disk.built()) hashes.set(file, createHash('sha256').update(disk.read(file)).digest('hex'));
  const digest = createHash('sha256');
  for (const file of [...hashes.keys()].sort()) digest.update(file).update('\0').update(hashes.get(file)!).update('\n');
  return { commit, digest: digest.digest('hex'), changed: edited };
}

/** The real disk and git of the checkout `repo`. */
export function sourceDisk(repo: string): SourceDisk {
  return {
    git: (args, input) =>
      execFileSync('git', ['-C', repo, ...args], {
        encoding: 'utf8',
        input: input ?? '',
        maxBuffer: 256 << 20,
        stdio: ['pipe', 'pipe', 'ignore'],
      }),
    kind: (file) => {
      const stat = lstatSync(join(repo, file), { throwIfNoEntry: false });
      if (!stat) return 'missing';
      return stat.isSymbolicLink() ? 'link' : stat.isFile() ? 'file' : 'other';
    },
    link: (file) => readlinkSync(join(repo, file)),
    built: () => packageDistFiles(repo),
    read: (file) => readFileSync(join(repo, file)),
  };
}
