// The pass cache of `pnpm check` (tools/check.ts): a stage that passed on the same inputs is not run
// again, in this worktree or any other on the machine. A stage's key is the content of every path
// git sees in the worktree (tracked, and untracked but not ignored), the stage's own steps, the
// built inputs git does not track (the Hermes artifacts, the vendor/hermes checkout), and the
// toolchain and environment it runs with. Areas (tools/check-plan.ts) say which changes trigger a
// stage, not everything it reads, so they do not narrow the key. Only passes are stored, never a
// failure, and only when the inputs did not change while the stage ran.
// Tests: tools/check-cache.test.ts.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The machine-wide cache directory for `name` (BAKE_CACHE_DIR overrides the root). */
export function cacheRoot(env = process.env, platform = process.platform, home = homedir()): string {
  if (env.BAKE_CACHE_DIR) return env.BAKE_CACHE_DIR;
  if (platform === 'darwin') return join(home, 'Library/Caches/bake-native');
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData/Local'), 'bake-native');
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'bake-native');
}

/** Where stage passes are stored, or null when the cache is off: --no-cache (and --full, --only),
 *  BAKE_CHECK_CACHE=0, or CI (a CI gate verifies; BAKE_CHECK_CACHE=<dir> turns it on there). */
export function passCacheDir(env = process.env, noCache = false): string | null {
  if (noCache || env.BAKE_CHECK_CACHE === '0') return null;
  if (env.BAKE_CHECK_CACHE) return env.BAKE_CHECK_CACHE;
  if (env.CI) return null;
  return join(cacheRoot(env), 'check');
}

/** Environment variables a stage's result can depend on. Scheduling knobs of the check itself
 *  (jobs, niceness, logs, timeouts, the cache) do not change what a stage checks. */
const ENV_KEYS = /^(BAKE_|CARGO|RUST|HERMES|SDKROOT$|DEVELOPER_DIR$|MACOSX_DEPLOYMENT_TARGET$|IPHONEOS_DEPLOYMENT_TARGET$|ANDROID|JAVA_HOME$|NODE_OPTIONS$|NODE_ENV$|TZ$|LANG$|LC_ALL$)/;
const SCHEDULING = /^BAKE_CHECK_(JOBS|NICE|LOGS|CACHE|STAGE_TIMEOUT|SCCACHE|BASE|FULL)$|^BAKE_CACHE_DIR$|^BAKE_RUST_APPLE_CACHE$|^RUSTC_WRAPPER$|^CARGO_TERM_/;
export function relevantEnv(env: Record<string, string | undefined>): string[] {
  return Object.keys(env)
    .filter((k) => ENV_KEYS.test(k) && !SCHEDULING.test(k))
    .sort()
    .map((k) => `${k}=${env[k]}`);
}

/**
 * A stage's key: its id, its steps (with the worktree path replaced, so worktrees share keys),
 * the toolchain lines, and the content id of every path in the worktree.
 */
export function stageKey({
  id,
  steps,
  inputs,
  toolchain,
  repo,
}: {
  id: string;
  steps: unknown;
  inputs: ReadonlyArray<readonly [string, string]>;
  toolchain: readonly string[];
  repo: string;
}): string {
  const h = createHash('sha256');
  const portable = (s: string) => s.split(repo).join('<repo>').split(repo.replaceAll('\\', '/')).join('<repo>');
  h.update(`stage ${id}\n`);
  h.update(portable(JSON.stringify(steps, (_k, v) => (typeof v === 'function' ? `fn:${v.name}` : v))) + '\n');
  for (const line of toolchain) h.update(portable(line) + '\n');
  for (const [path, oid] of [...inputs].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)))
    h.update(`${path}\0${oid}\n`);
  return h.digest('hex');
}

// ---------------------------------------------------------------- I/O

/** Every path of the worktree that git sees (tracked, and untracked but not ignored) with an id of
 *  its content (the git blob id: from the index for a clean tracked file, hashed from the disk
 *  otherwise), `deleted` for a tracked path removed from the worktree. */
export function worktreeFiles(repo: string): Array<[string, string]> {
  const git = (args: string[], input?: string) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      input,
      maxBuffer: 256 << 20,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
  const files = new Map<string, string>();
  for (const line of git(['ls-files', '-s', '-z']).split('\0')) {
    if (!line) continue;
    const tab = line.indexOf('\t');
    const [mode, oid] = line.slice(0, tab).split(' ');
    // A submodule's entry is the commit it points at.
    files.set(line.slice(tab + 1), mode === '160000' ? `commit:${oid}` : oid);
  }
  const dirty = new Set(
    git(['diff-files', '--name-only', '-z'])
      .split('\0')
      .filter(Boolean),
  );
  for (const path of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')) if (path) dirty.add(path);
  const hashed = [...dirty].filter((p) => {
    try {
      return statSync(join(repo, p)).isFile();
    } catch {
      files.set(p, 'deleted');
      return false;
    }
  });
  if (hashed.length) {
    const oids = git(['hash-object', '--no-filters', '--stdin-paths'], hashed.join('\n') + '\n')
      .trim()
      .split('\n');
    hashed.forEach((p, i) => files.set(p, oids[i]));
  }
  return [...files];
}

/** Size and mtime of every file under `dir` (symlinks followed): a cheap id of built inputs that
 *  git does not track, such as the Hermes artifacts. */
export function treeStat(dir: string): string {
  if (!existsSync(dir)) return `${dir}: missing`;
  const h = createHash('sha256');
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const f = join(d, name);
      const st = statSync(f);
      if (st.isDirectory()) walk(f);
      else h.update(`${f.slice(dir.length)}\0${st.size}\0${st.mtimeMs}\n`);
    }
  };
  walk(dir);
  return `${dir}: ${h.digest('hex')}`;
}

