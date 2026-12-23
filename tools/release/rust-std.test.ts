// The Rust standard library in the notices (tools/release/rust-std.ts): Rust's own notice leaves out some of the
// crates inside it, so every crate must be named by that notice or by an entry of its own.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { componentProblems, run } from './licenses.ts';
import { rustStd, unnamedStdCrates } from './rust-std.ts';

const host = run('rustc', ['-vV']).match(/^host: (.+)$/m)![1]!;
const lib = join(run('rustc', ['--print', 'sysroot']).trim(), 'lib/rustlib', host, 'lib');
const hasSource = existsSync(join(lib, '../../src/rust/library/vendor'));
/** Rust's own crates: its notice covers its whole source tree. */
const RUST =
  /^(alloc|compiler_builtins|core|panic_\w+|proc_macro|profiler_builtins|rustc_std_workspace_\w+|std|std_detect|sysroot|test|unwind)$/;

// CI installs rust-src, so there it never skips.
test.runIf(hasSource || process.env.CI)("every crate in the toolchain's standard library is named", () => {
  const components = rustStd(['bin/tool']);
  const named = [
    ...components.map((c) => c.name),
    ...[...components[0]!.texts[0]!.text.matchAll(/📦 (\S+)-\d+\.\d+\.\d+/g)].map((m) => m[1]!),
  ].map((name) => name.replaceAll('-', '_'));
  const crates = readdirSync(lib).flatMap((file) => file.match(/^lib(\w+)-[0-9a-f]+\.rlib$/)?.[1] ?? []);
  assert.ok(crates.includes('std') && crates.includes('addr2line'));
  assert.deepEqual(
    crates.filter((name) => !RUST.test(name) && !named.includes(name)),
    [],
  );
  assert.deepEqual(componentProblems(components), []);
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

test('a crate that Rust does not name in its version gets an entry with its own license text', () => {
  const ids = (notice: string) => unnamedStdCrates(library(), notice, ['a']).map((c) => `${c.name} ${c.version}`);
  assert.deepEqual(ids(''), ['zip 1.1.0', 'trace 2.0.0']);
  assert.deepEqual(ids('📦 trace-2.0.0\n  License: MIT\n'), ['zip 1.1.0']);
  assert.deepEqual(ids('📦 trace-2.0.0\n📦 zip-1.0.9\n'), ['zip 1.1.0'], 'another version is another crate');
  assert.deepEqual(unnamedStdCrates(library(), '📦 trace-2.0.0\n', ['a']), [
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

test('without rust-src notices are not written, and a check says that it did not look', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-sysroot-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const rustc = [
    process.execPath,
    '-e',
    `console.log(process.argv.includes('--version') ? 'rustc 1.0.0' : ${JSON.stringify(root)})`,
    '--',
  ];
  assert.throws(() => rustStd(['a'], { rustc }), /rustup component add rust-src/);
  const notes: string[] = [];
  assert.deepEqual(
    rustStd(['a'], { rustc, strict: false, notes }).map((c) => c.version),
    ['1.0.0'],
  );
  assert.match(notes.join(), /rustup component add rust-src/);
});
