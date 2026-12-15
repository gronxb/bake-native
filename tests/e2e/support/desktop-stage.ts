// Where the macOS desktop host reads a launch from when it may not read the checkout.
//
// macOS asks the person at the Mac before an app reads a place the system protects: a volume
// under /Volumes (external and network disks), Desktop, Documents, Downloads, iCloud Drive. The
// desktop engine starts the host through LaunchServices, so the host is the app that reads, not
// the terminal that started the run. With the checkout in such a place every launch would stop at
// that question (the engine then reports a window it cannot read), and an ad-hoc signed host is
// a new app to the system after each rebuild, so an answer given once does not last.
//
// On such a checkout a launch reads a copy instead: the launch file and the bundle it names are
// staged in the host app's own cache directory, which no app has to ask for. Elsewhere nothing
// is staged and the host reads the checkout in place. $BAKE_E2E_DESKTOP_STAGE names the stage
// directory on any Mac (for a protected place this file does not know).
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import * as nodePath from 'node:path';
import type { PlatformPath } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The bundle id of the macOS host app (tests/e2e/prepare/desktop-host.ts `DESKTOP_APP.id`): its cache directory is its own. */
export const HOST_APP_ID = 'com.bakenative.e2e.desktop';

export interface StageContext {
  /** The repository root, absolute and with symlinks resolved. */
  repo: string;
  home: string;
  /** `process.platform` of the machine that runs the tests. */
  hostOs: string;
  env: Record<string, string | undefined>;
  path: PlatformPath;
}

/** The folders of a home directory macOS protects, and what to call each. */
const PROTECTED_HOME = [
  ['Desktop', 'the Desktop folder'],
  ['Documents', 'the Documents folder'],
  ['Downloads', 'the Downloads folder'],
  ['Library/Mobile Documents', 'iCloud Drive'],
  ['Library/CloudStorage', 'a cloud storage folder'],
] as const;

/** macOS file systems ignore case by default, so a path names a folder whatever its case. */
const inside = (dir: string, parent: string, path: PlatformPath) => {
  const [child, base] = [path.resolve(dir).toLowerCase(), path.resolve(parent).toLowerCase()];
  return child === base || child.startsWith(base + path.sep);
};

/** What macOS protects `dir` as (a phrase for a message), or null when any app may read it unasked. */
export function protectedPlace(dir: string, { home, path }: Pick<StageContext, 'home' | 'path'>): string | null {
  if (inside(dir, '/Volumes', path) && path.resolve(dir).toLowerCase() !== '/volumes') return 'a volume under /Volumes';
  for (const [folder, name] of PROTECTED_HOME) if (inside(dir, path.join(home, folder), path)) return name;
  return null;
}

/** One directory per checkout: its folder name, and a digest of its path so two checkouts of one name stay apart. */
export function checkoutKey(repo: string, path: PlatformPath): string {
  const name = path.basename(repo).replace(/[^A-Za-z0-9._-]+/g, '-') || 'checkout';
  return `${name}-${createHash('sha1').update(repo).digest('hex').slice(0, 8)}`;
}

/**
 * The directory a desktop platform's launches are staged in, or null when the host reads the
 * checkout in place. Only the macOS host is started by another process than the test's own, so
 * only it is ever staged, and only on a Mac (a config loaded elsewhere builds the target too).
 */
export function desktopStage(platform: string, ctx: StageContext = machine()): string | null {
  if (platform !== 'macos' || ctx.hostOs !== 'darwin') return null;
  const named = ctx.env.BAKE_E2E_DESKTOP_STAGE?.trim();
  if (named) return ctx.path.resolve(ctx.repo, named);
  if (!protectedPlace(ctx.repo, ctx)) return null;
  return ctx.path.join(ctx.home, 'Library', 'Caches', HOST_APP_ID, checkoutKey(ctx.repo, ctx.path));
}

/** Where a staged launch finds the bundle of `example` (`examples/router/react`). */
export function stagedBundleDir(stage: string, example: string, path: PlatformPath = nodePath): string {
  return path.join(stage, 'bundles', example.replaceAll('\\', '/').replaceAll('/', '__'));
}

export interface TreeEntry {
  /** The file's path from the bundle directory, with forward slashes. */
  file: string;
  size: number;
  mtimeMs: number;
}

/** A digest of a bundle's files: it changes when a build adds, removes or rewrites one. */
export function treeDigest(entries: readonly TreeEntry[]): string {
  const hash = createHash('sha1');
  for (const { file, size, mtimeMs } of [...entries].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)))
    hash.update(`${file}\0${size}\0${Math.floor(mtimeMs)}\n`);
  return hash.digest('hex');
}

export interface StageDisk {
  /** Every file under `dir`, or null when `dir` is not a directory. */
  list: (dir: string) => TreeEntry[] | null;
  read: (file: string) => string | null;
  write: (file: string, text: string) => void;
  remove: (path: string) => void;
  copy: (from: string, to: string) => void;
  exists: (path: string) => boolean;
}

/**
 * Makes `staged` a copy of the built bundle at `built` and returns `staged`. The copy is kept
 * while the build has not changed: the digest of the files it was made from is beside it.
 */
export function stageBundle(built: string, staged: string, disk: StageDisk = realDisk): string {
  const entries = disk.list(built);
  if (!entries?.length)
    throw new Error(
      `desktop launch: no bundle at ${built}: build it with node tests/e2e/prepare.ts macos (or bake build --target mac)`,
    );
  const digest = treeDigest(entries);
  const stamp = `${staged}.digest`;
  if (disk.read(stamp) === digest && disk.exists(staged)) return staged;
  // The stamp goes first, so a copy cut short is never taken for a whole one.
  disk.remove(stamp);
  disk.remove(staged);
  disk.copy(built, staged);
  disk.write(stamp, digest);
  return staged;
}

function listTree(root: string): TreeEntry[] | null {
  let names: string[];
  try {
    names = readdirSync(root, { recursive: true }) as string[];
  } catch {
    return null;
  }
  const entries: TreeEntry[] = [];
  for (const name of names) {
    const stat = statSync(nodePath.join(root, name));
    if (stat.isFile()) entries.push({ file: name.replaceAll('\\', '/'), size: stat.size, mtimeMs: stat.mtimeMs });
  }
  return entries;
}

const realDisk: StageDisk = {
  list: listTree,
  read: (file) => {
    try {
      return readFileSync(file, 'utf8');
    } catch {
      return null;
    }
  },
  write: (file, text) => {
    mkdirSync(nodePath.dirname(file), { recursive: true });
    writeFileSync(file, text);
  },
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  copy: (from, to) => {
    mkdirSync(nodePath.dirname(to), { recursive: true });
    cpSync(from, to, { recursive: true });
  },
  exists: existsSync,
};

let cached: StageContext | undefined;

/** This machine and this checkout. */
function machine(): StageContext {
  if (!cached) {
    const repo = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../../..');
    cached = { repo: realpathSync(repo), home: homedir(), hostOs: process.platform, env: process.env, path: nodePath };
  }
  return cached;
}
