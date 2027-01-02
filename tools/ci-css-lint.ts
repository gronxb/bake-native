#!/usr/bin/env node
// node tools/ci-css-lint.ts key | build | use
//
// `bake-css-lint` for the Linux and Windows jobs of one run, from a cache of the finished tool (.github/actions/css-checker).
// The key has every input of the build, so a tool from the cache is the one that a build would give. A release
// never uses this: tools/release/build-toolchain.ts always builds.
// - key: writes the key for the step outputs.
// - build: builds the tool, and fails when the build read a file or a variable that is not in the key.
// - use: gives the tool and its key to the steps that follow (BAKE_CSS_LINT, BAKE_CSS_LINT_KEY), and writes in the
//   summary of the job where the tool is from. The action sets KEY and HIT.
// Where the key or the list of files cannot be read, for example after a change in cargo, the job builds the tool,
// saves nothing and goes on with a warning.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, appendFileSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, win32 } from 'node:path';
import { repoRoot, runGit } from './ci-github.ts';

const TOOL = 'bake-css-lint';
export const CACHED = `native/rust/target/ci-css-lint/${TOOL}${process.platform === 'win32' ? '.exe' : ''}`;
export const BUILD = [
  'build',
  '--locked',
  '--release',
  '--manifest-path',
  'native/rust/Cargo.toml',
  '--target',
  'host-tuple',
  '-p',
  TOOL,
  '--bin',
  TOOL,
];
/** What decides the build besides the crates. A `rust-toolchain` file does not exist today. */
const SETTINGS = [
  'native/rust/Cargo.toml',
  'native/rust/Cargo.lock',
  '.cargo',
  'rust-toolchain*',
  'native/rust/.cargo',
];
/** Files outside the crates that a source includes. */
const INCLUDED = ['packages/core/compat.json'];

/** The packages of this repository that `name` can depend on, also for a test or another system. Cargo.lock names
 *  no source for them. */
export function localPackages(name: string, lock: string): string[] {
  const packages = new Map<string, { local: boolean; needs: string[] }>();
  for (const text of lock.split('[[package]]').slice(1)) {
    const [, own] = /^name = "(.+)"$/m.exec(text)!;
    const [, list = ''] = /^dependencies = \[([^\]]*)\]/m.exec(text) ?? [];
    const entry = packages.get(own!) ?? { local: false, needs: [] };
    entry.local ||= !/^source = /m.test(text);
    entry.needs.push(...[...list.matchAll(/"([^" ]+)[^"]*"/g)].map(([, need]) => need!));
    packages.set(own!, entry);
  }
  if (!packages.has(name)) throw new Error(`Cargo.lock has no package ${name}`);
  const found = new Set([name]);
  for (const each of found) for (const need of packages.get(each)!.needs) found.add(need);
  return [...found].filter((each) => packages.get(each)!.local).sort();
}

const tracked = (...paths: string[]) =>
  runGit(['ls-files', '-z', '--', ...paths])
    .split('\0')
    .filter(Boolean);

/** Every file in the key: the settings, the included files, and the crates without their own tests. `build` checks the list. */
export function inputFiles(): string[] {
  const folders = new Map(
    tracked('native/rust/crates/*/Cargo.toml', 'native/rust/vendor/*/Cargo.toml').map((file) => [
      /^name = "(.+)"$/m.exec(readFileSync(join(repoRoot, file), 'utf8'))?.[1],
      dirname(file),
    ]),
  );
  const crates = localPackages(TOOL, readFileSync(join(repoRoot, 'native/rust/Cargo.lock'), 'utf8')).map((name) => {
    const folder = folders.get(name);
    if (!folder) throw new Error(`no folder has the package ${name}`);
    return folder;
  });
  const files = tracked(...crates).filter((file) => {
    const folder = crates.find((crate) => file.startsWith(crate + '/'))!;
    return !/^(?:tests|benches|examples)\//.test(file.slice(folder.length + 1));
  });
  return [...new Set([...tracked(...SETTINGS, ...INCLUDED), ...files])].sort();
}

/** What is not in the repository: the compiler, the linker, the C library and the settings of cargo. */
export type System = Readonly<Record<string, string>>;

