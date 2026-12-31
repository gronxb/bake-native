// How tools/check.ts runs its steps and keeps the Rust tools it builds, on every host.
//   node --test tools/check-process.test.ts   (the deps stage of pnpm check)
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';

/** Where a tool cargo built is copied: its own file name in `dir`, so `bake-css-lint.exe` stays
 *  `bake-css-lint.exe` on Windows (without the suffix Windows does not run it). */
export function toolCopyPath(dir: string, executable: string) {
  return join(dir, basename(executable));
}

/** Whether `nice` runs here. Git for Windows has it in `usr\bin`, which is often not on PATH; macOS
 *  and Linux have it in /usr/bin. */
export function niceAvailable(run: (...args: any[]) => any = spawnSync) {
  const r = run('nice', ['-n', '0', process.execPath, '-e', ''], { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

/** `pnpm` as `node <pnpm's own script>` when `pnpm check` started this (npm_execpath): on Windows
 *  `pnpm` is a `pnpm.cmd` shim that Node does not spawn without a shell. */
export function resolveCommand(cmd: string, args: string[], where: Record<string, any> = {}): [string, string[]] {
  // An explicit `npmExecPath: undefined` means "not started by pnpm", whatever this process's env says.
  const { execPath = process.execPath } = where;
  const npmExecPath = 'npmExecPath' in where ? where.npmExecPath : process.env.npm_execpath;
  if (cmd !== 'pnpm') return [cmd, args];
  if (npmExecPath && /^pnpm/i.test(basename(npmExecPath.replaceAll('\\', '/')))) {
    if (/\.[cm]?js$/i.test(npmExecPath)) return [execPath, [npmExecPath, ...args]];
    if (/\.exe$/i.test(npmExecPath)) return [npmExecPath, args];
  }
  return where.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', cmd, ...args]] : [cmd, args];
}

/** Git for Windows' `nice` is an MSYS program: it rewrites arguments that look like POSIX paths before
 *  it starts a Windows program. `cmd.exe /d /s /c pnpm …` then gets drive paths for its switches and
 *  takes the `/c` in `@bake-native/compiler` as one ("'ompiler' is not recognized"). These turn the
 *  rewriting off (Git for Windows' name, and MSYS2's). */
const NO_ARGUMENT_REWRITING = { MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' };

/** How a step starts: its command line, under `nice -n <niceness>` when `nice` is available, else as
 *  is, and the env variables that command line needs. */
export function niceCommand(
  cmd: string,
  args: string[],
  {
    niceness,
    nice,
    platform = process.platform,
    ...where
  }: { niceness: string | number; nice: boolean; platform?: string; npmExecPath?: string; execPath?: string },
): [string, string[], Record<string, string>] {
  const [c, a] = resolveCommand(cmd, args, { ...where, platform });
  if (!nice) return [c, a, {}];
  return ['nice', ['-n', String(niceness), c, ...a], platform === 'win32' ? NO_ARGUMENT_REWRITING : {}];
}

/** The note printed once when steps run at normal priority. */
export function noNiceNote(platform = process.platform) {
  return platform === 'win32'
    ? "nice not found: steps run at normal priority. Add Git for Windows' usr\\bin (C:\\Program Files\\Git\\usr\\bin) to PATH to lower their priority."
    : 'nice not found: steps run at normal priority.';
}
