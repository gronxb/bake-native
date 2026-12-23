// The notices of a FormatJS SDK (tools/release/formatjs-notices.ts), on made-up libraries: what is inside a library
// has an entry in the version that was built, and a file that nothing accounts for stops the release.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import type { NoticeComponent } from '../../packages/cli/src/notices.ts';
import {
  classify,
  cldrComponent,
  crateComponent,
  crateLabels,
  formatjsComponent,
  libraryComponents,
  llvmLicense,
  packageLicense,
  type Library,
} from './formatjs-notices.ts';

const TOP = 'formatjs_intl_hermes_uncompiled';
const built = (crate: string) => `${TOP}.${crate}-183194977.${crate}.4bb794d0f4e84998-cgu.0.rcgu.o.rcgu.o`;
const std = (crate: string) => `${TOP}.${crate}-63f1fc50a15d526f.${crate}.986fb0d9774b7269-cgu.0.rcgu.o.rcgu.o`;
const OWN = `${TOP}.${TOP}.922275010fcc9ee7-cgu.0.rcgu.o`;
const label = (name: string, version: string) => `@@rules_rs++crate+crates__${name}-${version}//:${name} (0a1b2c3)`;

const crates = { 'serde-lite': ['1.0.2', 'MIT OR Apache-2.0'], icu_data: ['2.4.0', 'Unicode-3.0'] } as const;
const registry = 'registry+https://github.com/rust-lang/crates.io-index';
const lock = [
  '[[package]]\nname = "formatjs_intl_hermes"\nversion = "0.5.5"\n',
  '[[package]]\nname = "formatjs-temporal"\nversion = "0.1.0"\n',
  ...Object.entries(crates).map(
    ([name, [version]]) =>
      `[[package]]\nname = "${name}"\nversion = "${version}"\nsource = "${registry}"\nchecksum = "sum-of-${name}"\n`,
  ),
].join('\n');
const LLVM = `The LLVM Project is under the Apache License v2.0 with LLVM Exceptions:\n====\nApache\n---- LLVM Exceptions to the Apache 2.0 License ----\nend\n\n====\n`;

/** The unpacked archive of a crate; `license: null` leaves its license out. */
function archive(name: string, version: string, license: string | null, lib = '') {
  const dir = mkdtempSync(join(tmpdir(), 'bake-crate-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'));
  writeFileSync(
    join(dir, 'Cargo.toml'),
    `[package]\nname = "${name}"\nversion = "${version}"\n${license ? `license = "${license}"\n` : ''}\n${lib}`,
  );
  if (license) writeFileSync(join(dir, 'LICENSE'), `Copyright of ${name}`);
  return dir;
}

const entry = (name: string, version: string, text = `Copyright of ${name}`): NoticeComponent => ({
  name,
  version,
  license: 'MIT',
  url: '',
  where: ['lib/'],
  texts: [{ title: 'LICENSE', text }],
});

const library = (over: Partial<Library> = {}): Library => ({
  platform: 'android',
  deps: [label('serde-lite', '1.0.2'), label('icu_data', '2.4.0'), '//crates/intl_hermes:without_compiled_data'].join(
    '\n',
  ),
  members: {
    'aarch64-linux-android': [
      OWN,
      built('serde_lite'),
      built('formatjs_temporal'),
      std('std'),
      std('gimli'),
      std('object'),
      'ios.cpp.o',
    ],
  },
  lock,
  unpack: async (name, version, checksum) => {
    assert.equal(checksum, `sum-of-${name}`);
    return archive(name, version, crates[name as keyof typeof crates][1]);
  },
  std: [entry('Rust standard library', '1.98.0', '📦 gimli-0.32.3\n'), entry('object', '0.37.3')],
  own: [
    formatjsComponent('2.3.3', 'MIT text', ['name = "intl_b"\nlicense = "BSD-3-Clause"\n']),
    cldrComponent('49.0.0', 'Unicode text'),
  ],
  libcxx: { ndk: '27.1.1', notice: `====\n${LLVM}${LLVM}`, members: ['ios.cpp.o'] },
  ...over,
});
const names = (components: NoticeComponent[]) => components.map((c) => `${c.name} ${c.version}`);

test('every part of a library has an entry in the version that was built', async () => {
  const expected = [
    'FormatJS Hermes Intl 2.3.3',
    'icu_data 2.4.0',
    'LLVM libc++ (C++ standard library) (Android NDK 27.1.1)',
    'object 0.37.3',
    'Rust standard library 1.98.0',
    'serde-lite 1.0.2',
    'Unicode CLDR language data 49.0.0',
  ];
  const android = await libraryComponents(library());
  assert.deepEqual(names(android), expected);
  assert.deepEqual(android.find((c) => c.name === 'serde-lite')!.texts, [
    { title: 'LICENSE', text: 'Copyright of serde-lite' },
  ]);
  assert.equal(packageLicense(android), 'MIT AND Apache-2.0 WITH LLVM-exception AND BSD-3-Clause AND Unicode-3.0');
  // An Apple library has no libc++ of its own: the system has it.
  const apple = library({ platform: 'apple', libcxx: undefined });
  apple.members = { 'aarch64-apple-ios': [OWN, built('serde_lite'), std('std')] };
  assert.deepEqual(
    names(await libraryComponents(apple)),
    expected.filter((name) => !name.startsWith('LLVM')),
  );
});

