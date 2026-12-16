// What the native builds need from the machine before they fan out.
//   - On Windows, cargo links with MSVC's link.exe, found on PATH. A Node started from Git Bash has
//     Git's /usr/bin (and its unrelated `link`) ahead of it, so the directory of cl.exe goes first.
//   - `bake build` for a native target runs a Rust tool (bake-css-lint, the native CSS gate) that
//     a source checkout builds with cargo. It is resolved once here and handed to every build
//     through the CLI's own variable (BAKE_CSS_LINT): parallel builds then start no cargo at all,
//     so they neither relink the tool under each other nor wait on another build's cargo lock.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { type PlatformPath, join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';

type Env = Record<string, string | undefined>;

/** The Rust tools a desktop `bake build` runs (packages/cli/src/build-checks.ts `lintCSS`). */
export const NATIVE_TOOLS = ['bake-css-lint'] as const;

/** The variable that names a tool's binary to `bake` (packages/cli/src/compat.ts `toolEnv`). */
export const toolVariable = (name: string) =>
  `BAKE_${name
    .replace(/^bake-/, '')
    .replaceAll('-', '_')
    .toUpperCase()}`;

/** The name PATH has in this environment (`Path` on Windows). */
export const pathKey = (env: Env) => Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';

/** The first directory of a PATH value that has `file`. */
export function whereOnPath(
  value: string,
  file: string,
  path: PlatformPath,
  exists: (file: string) => boolean,
): string | null {
  for (const dir of value.split(path.delimiter)) if (dir && exists(path.join(dir, file))) return dir;
  return null;
}

/** `value` with `dir` first (and not repeated further on). */
export function pathWithFirst(value: string, dir: string, path: PlatformPath): string {
  // Windows names a directory whatever the case and with or without a trailing separator.
  const name = (text: string) => {
    const trimmed = path.normalize(text).replace(/[\\/]+$/, '');
    return path.sep === '\\' ? trimmed.toLowerCase() : trimmed;
  };
  return [dir, ...value.split(path.delimiter).filter((other) => other && name(other) !== name(dir))].join(
    path.delimiter,
  );
}

/**
 * The environment cargo runs in on Windows: the given one with MSVC's tools (the directory of
 * cl.exe, which has link.exe and lib.exe) first on PATH. Unchanged when cl.exe is not on PATH:
 * cargo then reports what it misses.
 */
export function msvcFirst(env: Env, path: PlatformPath, exists: (file: string) => boolean): Env {
  const key = pathKey(env);
  const value = env[key] ?? '';
  const dir = whereOnPath(value, 'cl.exe', path, exists);
  return dir ? { ...env, [key]: pathWithFirst(value, dir, path) } : env;
}

/**
 * process.env for cargo on Windows. With no cl.exe on PATH, the MSVC environment comes from
 * $BAKE_MSVC_ENV (a .ps1 or .bat that sets it, as tests/e2e/parity5/build.ts loads it).
 */
export function cargoEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (process.platform !== 'win32') return base;
  const script = base.BAKE_MSVC_ENV;
  // The script's output is the whole environment after it ran (process.env plus what it set).
  const loaded =
    !whereOnPath(base[pathKey(base)] ?? '', 'cl.exe', win32, existsSync) && script && existsSync(script)
      ? scriptEnv(script)
      : base;
  return msvcFirst(loaded, win32, existsSync);
}

/** The environment a toolchain script leaves behind. */
function scriptEnv(script: string): Env {
  const text = script.toLowerCase().endsWith('.ps1')
    ? execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          `. '${script.replaceAll("'", "''")}' | Out-Null; Get-ChildItem env: | ForEach-Object { $_.Name + '=' + $_.Value }`,
        ],
        { encoding: 'utf8', maxBuffer: 16 << 20 },
      )
    : // Verbatim: Node would escape the quotes around the path as \" for the C runtime, which cmd does not read.
      spawnSync('cmd.exe', ['/d', '/s', '/c', `""${script}" >nul && set"`], {
        encoding: 'utf8',
        maxBuffer: 16 << 20,
        windowsVerbatimArguments: true,
      }).stdout;
  return parseEnvLines(text);
}

/** `NAME=value` lines (the output of `set`) as an environment. */
export function parseEnvLines(text: string): Env {
  const env: Env = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('=');
    if (at > 0) env[line.slice(0, at)] = line.slice(at + 1);
  }
  return env;
}

const MARK = 'prepare-native-tools:';

/** Runs in a child, with the CLI's own lookups: hermesc, then each tool (cargo-built in a checkout). */
const RESOLVE = `
const cli = await import(process.argv[1]);
const hermesc = cli.defaultHermesc();
if (!hermesc) {
  console.error('hermesc not found: set BAKE_HERMESC or BAKE_HERMES_ARTIFACTS to a Hermes build, or run pnpm hermes');
  process.exit(3);
}
const tools = {};
try {
  for (const name of JSON.parse(process.argv[2])) tools[name] = cli.nativeTool(name);
} catch (error) {
  // cargo has printed its own errors already: only which command it was.
  console.error(String(error?.message ?? error).split('\\n')[0]);
  process.exit(1);
}
console.log(${JSON.stringify(MARK)} + JSON.stringify({ hermesc, tools }));
`;

export interface NativeTools {
  hermesc: string;
  tools: Record<string, string>;
}

/** The resolver's answer in its stdout (cargo's own lines may precede it), or null. */
export function parseNativeTools(stdout: string): NativeTools | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((text) => text.startsWith(MARK));
  if (!line) return null;
  try {
    const found = JSON.parse(line.slice(MARK.length));
    return typeof found?.hermesc === 'string' && found.tools && typeof found.tools === 'object' ? found : null;
  } catch {
    return null;
  }
}

/** What every `bake build` gets so that it runs the resolved tools and builds none. */
export function toolEnvironment(found: NativeTools): Record<string, string> {
  return Object.fromEntries(Object.entries(found.tools).map(([name, bin]) => [toolVariable(name), bin]));
}

/** Resolves hermesc and the Rust tools once (a first run builds them with cargo). cargo's progress goes to the terminal. */
export function resolveNativeTools(
  repo: string,
  node: string,
  env: NodeJS.ProcessEnv,
): Promise<{ found: NativeTools | null; error?: string }> {
  return new Promise((done) => {
    const cli = pathToFileURL(join(repo, 'packages', 'cli', 'dist', 'internal.js')).href;
    const child = spawn(node, ['--input-type=module', '-e', RESOLVE, cli, JSON.stringify(NATIVE_TOOLS)], {
      cwd: repo,
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.on('error', (e) => done({ found: null, error: e.message }));
    child.on('close', (code) => {
      const found = code === 0 ? parseNativeTools(stdout) : null;
      done(found ? { found } : { found: null, error: `the native tools were not resolved (exit ${code})` });
    });
  });
}
