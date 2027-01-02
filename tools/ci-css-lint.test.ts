// The cached CSS checker of CI is the one that a build would give: its key has every input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import {
  BUILD,
  buildVariables,
  CACHED,
  cacheKey,
  inputFiles,
  localPackages,
  missingFiles,
  msvc,
  origin,
  sourceVariables,
} from './ci-css-lint.ts';
import { repoRoot, runGit } from './ci-github.ts';

const files = inputFiles();
const system = { machine: 'linux x64 ubuntu24', rustc: 'rustc 1.90.0' };
const read = (path: string) => readFileSync(join(repoRoot, path));
const yml = (path: string) => read(`.github/${path}`).toString().replaceAll('\r\n', '\n');

test('one changed line in any input gives another key', () => {
  const now = cacheKey(system, files, read);
  assert.equal(cacheKey(system, files, read), now);
  const source = 'native/rust/crates/bake-css/src/support.rs';
  assert.notEqual(
    cacheKey(system, files, (path) =>
      path === source ? Buffer.concat([read(path), Buffer.from('// x\n')]) : read(path),
    ),
    now,
  );
  // Each file by itself, with short contents so that the test is fast.
  const text = (changed?: string) => cacheKey(system, files, (path) => Buffer.from(path === changed ? 'new' : 'old'));
  const keys = new Set(files.map((file) => text(file)));
  assert.equal(keys.size, files.length);
  assert.ok(!keys.has(text()));
});

test('a change of a source, of Cargo.lock, of rustc or of a build flag gives another key', () => {
  const key = (changed = '', system: Record<string, string> = {}, command = BUILD) =>
    cacheKey(
      { rustc: 'rustc 1.90.0', ...system },
      files,
      (path) => Buffer.concat([read(path), Buffer.from(path === changed ? '\n' : '')]),
      command,
    );
  const keys = {
    now: key(),
    'a source of the checker': key('native/rust/crates/bake-css-lint/src/main.rs'),
    'a source that it uses': key('native/rust/crates/bake-css/src/support.rs'),
    'Cargo.lock': key('native/rust/Cargo.lock'),
    rustc: key('', { rustc: 'rustc 1.91.0' }),
    RUSTFLAGS: key('', buildVariables({ RUSTFLAGS: '-C opt-level=1' })),
    'a profile': key('', buildVariables({ CARGO_PROFILE_RELEASE_LTO: 'off' })),
    'a flag of the command': key('', {}, [...BUILD, '--features', 'x']),
  };
  assert.equal(new Set(Object.values(keys)).size, Object.keys(keys).length, JSON.stringify(keys));
  assert.equal(key(), keys.now);
});

test('another compiler, system, variable, command or file name gives another key', () => {
  const key = (s: Record<string, string>, f = ['a', 'b'], command = BUILD) =>
    cacheKey(s, f, () => Buffer.from('x'), command);
  const keys = [
    key(system),
    key({ ...system, rustc: 'rustc 1.91.0' }),
    key({ ...system, machine: 'linux arm64 ubuntu24' }),
    key({ ...system, ...buildVariables({ RUSTFLAGS: '-C target-cpu=native' }) }),
    key(system, ['a', 'c']),
    key(system, ['a']),
    key(
      system,
      ['a', 'b'],
      BUILD.filter((arg) => arg !== '--release'),
    ),
  ];
  assert.equal(new Set(keys).size, keys.length);
});

test('the variables that change a build count, and the folders do not', () => {
  const env = {
    CARGO_PROFILE_RELEASE_LTO: 'off',
    CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_LINKER: 'lld',
    RUSTFLAGS: '-g',
    CARGO_INCREMENTAL: '0',
    CARGO_SOURCE_CRATES_IO_REPLACE_WITH: 'vendored',
    CC_x86_64_unknown_linux_gnu: 'clang',
    HOST_CC: 'clang',
    CXX: 'clang++',
    AR: 'llvm-ar',
    CFLAGS: '-O1',
    LIBRARY_PATH: '/e',
    COMPILER_PATH: '/f',
  };
  const others = {
    CARGO_TARGET_DIR: '/a',
    CARGO_BUILD_BUILD_DIR: '/b',
    CARGO_HOME: '/c',
    CARGO_TERM_COLOR: 'never',
    PATH: '/d',
    ARCH: 'x64',
    CCACHE_DIR: '/g',
  };
  assert.deepEqual(buildVariables({ ...others, ...env }), env);
});

test('the key of Windows has its linker and is never the one of Linux', () => {
  const env = {
    VCToolsVersion: '14.44',
    WindowsSDKVersion: '10.0.26100.0\\',
    VSCMD_ARG_TGT_ARCH: 'x64',
    PATH: 'C:\\a',
  };
  const windows = { machine: 'win32 x64 win22', rustc: 'host: x86_64-pc-windows-msvc', ...msvc(env) };
  const linux = { ...windows, machine: 'linux x64 ubuntu24', rustc: 'host: x86_64-unknown-linux-gnu' };
  const key = (system: Record<string, string>) => cacheKey(system, ['a'], () => Buffer.from('x'));
  const others = [linux, { ...windows, ...msvc({ ...env, VCToolsVersion: '14.45' }) }];
  for (const other of others) assert.notEqual(key(other), key(windows));
  assert.equal(key({ ...windows, ...msvc({ ...env, PATH: 'D:\\b' }) }), key(windows));
  assert.throws(() => msvc({ ...env, VCToolsVersion: undefined }), /VCToolsVersion is not set/);
});

