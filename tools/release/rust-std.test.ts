// The Rust standard library in the notices (tools/release/rust-std.ts): Rust's own notice leaves out some of the
// crates inside it, so every crate must be named by that notice or by an entry of its own.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { componentProblems, run } from './licenses.ts';
import { crateName, rustStd, type StdBuild, targetCrates, unnamedStdCrates } from './rust-std.ts';

const rustlib = join(run('rustc', ['--print', 'sysroot']).trim(), 'lib/rustlib');
const hasSource = existsSync(join(rustlib, 'src/rust/library/vendor'));
const installed = readdirSync(rustlib).filter((triple) => targetCrates(rustlib, triple));
/** Rust's own crates: its notice covers its whole source tree. */
const RUST =
  /^(alloc|compiler_builtins|core|panic_\w+|proc_macro|profiler_builtins|rustc_std_workspace_\w+|std|std_detect|sysroot|test|unwind|windows_link)$/;

// CI installs rust-src, so there it never skips.
test.runIf(hasSource || process.env.CI)("every crate in each installed target's standard library is named", () => {
  assert.ok(installed.length);
  for (const triple of installed) {
    const [std, ...rest] = rustStd([{ where: 'bin/tool', triples: [triple] }]);
    const own = rest.map((c) => crateName(c.name));
    const named = [...std!.texts[0]!.text.matchAll(/📦 (\S+)-\d+\.\d+\.\d+/g)].map((m) => crateName(m[1]!));
    const crates = readdirSync(join(rustlib, triple, 'lib')).flatMap(
      (file) => file.match(/^lib(\w+)-[0-9a-f]+\.rlib$/)?.[1] ?? [],
    );
    assert.deepEqual(
      crates.filter((name) => !RUST.test(name) && !named.includes(name) && !own.includes(name)),
      [],
      triple,
    );
    assert.deepEqual(
      own.filter((name) => !crates.includes(name)),
      [],
      `${triple}: named although the target does not have it`,
    );
    assert.deepEqual(componentProblems([std!, ...rest]), []);
  }
});

/** library/ of rust-src: std uses trace, which uses zip; tests is no part of std. */
function library() {
  const dir = mkdtempSync(join(tmpdir(), 'bake-std-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const entry = (name: string, version: string, deps: string[] = []) =>
    `[[package]]\nname = "${name}"\nversion = "${version}"\ndependencies = [\n${deps.map((d) => ` "${d}",\n`).join('')}]\n`;
  writeFileSync(
    join(dir, 'Cargo.lock'),
    [
      entry('std', '0.0.0', ['core', 'trace', 'zip 1.1.0']),
      entry('core', '0.0.0'),
      entry('trace', '2.0.0', ['zip 1.1.0']),
      entry('zip', '1.1.0'),
      entry('tests', '3.0.0'),
    ].join('\n'),
  );
  for (const id of ['trace-2.0.0', 'zip-1.1.0', 'tests-3.0.0']) {
    mkdirSync(join(dir, 'vendor', id), { recursive: true });
    writeFileSync(join(dir, 'vendor', id, 'Cargo.toml'), `[package]\nlicense = "MIT"\n`);
    writeFileSync(join(dir, 'vendor', id, 'LICENSE'), `Copyright of ${id}`);
  }
  return dir;
}

/** The library files of two targets: b has no trace. */
const LINKED: Record<string, string[]> = { a: ['std', 'core', 'trace', 'zip'], b: ['std', 'core', 'zip'] };
const linked = (triple: string) => new Set(LINKED[triple]);

test('a crate that Rust does not name in its version gets an entry with its own license text', () => {
  const builds = [{ where: 'a', triples: ['a'] }];
  const ids = (notice: string) =>
    unnamedStdCrates(library(), notice, builds, linked).map((c) => `${c.name} ${c.version}`);
  assert.deepEqual(ids(''), ['zip 1.1.0', 'trace 2.0.0']);
  assert.deepEqual(ids('📦 trace-2.0.0\n  License: MIT\n'), ['zip 1.1.0']);
  assert.deepEqual(ids('📦 trace-2.0.0\n📦 zip-1.0.9\n'), ['zip 1.1.0'], 'another version is another crate');
  assert.deepEqual(unnamedStdCrates(library(), '📦 trace-2.0.0\n', builds, linked), [
    {
      name: 'zip',
      version: '1.1.0',
      license: 'MIT',
      url: 'https://crates.io/crates/zip/1.1.0',
      where: ['a'],
      texts: [{ title: 'LICENSE', text: 'Copyright of zip-1.1.0' }],
    },
  ]);
});

test('a crate is named only for the files whose target links it', () => {
  const at = (...builds: StdBuild[]) =>
    unnamedStdCrates(library(), '', builds, linked).map((c) => `${c.name}: ${c.where.join()}`);
  assert.deepEqual(at({ where: 'tool.exe', triples: ['b'] }), ['zip: tool.exe']);
  assert.deepEqual(at({ where: 'tool', triples: ['a'] }, { where: 'app', triples: ['b'] }), [
    'zip: app,tool',
    'trace: tool',
  ]);
  assert.deepEqual(at({ where: ['x', 'y'], triples: ['b', 'a'] }), ['zip: x,y', 'trace: x,y']);
  // A library file that rust-src does not know: another Rust version's sources.
  assert.throws(
    () => unnamedStdCrates(library(), '', [{ where: 'a', triples: ['a'] }], () => new Set(['std', 'new_crate'])),
    /does not list new_crate/,
  );
});

test('without rust-src or a target notices are not written, and a check says that it did not look', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-sysroot-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const rustc = [
    process.execPath,
    '-e',
    `console.log(process.argv.includes('--version') ? 'rustc 1.0.0' : ${JSON.stringify(root)})`,
    '--',
  ];
  const builds = [{ where: 'a', triples: ['one-target', 'other-target'] }];
  const target = (triple: string) => {
    mkdirSync(join(root, 'lib/rustlib', triple, 'lib'), { recursive: true });
    writeFileSync(join(root, 'lib/rustlib', triple, 'lib/libstd-0a.rlib'), '');
  };
  target('one-target');
  assert.throws(
    () => rustStd(builds, { rustc }),
    /no rust-src \(rustup component add rust-src\) and no other-target \(rustup target add other-target\)$/,
  );
  mkdirSync(join(root, 'lib/rustlib/src/rust/library/vendor'), { recursive: true });
  assert.throws(() => rustStd(builds, { rustc }), /has no other-target \(rustup target add other-target\)$/);
  rmSync(join(root, 'lib/rustlib/src'), { recursive: true });
  target('other-target');
  const notes: string[] = [];
  assert.deepEqual(
    rustStd(builds, { rustc, strict: false, notes }).map((c) => c.version),
    ['1.0.0'],
  );
  assert.match(notes.join(), /rustup component add rust-src/);
});
