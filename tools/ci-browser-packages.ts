// Installs the Ubuntu packages that Playwright's browsers need on a CI runner:
//   node tools/ci-browser-packages.ts <workspace package> <browser>...
//
// `playwright install --with-deps` downloads them (140 MB for WebKit) with no time limit, so a slow
// mirror can use up the whole job. Here only the download is limited and tried again. The packages
// are kept in PACKAGE_DIR, which a workflow can cache: a later try, or a later run, downloads only
// what is missing. Installing them, and every check after it, runs once.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TRIES = 3;
const UPDATE_SECONDS = 60;
const DOWNLOAD_SECONDS = 180;
const MIRRORS = '/etc/apt/apt-mirrors.txt';

export interface CommandResult {
  readonly status: number | null;
  readonly stdout: string;
}

export interface Host {
  /** Runs a command. `quiet` returns its stdout instead of showing it. */
  run(command: string, args: readonly string[], options?: { input?: string; quiet?: boolean }): CommandResult;
  /** The runner's mirror list, or null when it has none. */
  readMirrors(): string | null;
  log(line: string): void;
}

/** The packages in the output of `playwright install-deps --dry-run`. */
export function missingPackages(output: string): string[] {
  if (output.includes('All system dependencies are installed.')) return [];
  const [, count, list] = /^Missing system dependencies \((\d+)\):\r?\n((?: {2}\S+(?:\r?\n|$))+)/m.exec(output) ?? [];
  const names = list?.trim().split(/\s+/) ?? [];
  if (!names.length || names.length !== Number(count)) {
    throw new Error(`cannot read the package list of playwright install-deps --dry-run:\n${output}`);
  }
  return names;
}

/** The mirror list without Azure's mirror, or null when there is no other one to use. */
export function withoutAzureMirror(mirrors: string): string | null {
  const lines = mirrors.split('\n');
  const rest = lines.filter((line) => !line.includes('azure.archive.ubuntu.com'));
  return rest.length < lines.length && rest.some((line) => /^\s*https?:/.test(line)) ? rest.join('\n') : null;
}

export function installBrowserPackages(
  { workspace, browsers, packageDir }: { workspace: string; browsers: readonly string[]; packageDir: string },
  host: Host,
): void {
  const archives = ['-o', `Dir::Cache::archives=${packageDir}`, '-o', 'APT::Sandbox::User=root'];
  const limited = (seconds: number, args: readonly string[]): boolean =>
    host.run('sudo', ['timeout', '--kill-after=10', String(seconds), 'apt-get', ...args]).status === 0;
  const install = ['install', '-y', '--no-install-recommends', ...archives];

  let packages: string[] | null = null;
  for (let attempt = 1; attempt <= TRIES && packages === null; attempt++) {
    host.log(`Browser packages: download, try ${attempt} of ${TRIES}`);
    if (attempt === 2) {
      const mirrors = withoutAzureMirror(host.readMirrors() ?? '');
      if (mirrors !== null) {
        host.log("Browser packages: leaving out Azure's mirror");
        host.run('sudo', ['tee', MIRRORS], { input: mirrors, quiet: true });
      }
    }
    if (!limited(UPDATE_SECONDS, ['update'])) continue;
    const dryRun = ['--filter', workspace, 'exec', 'playwright', 'install-deps', '--dry-run', ...browsers];
    const missing = missingPackages(host.run('pnpm', dryRun, { quiet: true }).stdout);
    if (!missing.length || limited(DOWNLOAD_SECONDS, [...install, '--download-only', ...missing])) packages = missing;
  }
  if (packages === null) throw new Error(`the browser packages did not download in ${TRIES} tries`);

  if (packages.length && host.run('sudo', ['apt-get', ...install, '--no-download', ...packages]).status !== 0) {
    throw new Error('apt-get could not install the browser packages');
  }
  // What the cache step stores: the current packages, readable by the runner's user.
  host.run('sudo', ['apt-get', 'autoclean', ...archives], { quiet: true });
  host.run('sudo', ['rm', '-rf', `${packageDir}/partial`, `${packageDir}/lock`]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [workspace, ...browsers] = process.argv.slice(2);
  if (!workspace || !browsers.length) throw new Error('usage: ci-browser-packages.ts <workspace package> <browser>...');
  const packageDir = join(homedir(), '.cache/browser-packages');
  mkdirSync(packageDir, { recursive: true });
  installBrowserPackages(
    { workspace, browsers, packageDir },
    {
      run(command, args, { input, quiet } = {}) {
        const { status, stdout, error } = spawnSync(command, args, {
          input,
          encoding: 'utf8',
          stdio: [input === undefined ? 'ignore' : 'pipe', quiet ? 'pipe' : 'inherit', 'inherit'],
        });
        if (error) throw error;
        return { status, stdout: stdout ?? '' };
      },
      readMirrors() {
        try {
          return readFileSync(MIRRORS, 'utf8');
        } catch {
          return null;
        }
      },
      log: (line) => console.log(line),
    },
  );
}