/** The commit of a git checkout git ignores (vendor/hermes: third-party.ts reads its license
 *  texts when it is there), or `absent`. */
export function checkoutHead(dir: string): string {
  if (!existsSync(join(dir, '.git'))) return `${dir}: absent`;
  const r = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return `${dir}: ${r.status === 0 ? r.stdout.trim() : 'not a checkout'}`;
}

const probe = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return r.error ? `${cmd}: unavailable` : `${cmd} ${args.join(' ')}: ${(r.stdout + r.stderr).trim()}`;
};

/** The toolchain the stages run with: one line each, probed once per run. */
export function toolchainLines(repo: string, env = process.env): string[] {
  const lines = [
    `platform ${process.platform} ${process.arch}`,
    `node ${process.version}`,
    probe('rustc', ['-vV']),
    treeStat(join(repo, 'native/hermes/artifacts')),
    checkoutHead(join(repo, 'vendor/hermes')),
    ...relevantEnv(env),
  ];
  if (process.platform === 'darwin') lines.push(probe('xcodebuild', ['-version']), probe('swift', ['--version']));
  return lines;
}

/** The stored passes, one file per stage and key. */
export function passStore(dir: string) {
  const file = (id: string, key: string) => join(dir, id, `${key}.json`);
  return {
    /** The record of a pass of this stage on this key, or null: a missing, unreadable, partial or
     *  mismatched record is a miss, and the stage runs. */
    get(id: string, key: string): { at: string; worktree: string; commit?: string } | null {
      try {
        const r = JSON.parse(readFileSync(file(id, key), 'utf8'));
        return r && r.stage === id && r.key === key && r.status === 'ok' && typeof r.at === 'string' ? r : null;
      } catch {
        return null;
      }
    },
    put(id: string, key: string, record: { at: string; worktree: string; commit?: string; ms: number }) {
      const f = file(id, key);
      mkdirSync(join(dir, id), { recursive: true });
      // Written whole, then renamed: a reader never sees half a record.
      const tmp = `${f}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ stage: id, key, status: 'ok', ...record }) + '\n');
      renameSync(tmp, f);
    },
    /** Drops passes older than `days`. */
    prune(days = 30) {
      const cutoff = Date.now() - days * 86_400_000;
      if (!existsSync(dir)) return;
      for (const id of readdirSync(dir)) {
        let names: string[] = [];
        try {
          names = readdirSync(join(dir, id));
        } catch {
          continue;
        }
        for (const name of names) {
          const f = join(dir, id, name);
          try {
            if (statSync(f).mtimeMs < cutoff) rmSync(f, { force: true });
          } catch {}
        }
      }
    },
  };
}

/** Keeps the `keep` most recently used entries of a content-keyed directory cache (the shared
 *  xcframework builds), removing the rest. */
export function pruneEntries(dir: string, keep: number) {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir)
    .filter((n) => !n.includes('.tmp.'))
    .map((n) => ({ n, t: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { n } of entries.slice(keep)) rmSync(join(dir, n), { recursive: true, force: true });
}

/** The directories `pnpm clear:check-cache` removes: the stage passes and the shared xcframeworks
 *  (each where its env var puts it). */
export function cacheDirs(env = process.env): string[] {
  const dirs = [env.BAKE_CHECK_CACHE && env.BAKE_CHECK_CACHE !== '0' ? env.BAKE_CHECK_CACHE : join(cacheRoot(env), 'check')];
  dirs.push(
    env.BAKE_RUST_APPLE_CACHE && env.BAKE_RUST_APPLE_CACHE !== '0' ? env.BAKE_RUST_APPLE_CACHE : join(cacheRoot(env), 'rust-apple'),
  );
  return dirs;
}

// node tools/check-cache.ts --clear (pnpm clear:check-cache): the next pnpm check runs every stage.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] !== '--clear') {
    console.error('usage: node tools/check-cache.ts --clear');
    process.exit(2);
  }
  for (const dir of cacheDirs()) {
    const had = existsSync(dir);
    rmSync(dir, { recursive: true, force: true });
    console.log(`${had ? '✓ removed' : '· no cache at'} ${dir}`);
  }
}