test('the names and bytes in the key are the same in each checkout, also on Windows', () => {
  for (const file of files) assert.doesNotMatch(file, /\\/);
  // `eol: lf` is for every checkout, whatever `core.autocrlf` says. A file with `-text` is never changed.
  const attributes = runGit(['check-attr', '-z', 'eol', 'text', '--', ...files]).split('\0');
  const of = new Map<string, Record<string, string>>();
  for (let i = 0; i + 2 < attributes.length; i += 3)
    of.set(attributes[i]!, { ...of.get(attributes[i]!), [attributes[i + 1]!]: attributes[i + 2]! });
  for (const file of files) assert.ok(of.get(file)!.eol === 'lf' || of.get(file)!.text === 'unset', file);
});

test('the crates come from Cargo.lock, also those that only another crate needs', () => {
  const lock = `version = 4

[[package]]
name = "bake-css-lint"
version = "0.1.0"
dependencies = [
 "bake-css",
 "serde 1.0.0",
]

[[package]]
name = "bake-css"
version = "0.1.0"
dependencies = [
 "taffy",
]

[[package]]
name = "serde"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "taffy"
version = "0.17.0"

[[package]]
name = "bake-jsi"
version = "0.1.0"
`;
  assert.deepEqual(localPackages('bake-css-lint', lock), ['bake-css', 'bake-css-lint', 'taffy']);
  assert.throws(() => localPackages('bake-frame', lock), /no package bake-frame/);
});

