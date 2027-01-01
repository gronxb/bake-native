// The cached CSS checker of CI is the one that a build would give: its key has every input.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'vitest';
import {
  BUILD,
  buildVariables,
  CACHED,
  cacheKey,
  crateLists,
  inputFiles,
  localPackages,
  missingInputs,
} from './ci-css-lint.ts';
import { repoRoot } from './ci-github.ts';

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
  };
  const others = {
    CARGO_TARGET_DIR: '/a',
    CARGO_BUILD_BUILD_DIR: '/b',
    CARGO_HOME: '/c',
    CARGO_TERM_COLOR: 'never',
    PATH: '/d',
  };
  assert.deepEqual(buildVariables({ ...others, ...env }), env);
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

test('a build fails when it read a file or a variable that the key does not have', () => {
  const root = '/repo';
  const dep = (...paths: string[]) =>
    `/out/release/bake-css-lint: ${paths.map((path) => `${root}/${path}`).join(' ')}\n`;
  assert.deepEqual(
    missingInputs([dep('a/src/lib.rs', 'a/src/my\\ list.txt')], ['a/src/lib.rs', 'a/src/my list.txt'], root),
    [],
  );
  assert.deepEqual(missingInputs([dep('a/src/lib.rs', 'packages/core/src/ui/ui.css')], ['a/src/lib.rs'], root), [
    'packages/core/src/ui/ui.css',
  ]);
  assert.deepEqual(
    missingInputs(['# env-dep:OUT_DIR=/out\n# env-dep:CARGO_PKG_VERSION=1\n# env-dep:BAKE_MODE=fast\n'], [], root),
    ['the variable BAKE_MODE'],
  );
  // Each source of this repository that a key could forget.
  const sources = files.filter((file) => file.endsWith('.rs'));
  for (const file of sources.slice(0, 20)) {
    assert.deepEqual(
      missingInputs(
        [dep(...sources)],
        files.filter((each) => each !== file),
        root,
      ),
      [file],
    );
  }
});

test('the lists of the crates are found in each layout of cargo, and a build without them fails', () => {
  const folder = mkdtempSync(join(tmpdir(), 'crate-lists-'));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  write('deps/serde-1.d', 'serde');
  assert.throws(() => crateLists(folder), /cargo keeps them elsewhere/);
  write('deps/bake_css_lint-1.d', 'old');
  write('build/bake-css-lint/2/out/bake_css_lint-2.d', 'new');
  assert.deepEqual(crateLists(folder).sort(), ['new', 'old', 'serde']);
});

test('only the exact key is used, and the action saves and restores the same file', () => {
  const action = yml('actions/css-checker/action.yml');
  assert.doesNotMatch(action, /restore-keys/);
  assert.deepEqual(
    [...action.matchAll(/^ +path: (.+)$/gm)].map(([, path]) => path),
    [CACHED, CACHED],
  );
  assert.match(
    action,
    /if: steps\.tool\.outputs\.cache-hit != 'true'\n +shell: bash\n +run: node tools\/ci-css-lint\.ts build/,
  );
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

test('a release builds the tool itself', () => {
  const readers = ['fail-closed-and-oracles.yml', 'parity.yml', 'scaffold.yml', 'support-list.yml'];
  for (const name of readdirSync(join(repoRoot, '.github/workflows'))) {
    const uses = /actions\/css-checker|ci-css-lint/.test(yml(`workflows/${name}`));
    assert.equal(uses, readers.includes(name), name);
  }
  assert.doesNotMatch(read('tools/release/build-toolchain.ts').toString(), /ci-css-lint/);
});
