#!/usr/bin/env node
// node tools/ci-css-lint.ts key | build | use <key>
//
// `bake-css-lint` for the Linux jobs of one run, from a cache of the finished tool (.github/actions/css-checker).
// The key has every input of the build, so a tool from the cache is the one that a build would give. A release
// never uses this: tools/release/build-toolchain.ts always builds.
// - key: writes the key for the step outputs.
// - build: builds the tool, and fails when the build read a file or a variable that is not in the key.
// - use: gives the tool and its key to the steps that follow (BAKE_CSS_LINT, BAKE_CSS_LINT_KEY).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  appendFileSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { repoRoot, runGit } from './ci-github.ts';

const TOOL = 'bake-css-lint';
export const CACHED = `native/rust/target/ci-css-lint/${TOOL}`;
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
        /^(?:CARGO_(?:BUILD|PROFILE|TARGET|UNSTABLE)_|CARGO_(?:ENCODED_RUSTFLAGS|INCREMENTAL)$|RUSTFLAGS$|RUSTC|SOURCE_DATE_EPOCH$|CC$|LD)/.test(
          name,
        ),
      )
      .filter(([name]) => !/^CARGO_(?:TARGET_DIR|BUILD_TARGET_DIR|BUILD_BUILD_DIR)$/.test(name))
      .map(([name, value]) => [name, value!] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

function system(): System {
  if (process.platform !== 'linux') throw new Error('the cached CSS checker is for the Linux jobs');
  const answer = (command: string, ...args: string[]) =>
    execFileSync(command, args, { encoding: 'utf8', cwd: repoRoot });
  const home = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const config = ['config.toml', 'config'].map((name) => join(home, name)).filter((path) => existsSync(path));
  return {
    machine: `${process.platform} ${process.arch} ${process.env.ImageOS ?? ''}`,
    rustc: answer('rustc', '-vV'),
    cargo: answer('cargo', '-V'),
    cc: answer('cc', '--version'),
    ld: answer('ld', '--version'),
    libc: answer('ldd', '--version'),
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

/** What a build read and the key does not have. `deps` are the texts of cargo's `.d` files with absolute paths. */
export function missingInputs(deps: readonly string[], files: readonly string[], root: string): string[] {
  const known = new Set(files);
  const missing = new Set<string>();
  for (const text of deps) {
    for (const line of text.split('\n')) {
      const variable = /^# env-dep:([^=]+)/.exec(line)?.[1];
      // Cargo sets these from the manifests and the command.
      if (variable && !/^(?:CARGO(?:_.+)?|OUT_DIR)$/.test(variable)) missing.add(`the variable ${variable}`);
      if (line.startsWith('#') || !line.includes(': ')) continue;
      for (const path of line.slice(line.indexOf(': ') + 2).match(/(?:\\ |\S)+/g) ?? []) {
        const file = relative(root, path.replaceAll('\\ ', ' ')).replaceAll('\\', '/');
        if (!known.has(file)) missing.add(file);
      }
    }
  }
  return [...missing].sort();
}

/** The `.d` files of the crates below `folder`. Cargo has moved them before (from `deps/` to a folder for each crate),
 *  so they count wherever they are, and the one of the tool must be there. */
export function crateLists(folder: string): string[] {
  const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.d'));
  if (!names.some((name) => basename(name).startsWith('bake_css_lint-'))) {
    throw new Error(`no .d file of ${TOOL} in ${folder}: cargo keeps them elsewhere now`);
  }
  return names.map((name) => readFileSync(join(folder, name), 'utf8'));
}

function build(): void {
  const target = join(repoRoot, 'native/rust/target/tools');
  const env = { ...process.env, CARGO_TARGET_DIR: target, CARGO_BUILD_BUILD_DIR: join(target, 'build') };
  execFileSync('cargo', BUILD, { cwd: repoRoot, env, stdio: 'inherit' });
  const host = /^host: (.+)$/m.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))![1]!;
  const release = join(target, host, 'release');
  // The list next to the tool has the files of every local crate. Only the lists of the crates name variables.
  const own = readFileSync(join(release, `${TOOL}.d`), 'utf8');
  const variables = crateLists(join(target, 'build', host, 'release')).map((text) =>
    text.replace(/^(?!# env-dep:).*$/gm, ''),
  );
  const missing = missingInputs([own, ...variables], inputFiles(), repoRoot);
  if (missing.length) {
    throw new Error(
      `The build of ${TOOL} reads what its cache key does not have (tools/ci-css-lint.ts): ${missing.join(', ')}`,
    );
  }
  mkdirSync(dirname(join(repoRoot, CACHED)), { recursive: true });
  copyFileSync(join(release, TOOL), join(repoRoot, CACHED));
}

if (import.meta.main) {
  const [command, key] = process.argv.slice(2);
  if (command === 'key') appendFileSync(process.env.GITHUB_OUTPUT!, `key=${cacheKey(system())}\n`);
  else if (command === 'build') build();
  else if (command === 'use' && key) {
    accessSync(join(repoRoot, CACHED), constants.X_OK);
    appendFileSync(process.env.GITHUB_ENV!, `BAKE_CSS_LINT=${join(repoRoot, CACHED)}\nBAKE_CSS_LINT_KEY=${key}\n`);
  } else throw new Error('node tools/ci-css-lint.ts key | build | use <key>');
}