test('a part without an entry stops the release', async () => {
  const members = (...extra: string[]) => ({ slice: [OWN, ...extra] });
  const rejects = (over: Partial<Library>, message: RegExp) =>
    assert.rejects(libraryComponents(library(over)), message);
  await rejects(
    { members: members(built('surprise')) },
    /slice: the crate surprise is in the library and not in Bazel's list/,
  );
  await rejects({ members: members(std('memchr')) }, /slice: memchr of the Rust standard library has no notice/);
  await rejects(
    { members: members('zlib.cpp.o') },
    /slice: Files in the library that no component accounts for: zlib\.cpp\.o/,
  );
  await rejects({ platform: 'apple', members: members('ios.cpp.o') }, /no component accounts for: ios\.cpp\.o/);
  await rejects({ members: { slice: [std('std')] } }, /slice: the library has no FormatJS code/);
  await rejects({ members: {} }, /No library/);
  await rejects({ deps: '//crates/intl_hermes' }, /Bazel names no crate/);
  await rejects(
    { deps: label('serde-lite', '1.0.3') },
    /serde-lite@1\.0\.3 is not a crates\.io crate of FormatJS's Cargo\.lock/,
  );
  await rejects(
    { unpack: async (name, version) => archive(name, version, null) },
    /icu_data 2\.4\.0: no license declared/,
  );
  await rejects(
    { unpack: async (name, version) => archive(name, version, 'GPL-3.0-only') },
    /GPL-3\.0-only.*allowlist/,
  );
});

test('a file that nothing accounts for stops the release for every target', async () => {
  const targets = {
    android: ['aarch64-linux-android', 'armv7-linux-androideabi', 'x86_64-linux-android'],
    apple: ['aarch64-apple-ios', 'aarch64-apple-ios-sim', 'aarch64-apple-darwin'],
    windows: ['x86_64-pc-windows-msvc'],
  } as const;
  const build = readFileSync(join(import.meta.dirname, 'formatjs-build.sh'), 'utf8');
  for (const [platform, triples] of Object.entries(targets) as [Library['platform'], readonly string[]][]) {
    // The script checks these targets, and no others.
    assert.ok(build.includes(`    ${platform}) slices=(${triples.join(' ')}) ;;`), platform);
    const known = [OWN, built('serde_lite'), std('std')];
    const all = Object.fromEntries(triples.map((triple) => [triple, known]));
    await libraryComponents(library({ platform, members: all }));
    for (const triple of triples)
      for (const file of ['surprise.o', 'surprise.obj', built('surprise'), std('surprise')])
        await assert.rejects(
          libraryComponents(library({ platform, members: { ...all, [triple]: [...known, file] } })),
          (error: Error) => error.message.includes(`✗ ${triple}: `) && error.message.includes('surprise'),
        );
  }
});

test('FormatJS itself: both licenses as written, and a note where it ships no text', () => {
  const toml = (name: string, license: string) => `[package]\nname = "${name}"\nlicense = "${license}"\n`;
  const own = formatjsComponent('2.3.3', 'MIT text', [
    toml('intl_b', 'BSD-3-Clause'),
    toml('tools', 'MIT'),
    toml('intl_a', 'BSD-3-Clause'),
  ]);
  assert.equal(own.license, 'MIT AND BSD-3-Clause');
  assert.deepEqual(own.texts, [
    { title: 'LICENSE.md of the FormatJS Hermes SDK', text: 'MIT text' },
    {
      title: 'Note on BSD-3-Clause',
      text: 'The Cargo.toml of these Rust crates of FormatJS names BSD-3-Clause. FormatJS ships no text of that license with them, so none is given here: intl_a, intl_b',
    },
  ]);
});

test('the files of a library, and the crates in the labels of Bazel', () => {
  const found = classify([
    OWN,
    `${TOP}.deqyxnapxyahurimmagugbat1.rcgu.o`,
    built('hashbrown'),
    std('hashbrown'),
    '45c91108d938afe8-absvdi2.o',
    'KERNEL32.dll',
    `48319d3f056c3c13-d.${built('icu_data').slice(TOP.length + 1)}`,
  ]);
  assert.deepEqual([...found.crates], ['formatjs_intl_hermes', 'hashbrown', 'icu_data']);
  assert.deepEqual([...found.std], ['hashbrown', 'compiler_builtins']);
  assert.equal(found.libcxx, false);
  assert.deepEqual(
    [
      ...crateLabels(
        [
          label('icu_locale_core', '2.4.0'),
          label('proc-macro2', '1.0.1'),
          label('wasi', '0.11.0+wasi-0.2'),
          '@@rules_rs++crate+crates//:serde',
          '@@rules_rs++crate+cbindgen_crates__clap-4.0.0//:clap',
        ].join('\n'),
      ),
    ],
    ['icu_locale_core@2.4.0', 'proc-macro2@1.0.1', 'wasi@0.11.0+wasi-0.2'],
  );
});

test('a crate: its library name, a text of our own where it has none, and where MPL-2.0 source is', () => {
  const lib = crateComponent(archive('a-b', '1.0.0', 'MIT', '[lib]\npath = "x.rs"\nname = "other"\n'), 'a-b', '1.0.0');
  assert.equal(lib.lib, 'other');
  const bare = archive('c', '1.0.0', 'MIT');
  rmSync(join(bare, 'LICENSE'));
  assert.match(crateComponent(bare, 'c', '1.0.0').texts[0]!.text, /Permission is hereby granted/);
  assert.match(crateComponent(archive('d', '1.0.0', 'MPL-2.0'), 'd', '1.0.0').source!, /crates\/d\/d-1\.0\.0\.crate/);
});

test("the LLVM license is the first one in the NDK's notices, or the release stops", () => {
  assert.equal(llvmLicense(`====\n${LLVM}${LLVM}`), LLVM.replace(/\n====\n$/, '\n'));
  assert.throws(() => llvmLicense('other'), /does not have the license of the LLVM project/);
});
