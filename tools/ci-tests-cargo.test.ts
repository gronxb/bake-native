import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { type CargoSystem, cargoTargets, parseToml, rustFilesRun, rustTokens } from './ci-tests-cargo.ts';

describe('what cargo test compiles', () => {
  const WORKSPACE = '[workspace]\nmembers = ["crates/*"]\nexclude = ["vendor/v"]';
  const TEST = '#[test]\nfn t() {}';
  /** The files that `cargo test <args>` runs in a workspace with the package `a` and the given files. */
  const ran = (files: Record<string, string>, args = '--workspace', system: CargoSystem = 'darwin') => {
    const all: Record<string, string> = {
      'Cargo.toml': WORKSPACE,
      'crates/a/Cargo.toml': '[package]\nname = "a"',
      ...files,
    };
    const manifests = Object.entries(all).filter(([path]) => path.endsWith('Cargo.toml'));
    const rust = Object.keys(all).filter((path) => path.endsWith('.rs'));
    return [
      ...rustFilesRun(
        ['test', '--manifest-path', 'Cargo.toml', ...args.split(' ')],
        system,
        new Map(manifests.map(([path, text]) => [path, parseToml(path, text)])),
        rust,
        { has: (file) => rust.includes(file), tokens: (file) => rustTokens(all[file]!) },
      ),
    ];
  };
  const lib = (text: string) => ({ 'crates/a/src/lib.rs': text });
  /** The package `a` with the test file `tests/t.rs` that has its own `main`. */
  const own = (text: string) => ({
    'crates/a/Cargo.toml': '[package]\nname = "a"\n[[test]]\nname = "t"\nharness = false',
    'crates/a/tests/t.rs': text,
  });

  test('follows the modules of each target', () => {
    const files = {
      ...lib('mod one;\nmod two { mod deep; }\n#[path = "odd/place.rs"]\nmod three;\ninclude!("part.rs");'),
      'crates/a/src/one.rs': `mod inner;\n${TEST}`,
      'crates/a/src/one/inner.rs': TEST,
      'crates/a/src/two/deep/mod.rs': TEST,
      'crates/a/src/odd/place.rs': TEST,
      'crates/a/src/part.rs': TEST,
      'crates/a/src/lost.rs': TEST,
      'crates/a/src/bin/tool.rs': TEST,
      'crates/a/tests/whole.rs': '#[tokio::test(flavor = "x")]\nasync fn t() {}',
      'crates/a/examples/shown.rs': TEST,
    };
    const not = ['crates/a/src/lost.rs', 'crates/a/examples/shown.rs', 'crates/a/src/lib.rs'];
    assert.deepEqual(
      ran(files).sort(),
      Object.keys(files)
        .filter((f) => !not.includes(f))
        .sort(),
    );
  });

  test('a cfg for another system takes a file out, at each place it can stand', () => {
    const windows = '#[cfg(target_os = "windows")]\n';
    assert.deepEqual(ran({ 'crates/a/tests/t.rs': `#![cfg(windows)]\n${TEST}` }), []);
    assert.deepEqual(ran(lib(windows + TEST)), []);
    assert.deepEqual(ran(lib(`${windows}mod tests { ${TEST} }`)), []);
    assert.deepEqual(ran({ ...lib(`${windows}mod m;`), 'crates/a/src/m.rs': TEST }), []);
    assert.deepEqual(
      ran(lib(`#[cfg(all(test, not(windows), any(target_os = "macos", windows)))]\nmod tests { ${TEST} }`)),
      ['crates/a/src/lib.rs'],
    );
    assert.deepEqual(ran(lib(`#[cfg(target_os = "macos")]\n${TEST}`), '--workspace', 'linux'), []);
    assert.deepEqual(ran(lib(`#[test]\n#[ignore = "slow"]\nfn t() {}`)), []);
    const both = lib(`${windows}mod a;\n#[cfg(unix)]\nmod b;`);
    const files = { ...both, 'crates/a/src/a.rs': TEST, 'crates/a/src/b.rs': TEST };
    assert.deepEqual(ran(files, '--workspace', 'win32'), ['crates/a/src/a.rs']);
    assert.deepEqual(ran(files), ['crates/a/src/b.rs']);
    // One test that runs is enough, and a cfg ends with its item.
    assert.deepEqual(ran(lib(`${windows}fn f() { g() }\n${windows}use x::y;\n${TEST}`)).length, 1);
  });

  test('a target with test = false runs only by its name, and then alone', () => {
    const files = {
      'crates/a/Cargo.toml': '[package]\nname = "a"\n[[test]]\nname = "shown"\ntest = false',
      ...lib(TEST),
      'crates/a/tests/shown.rs': TEST,
      'crates/a/tests/other/main.rs': TEST,
    };
    assert.deepEqual(ran(files).sort(), ['crates/a/src/lib.rs', 'crates/a/tests/other/main.rs']);
    assert.deepEqual(ran(files, '-p a --test shown'), ['crates/a/tests/shown.rs']);
    // A program with that name is no test target.
    assert.deepEqual(ran({ ...files, 'crates/a/src/bin/shown.rs': TEST }, '-p a --test shown'), [
      'crates/a/tests/shown.rs',
    ]);
    assert.deepEqual(ran(files, '-p a --test other'), ['crates/a/tests/other/main.rs']);
    assert.throws(() => ran(files, '-p a --test gone'), /cannot run the test gone/);
  });

  test('a package outside the workspace is tested by its own manifest', () => {
    const v = '[package]\nname = "v"\n[dependencies.maker]\nversion = "1"\noptional = true';
    const files = {
      ...lib(TEST),
      'vendor/v/Cargo.toml': v,
      'vendor/v/src/lib.rs': `#![cfg_attr(feature = "maker", doc = "x")]\n#[cfg(feature = "maker")]\nmod m;\n${TEST}`,
      'vendor/v/src/m.rs': TEST,
    };
    assert.deepEqual(ran(files, '--manifest-path vendor/v/Cargo.toml'), ['vendor/v/src/lib.rs']);
  });

  // Each is a file with a test that no command runs. All of it is read for a Mac.
  const package_ = '[package]\nname = "a"\n';
  test.each<[string, Record<string, string>]>([
    ['autotests = false', { 'crates/a/Cargo.toml': `${package_}autotests = false`, 'crates/a/tests/t.rs': TEST }],
    ['autobins = false', { 'crates/a/Cargo.toml': `${package_}autobins = false`, 'crates/a/src/bin/b.rs': TEST }],
    [
      'the library is in another place',
      { 'crates/a/Cargo.toml': `${package_}[lib]\npath = "src/new.rs"`, 'crates/a/src/new.rs': '', ...lib(TEST) },
    ],
    ['its own main in a file for Windows', own('#![cfg(windows)]\nfn main() { run() }')],
    ['not(unix)', lib(`#[cfg(not(unix))]\n${TEST}`)],
    ['all() with one that does not hold', lib(`#[cfg(all(unix, windows))]\n${TEST}`)],
    ['a release build', lib(`#[cfg(not(debug_assertions))]\n${TEST}`)],
    ['panic = "abort"', lib(`#[cfg(panic = "abort")]\n${TEST}`)],
    ['32 bit', lib(`#[cfg(target_pointer_width = "32")]\n${TEST}`)],
    ['a Mac with an Intel processor', lib(`#[cfg(target_arch = "x86_64")]\n${TEST}`)],
    ['docs.rs', lib(`#[cfg(docsrs)]\n${TEST}`)],
    ['no system of Apple', lib(`#[cfg(not(target_vendor = "apple"))]\n${TEST}`)],
    ['a block for Windows', lib(`#[cfg(windows)]\nconst _: () = { ${TEST} };`)],
    [
      'include! in a module for Windows',
      { ...lib('#[cfg(windows)]\nmod m { include!("p.rs"); }'), 'crates/a/src/p.rs': TEST },
    ],
    ['a comment in a comment', lib(`/* /* */ ${TEST} */`)],
    ['a macro that nothing uses', lib(`macro_rules! gone { ($n:ident) => { #[test]\nfn $n() {} }; }`)],
  ])('runs no test: %s', (_, files) => assert.deepEqual(ran(files), []));

  test('a macro that the file uses makes its tests', () => {
    const text = 'macro_rules! each { ($n:ident) => { #[test]\nfn $n() {} }; }\neach!(one);';
    assert.deepEqual(ran(lib(text)), ['crates/a/src/lib.rs']);
  });

  test('the root of a test target does not run because of a test in its module', () => {
    const files = {
      'crates/a/tests/c/main.rs': 'mod m;\n#[test]\n#[ignore]\nfn t() {}',
      'crates/a/tests/c/m.rs': TEST,
    };
    assert.deepEqual(ran(files), ['crates/a/tests/c/m.rs']);
    // One that only names modules does.
    assert.deepEqual(ran({ ...files, 'crates/a/tests/c/main.rs': 'mod m;' }).sort(), Object.keys(files).sort());
  });

  test('comments, strings and characters are no code', () => {
    assert.deepEqual(ran(lib(`// ${TEST.replace('\n', ' ')}\n/* ${TEST} */\nconst A: &str = r#"" ${TEST} {"#;`)), []);
    assert.deepEqual(
      ran(lib(`const B: char = '{'; const C: &str = "\\"{"; fn f<'a>(x: &'a str) {}\n${TEST}`)).length,
      1,
    );
  });

  test('a feature counts when the run or a user of the package turns it on', () => {
    const a = '[package]\nname = "a"\n[features]\nextra = []';
    const files = { 'crates/a/Cargo.toml': a, ...lib(`#[cfg(feature = "extra")]\nmod tests { ${TEST} }`) };
    assert.deepEqual(ran(files), []);
    assert.equal(ran(files, '-p a --features extra').length, 1);
    const user = (rest: string) => ({ ...files, 'crates/b/Cargo.toml': `[package]\nname = "b"\n${rest}` });
    const use = 'a = { path = "../a", features = ["extra"] }';
    assert.equal(ran(user(`[dependencies]\n${use}`)).length, 1);
    assert.equal(ran(user(`[dev-dependencies]\n${use}`)).length, 1);
    assert.equal(ran(user(`[target.'cfg(windows)'.dependencies]\n${use}`)).length, 0);
    assert.equal(ran(user(`[dependencies]\n${use}`), '-p a').length, 0);
    const optional = `[dependencies]\n${use.replace(' }', ', optional = true }')}\n[features]\nmore = ["dep:a"]`;
    assert.equal(ran(user(optional)).length, 0);
    assert.equal(ran(user(`${optional}\ndefault = ["more"]`)).length, 1);
    // The command does not name `h`, so its one user alone decides if its default features are on.
    const through = (more: string) => ({
      ...files,
      'crates/b/Cargo.toml': `[package]\nname = "b"\n[dependencies]\nh = { path = "../../h"${more} }`,
      'h/Cargo.toml': `[package]\nname = "h"\n${optional.replace('../a', '../crates/a')}\ndefault = ["more"]`,
    });
    assert.equal(ran(through('')).length, 1);
    assert.equal(ran(through(', default-features = false')).length, 0);
    const byDefault = { ...files, 'crates/a/Cargo.toml': `${a}\ndefault = ["extra"]` };
    assert.equal(ran(byDefault).length, 1);
    assert.equal(ran(byDefault, '-p a --no-default-features').length, 0);
  });

  test('a test target needs its features, and test = false takes it out', () => {
    const needs = (rest: string) => ({
      'crates/a/Cargo.toml': `[package]\nname = "a"\n[features]\nextra = []\n[[test]]\nname = "t"\nharness = false\n${rest}`,
      'crates/a/tests/t.rs': 'fn main() { run() }',
    });
    assert.deepEqual(ran(needs('')), ['crates/a/tests/t.rs']);
    assert.deepEqual(ran(needs('required-features = ["extra"]')), []);
    assert.equal(ran(needs('required-features = ["extra"]'), '-p a --features extra').length, 1);
    assert.deepEqual(ran(needs('test = false')), []);
    const targets = cargoTargets('crates/a/Cargo.toml', parseToml('', needs('test = false')['crates/a/Cargo.toml']), [
      'crates/a/tests/t.rs',
    ]);
    assert.deepEqual(
      targets.map((t) => [t.kind, t.path]),
      [['test', 'crates/a/tests/t.rs']],
    );
  });

  test('the command chooses packages, the library and tests by name', () => {
    const files = {
      ...lib(`mod m { ${TEST} }`),
      'crates/a/tests/t.rs': TEST,
      'vendor/v/Cargo.toml': '[package]\nname = "v"',
      'vendor/v/src/lib.rs': TEST,
    };
    assert.deepEqual(ran(files), ['crates/a/tests/t.rs', 'crates/a/src/lib.rs']);
    assert.deepEqual(ran(files, '-p a --lib -- m::t --exact'), ['crates/a/src/lib.rs']);
    assert.deepEqual(ran(files, '-p a --lib -- t --exact'), []);
    assert.throws(() => ran(files, '-p v'), /not in the workspace/);
    assert.throws(() => ran(files, '-p a --all-features'), /unknown option --all-features/);
    for (const option of ['--skip m', '--ignored', '--include-ignored'])
      assert.throws(() => ran(files, `-p a -- ${option}`), /unknown option --(?:skip|ignored|include-ignored)$/);
  });

  test('a test file without a test counts only when it has its own main', () => {
    const file = 'crates/a/tests/t.rs';
    for (const text of ['', '// later', 'fn helper() {}', 'mod m { #[cfg(windows)]\n#[test]\nfn t() {} }'])
      assert.deepEqual(ran({ [file]: text }), [], text);
    assert.deepEqual(ran(own('fn main() { run() }')), [file]);
    // The harness of Rust has the `main` then.
    assert.deepEqual(ran({ [file]: 'fn main() { run() }' }), []);
  });

  test('a main that only prints on this system runs nothing', () => {
    const file = 'crates/a/tests/t.rs';
    const only = (os: string, print: string) =>
      own(`#[cfg(target_os = "${os}")]
fn main() {
    the_test::main()
}
#[cfg(not(target_os = "${os}"))]
fn main() {
    ${print}
}
#[cfg(target_os = "${os}")]
mod the_test { pub fn main() { run() } }`);
    for (const print of ['println!("DID NOT RUN: {}", "(why)");', '// why\n eprint!("a");\n println!("b")', ''])
      for (const [os, want] of [
        ['windows', []],
        ['macos', [file]],
      ] as const)
        assert.deepEqual(ran(only(os, print)), want, `${os}: ${print}`);
    // A print that calls something, or anything beside it, may be the test.
    for (const body of ['println!("{}", check())', 'println!("start"); check()', 'if !check() { panic!() }'])
      assert.deepEqual(ran(own(`fn main() { ${body} }`)), [file], body);
    // The `main` of a module is no program.
    assert.deepEqual(ran(own('mod m { pub fn main() { run() } }')), []);
  });

  test('a package that the workspace names and excludes is an error', () => {
    const files = { 'Cargo.toml': '[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/a"]', ...lib(TEST) };
    assert.throws(() => ran(files), /crates\/a\/Cargo\.toml: the workspace names it in members and in exclude/);
  });

  test('what it does not understand is an error with the name of the file', () => {
    const at = (text: string, message: RegExp) => assert.throws(() => ran(lib(text)), message, text);
    at(`#[cfg(target_os = "widnows")]\n${TEST}`, /a\/src\/lib\.rs: unknown cfg target_os = "widnows"/);
    at(`#[cfg(loom)]\n${TEST}`, /unknown cfg loom/);
    at(`#[cfg(feature = "gone")]\n${TEST}`, /unknown cfg feature = "gone"/);
    at(`#[cfg(some(test))]\n${TEST}`, /unknown cfg some\(\)/);
    at(`#[cfg(all(test)]\n${TEST}`, /lib\.rs: cannot read/);
    at(`#[cfg_attr(windows, ignore)]\n${TEST}`, /cannot read #\[cfg_attr/);
    at(`cfg_if! { if #[cfg(windows)] { mod a; } else { mod b; } }\n${TEST}`, /cannot read cfg_if!/);
    at(`cfg_select! { windows => { ${TEST} } _ => {} }`, /cannot read cfg_select!/);
    at('mod gone;', /no file for the module gone/);
    at('mod m {', /braces do not match/);
    at('fn f() {} }', /braces do not match/);
  });

  test('a manifest that it cannot read is an error with its line', () => {
    const bad = ['name = a', 'name "a"', '[package', 'x = [1,', 'a = 1\na = 2', 'a = """x"""', 'a = 1 b = 2'];
    for (const text of bad)
      assert.throws(
        () => parseToml('crates/a/Cargo.toml', `[x]\n${text}`),
        /crates\/a\/Cargo\.toml:\d: cannot read/,
        text,
      );
    const good = `a.b = true # why
[t.'cfg(a = "#")'.d]
c = { p = "q", r = [
  "#1", # two
  "2",
] }
[[l]]
n = 1
[[l]]`;
    assert.deepEqual(parseToml('', good), {
      a: { b: true },
      t: { 'cfg(a = "#")': { d: { c: { p: 'q', r: ['#1', '2'] } } } },
      l: [{ n: 1 }, {}],
    });
  });
});