/** The variables that change what cargo builds. The folders do not. */
export const buildVariables = (env: NodeJS.ProcessEnv): System =>
  Object.fromEntries(
    Object.entries(env)
      .filter(([name]) =>
        /^(?:CARGO_(?:BUILD|PROFILE|SOURCE|TARGET|UNSTABLE)_|CARGO_(?:ENCODED_RUSTFLAGS|INCREMENTAL)$|RUSTFLAGS$|RUSTC|SOURCE_DATE_EPOCH$|(?:HOST_|TARGET_)?(?:CC|CXX|AR|CFLAGS|CXXFLAGS|ARFLAGS)(?:_|$)|(?:LIBRARY|COMPILER)_PATH$|LD|_?CL_?$|_?LINK_?$)/.test(
          name,
        ),
      )
      .filter(([name]) => !/^CARGO_(?:TARGET_DIR|BUILD_TARGET_DIR|BUILD_BUILD_DIR)$/.test(name))
      .map(([name, value]) => [name, value!] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/** The linker and the C library of Windows. ilammy/msvc-dev-cmd sets the variables. */
export function msvc(env: NodeJS.ProcessEnv): System {
  const names = ['VCToolsVersion', 'WindowsSDKVersion', 'VSCMD_ARG_TGT_ARCH'];
  return Object.fromEntries(
    names.map((name) => {
      if (!env[name]) throw new Error(`${name} is not set, so the linker is not known`);
      return [name, env[name]];
    }),
  );
}

function system(): System {
  if (!['linux', 'win32'].includes(process.platform))
    throw new Error('the cached CSS checker is for the Linux and Windows jobs');
  const answer = (command: string, ...args: string[]) =>
    execFileSync(command, args, { encoding: 'utf8', cwd: repoRoot });
  const home = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const config = ['config.toml', 'config'].map((name) => join(home, name)).filter((path) => existsSync(path));
  return {
    machine: `${process.platform} ${process.arch} ${process.env.ImageOS ?? ''}`,
    rustc: answer('rustc', '-vV'),
    cargo: answer('cargo', '-V'),
    ...(process.platform === 'win32'
      ? msvc(process.env)
      : { cc: answer('cc', '--version'), ld: answer('ld', '--version'), libc: answer('ldd', '--version') }),
    config: config.map((path) => readFileSync(path, 'utf8')).join('\n'),
    ...buildVariables(process.env),
  };
}

/** The SHA-256 of every input: names and bytes of the files, the command and the system. */
export function cacheKey(
  system: System,
  files: readonly string[] = inputFiles(),
  read: (path: string) => Buffer = (path) => readFileSync(join(repoRoot, path)),
  command: readonly string[] = BUILD,
): string {
  const hash = createHash('sha256').update(JSON.stringify([command, system]));
  for (const file of files) {
    const bytes = read(file);
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  return `css-lint-${hash.digest('hex')}`;
}

/** The files that the build read and the key does not have. `list` is the file that cargo writes next to a program
 *  (`<program>.d`, in the Cargo book under "Dep-info files"). It has every file of the local crates. */
export function missingFiles(list: string, files: readonly string[], root: string): string[] {
  const known = new Set(files);
  const { relative } = /^[A-Za-z]:/.test(root) ? win32 : posix;
  const read = list.split('\n').flatMap((line) => line.slice(line.indexOf(': ') + 2).match(/(?:\\ |\S)+/g) ?? []);
  if (!read.some((path) => path.endsWith('.rs'))) throw new Error('the list of the build has no source');
  return [...new Set(read.map((path) => relative(root, path.replaceAll('\\ ', ' ')).replaceAll('\\', '/')))]
    .filter((file) => !known.has(file))
    .sort();
}

/** The variables that a source reads while it compiles. Cargo sets the ones left out, from the manifests. */
export const sourceVariables = (source: string): string[] =>
  [...source.matchAll(/(?:\b|option_)env!\s*\(\s*"([^"]+)"/g)]
    .map(([, name]) => name!)
    .filter((name) => !/^(?:CARGO_|OUT_DIR$)/.test(name));

/** The line in the summary of the job. */
export const origin = (key: string, hit: boolean): string =>
  `CSS checker: ${!key ? 'built, no key' : hit ? `from the cache, ${key}` : `built, ${key}`}\n`;

const output = (line: string) => appendFileSync(process.env.GITHUB_OUTPUT!, line + '\n');
const warn = (what: string, error: unknown) =>
  console.log(`::warning title=CSS checker not cached::${what}: ${(error as Error).message.replaceAll('\n', ' ')}`);

/** What the build read and the key does not have, or null when that is not known. */
function unknownInputs(release: string): string[] | null {
  try {
    const files = inputFiles();
    const variables = files
      .filter((file) => file.endsWith('.rs'))
      .flatMap((file) => sourceVariables(readFileSync(join(repoRoot, file), 'utf8')));
    return [
      ...missingFiles(readFileSync(join(release, `${TOOL}.d`), 'utf8'), files, repoRoot),
      ...variables.map((name) => `the variable ${name}`),
    ];
  } catch (error) {
    warn('the files of the build are not known', error);
    return null;
  }
}

function build(): void {
  const target = join(repoRoot, 'native/rust/target/tools');
  const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_BUILD_BUILD_DIR: join(target, 'build') };
  execFileSync('cargo', BUILD, { cwd: repoRoot, env, stdio: 'inherit' });
  const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))![1]!;
  const release = join(target, host, 'release');
  const unknown = unknownInputs(release);
  if (unknown?.length) {
    throw new Error(
      `The build of ${TOOL} reads what its cache key does not have (tools/ci-css-lint.ts): ${unknown.join(', ')}`,
    );
  }
  mkdirSync(dirname(join(repoRoot, CACHED)), { recursive: true });
  copyFileSync(join(release, basename(CACHED)), join(repoRoot, CACHED));
  if (unknown) output('checked=true');
}

if (import.meta.main) {
  const command = process.argv[2];
  if (command === 'key') {
    try {
      output(`key=${cacheKey(system())}`);
    } catch (error) {
      warn('the key is not known', error);
    }
  } else if (command === 'build') build();
  else if (command === 'use') {
    const { KEY: key = '', HIT, GITHUB_STEP_SUMMARY: summary } = process.env;
    accessSync(join(repoRoot, CACHED), constants.X_OK);
    appendFileSync(
      process.env.GITHUB_ENV!,
      `BAKE_CSS_LINT=${join(repoRoot, CACHED)}\n${key ? `BAKE_CSS_LINT_KEY=${key}\n` : ''}`,
    );
    if (summary) appendFileSync(summary, origin(key, HIT === 'true'));
  } else throw new Error('node tools/ci-css-lint.ts key | build | use');
}