test('the key has the settings of cargo and every source of the crates', () => {
  for (const file of [
    'native/rust/Cargo.toml',
    'native/rust/Cargo.lock',
    '.cargo/config.toml',
    'packages/core/compat.json',
  ])
    assert.ok(files.includes(file), file);
  const crates = new Set(
    files.map((file) => /^native\/rust\/(?:crates|vendor)\/([^/]+)\//.exec(file)?.[1]).filter(Boolean),
  );
  for (const crate of ['bake-css', 'bake-css-lint', 'bake-wasm', 'bake-core', 'taffy'])
    assert.ok(crates.has(crate), crate);
});

test('a build fails when it read a file that the key does not have', () => {
  // From cargo 1.101 on a hosted runner. The list has every source in one line.
  const root = '/home/runner/work/bake-native/bake-native';
  const list =
    `${root}/native/rust/target/tools/x86_64-unknown-linux-gnu/release/bake-css-lint: ` +
    `${root}/native/rust/crates/bake-core/src/a11y/inline.rs ` +
    `${root}/native/rust/crates/bake-css-lint/src/../../../../../packages/core/compat.json ` +
    `${root}/native/rust/vendor/taffy/README.md\n`;
  const read = [
    'native/rust/crates/bake-core/src/a11y/inline.rs',
    'native/rust/vendor/taffy/README.md',
    'packages/core/compat.json',
  ];
  for (const file of read) assert.ok(files.includes(file), file);
  assert.deepEqual(missingFiles(list, files, root), []);
  for (const file of read)
    assert.deepEqual(
      missingFiles(
        list,
        files.filter((each) => each !== file),
        root,
      ),
      [file],
    );
  assert.deepEqual(missingFiles('/r/t: /r/src/a.rs /r/src/my\\ list.txt\n', ['src/a.rs'], '/r'), ['src/my list.txt']);
  // The same list on Windows, and a file there that the key does not have.
  const windows = list
    .replaceAll(`${root}/`, 'D:\\a\\bake native\\')
    .replaceAll('e n', 'e\\ n')
    .replaceAll('/rust/', '\\rust\\');
  assert.deepEqual(missingFiles(windows, files, 'D:\\a\\bake native'), []);
  assert.deepEqual(missingFiles(windows, read.slice(1), 'D:\\a\\bake native'), read.slice(0, 1));
  // Another form of the list is not taken for a complete one.
  for (const other of ['', '{"files":[]}', '/r/t:\n'])
    assert.throws(() => missingFiles(other, files, root), /no source/);
});

test('no source reads a variable while it compiles that the key does not have', () => {
  assert.deepEqual(
    sourceVariables('env!("BAKE_A") option_env!( "BAKE_B" ) env!("CARGO_MANIFEST_DIR") env!("OUT_DIR")'),
    ['BAKE_A', 'BAKE_B'],
  );
  for (const file of files.filter((file) => file.endsWith('.rs')))
    assert.deepEqual(sourceVariables(read(file).toString()), [], file);
  // A build script could read anything.
  assert.deepEqual(
    files.filter((file) => file.endsWith('/build.rs') && !file.includes('/src/')),
    [],
  );
});

test('a job goes on with its own build when the key or the files are not known', () => {
  const action = yml('actions/css-checker/action.yml');
  const step = (name: string) => action.split(/\n(?= {4}- )/).find((text) => text.includes(`name: ${name}`))!;
  assert.match(step('Restore the CSS checker'), /if: steps\.key\.outputs\.key != ''/);
  assert.match(step('Build the CSS checker'), /if: steps\.tool\.outputs\.cache-hit != 'true'\n/);
  assert.match(
    step('Save the CSS checker'),
    /steps\.build\.outputs\.checked == 'true' && steps\.key\.outputs\.key != ''/,
  );
  // `key` on a machine without the tools that it asks: a warning, no key, no error.
  const file = join(mkdtempSync(join(tmpdir(), 'css-lint-key-')), 'output');
  writeFileSync(file, '');
  const env = { ...process.env, GITHUB_OUTPUT: file, PATH: dirname(file) };
  const run = spawnSync(process.execPath, ['tools/ci-css-lint.ts', 'key'], { cwd: repoRoot, env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^::warning title=CSS checker not cached::the key is not known/);
  assert.equal(readFileSync(file, 'utf8'), '');
});

test('only the exact key is used, and the action saves and restores the same file', () => {
  const action = yml('actions/css-checker/action.yml');
  assert.doesNotMatch(action, /restore-keys/);
  assert.deepEqual(
    [...action.matchAll(/^ +path: (.+)$/gm)].map(([, path]) => path),
    [dirname(CACHED), dirname(CACHED)],
  );
  assert.match(
    action,
    /if: steps\.tool\.outputs\.cache-hit != 'true'\n +(?:#.+\n +)?shell: pwsh\n +run: node tools\/ci-css-lint\.ts build/,
  );
});

test('the summary of a job says where its tool is from', () => {
  assert.equal(origin('css-lint-1', true), 'CSS checker: from the cache, css-lint-1\n');
  assert.equal(origin('css-lint-1', false), 'CSS checker: built, css-lint-1\n');
  assert.equal(origin('', false), 'CSS checker: built, no key\n');
  const use = yml('actions/css-checker/action.yml')
    .split(/\n(?= {4}- )/)
    .at(-1)!;
  assert.match(use, /KEY: \$\{\{ steps\.key\.outputs\.key \}\}\n +HIT: \$\{\{ steps\.tool\.outputs\.cache-hit \}\}/);
  assert.match(use, /run: node tools\/ci-css-lint\.ts use\n/);
});

test('pnpm check skips its build only for a tool that a CI job gave with its key', () => {
  const { BAKE_CSS_LINT: _tool, BAKE_CSS_LINT_KEY: _key, ...rest } = process.env;
  const check = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ['tools/check.ts', '--only', 'native-tools', ...args], {
      cwd: repoRoot,
      env: { ...rest, ...env },
      encoding: 'utf8',
    });
  const file = join(mkdtempSync(join(tmpdir(), 'check-steps-')), 'steps.json');
  const builds = (env: Record<string, string>) => {
    check(['--print-steps', file], env);
    return JSON.stringify(JSON.parse(readFileSync(file, 'utf8'))['native-tools']).includes('"--bin"');
  };
  assert.ok(builds({}));
  assert.ok(builds({ BAKE_CSS_LINT: process.execPath }));
  assert.ok(!builds({ BAKE_CSS_LINT: process.execPath, BAKE_CSS_LINT_KEY: 'css-lint-1' }));

  const given = check(['--no-cache'], { BAKE_CSS_LINT: process.execPath, BAKE_CSS_LINT_KEY: 'css-lint-1' });
  assert.equal(given.status, 0, given.stdout + given.stderr);
  assert.ok(given.stdout.includes(`not built, this CI job gave ${process.execPath} (css-lint-1)`), given.stdout);
  assert.equal(check(['--no-cache'], { BAKE_CSS_LINT: '/none', BAKE_CSS_LINT_KEY: 'css-lint-1' }).status, 1);
});

test('a job takes the tool before its first test or build', () => {
  const jobs = ['fail-closed-and-oracles.yml', 'parity.yml', 'scaffold.yml', 'support-list.yml'].flatMap((name) =>
    yml(`workflows/${name}`)
      .split(/\n(?=  [\w-]+:\n)/)
      .filter((job) => job.includes('actions/css-checker')),
  );
  assert.ok(jobs.length > 5);
  for (const job of jobs) {
    const before = job.slice(0, job.indexOf('actions/css-checker'));
    assert.doesNotMatch(before, /vitest run|ci-tests-cli\.ts run|pnpm check(?! --only js-build)|check-catalog/, job.slice(0, 40));
  }
});

test('a release builds the tool itself', () => {
  const readers = ['fail-closed-and-oracles.yml', 'parity.yml', 'scaffold.yml', 'support-list.yml'];
  for (const name of readdirSync(join(repoRoot, '.github/workflows'))) {
    const uses = /actions\/css-checker|ci-css-lint/.test(yml(`workflows/${name}`));
    assert.equal(uses, readers.includes(name), name);
  }
  assert.doesNotMatch(read('tools/release/build-toolchain.ts').toString(), /ci-css-lint/);
});
