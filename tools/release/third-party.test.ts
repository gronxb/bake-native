// The third-party notices tool (tools/release/third-party.ts): license expressions, the notices
// text, and the tables it reads, without cargo (`third-party.ts --check` runs the inventories).
//   node --test tools/release/third-party.test.ts
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { NOTICES_FORMAT, REQUIRED } from '../../packages/cli/src/notices.ts';
import { htmlToText } from './rust-std.ts';
import { packageFiles } from './stage-toolchain.ts';
import {
  ALLOWED,
  bundledAndroidRuntimeNotices,
  bundledAndroidRuntimeRelPath,
  checkLicense,
  chosenLicenses,
  firstParty,
  headerComment,
  HERMES,
  HERMES_EXTERNAL,
  HERMES_TOOLS,
  inputsDigest,
  NOTICES,
  noticesDigest,
  parseLicense,
  publishedPackages,
  render,
  RUNTIMES,
  rustBuilds,
  SCOPED,
} from './third-party.ts';

const compat = JSON.parse(readFileSync(new URL('../../packages/core/compat.json', import.meta.url), 'utf8'));

test('license expressions: one allowed choice of each OR, every part of an AND', () => {
  for (const ok of [
    'MIT',
    'MIT OR Apache-2.0',
    'MIT/Apache-2.0',
    '(MIT OR Apache-2.0) AND Unicode-3.0',
    'Apache-2.0 WITH LLVM-exception',
    'Zlib OR Apache-2.0 OR MIT',
    'Apache-2.0 WITH LLVM-exception AND NCSA',
    'LGPL-2.1-or-later OR MIT',
    'MIT or Apache-2.0',
  ])
    assert.deepEqual(checkLicense(ok), { ok: true }, ok);
  for (const [bad, why] of [
    ['GPL-3.0-only', /GPL-3\.0-only is not on the allowlist/],
    ['MIT AND LGPL-2.1-only', /LGPL-2\.1-only is not on the allowlist/],
    ['GPL-2.0-only OR LGPL-2.1-only', /GPL-2\.0-only, LGPL-2\.1-only are not on the allowlist/],
    ['Apache-2.0 WITH Classpath-exception-2.0', /Apache-2\.0 WITH Classpath-exception-2\.0 is not/],
    ['', /empty/],
    ['MIT OR', /ends early/],
    ['(MIT OR Apache-2.0', /\( without \)/],
    ['MIT Apache-2.0', /unexpected Apache-2\.0/],
  ] as [string, RegExp][]) {
    const verdict = checkLicense(bad);
    assert.equal(verdict.ok, false, bad);
    assert.match(verdict.why, why, bad);
  }
  assert.deepEqual(parseLicense('(MIT OR Apache-2.0) AND Unicode-3.0'), {
    and: [{ or: [{ id: 'MIT' }, { id: 'Apache-2.0' }] }, { id: 'Unicode-3.0' }],
  });
  // The licenses a component is used under: an allowed choice of each OR.
  assert.deepEqual(chosenLicenses('(MIT OR Apache-2.0) AND Unicode-3.0'), ['MIT', 'Unicode-3.0']);
  assert.deepEqual(chosenLicenses('LGPL-2.1-or-later OR MIT OR Apache-2.0'), ['MIT']);
});

test('a license outside the allowlist passes only for the one component SCOPED names', () => {
  for (const [name, { license, why }] of Object.entries(SCOPED)) {
    assert.ok(!ALLOWED.has(license), name);
    assert.equal(checkLicense(license).ok, false, name);
    assert.deepEqual(checkLicense(license, license), { ok: true }, name);
    assert.ok(why.length > 20, name);
  }
  // The runtimes that use them are declared for the hosts whose binaries carry them.
  assert.deepEqual(
    RUNTIMES['linux-x64'].map((r) => r.name),
    ['GCC runtime (libstdc++, libgcc)'],
  );
  assert.deepEqual(
    RUNTIMES['win32-x64'].map((r) => r.name),
    ['Microsoft Visual C++ runtime'],
  );
  for (const runtimes of Object.values(RUNTIMES))
    for (const r of runtimes) assert.equal(r.license, SCOPED[r.name].license);
  assert.deepEqual(Object.keys(RUNTIMES).sort(), ['linux-x64', 'win32-x64']);
});

test("license texts from source headers and the Rust standard library's HTML notice", () => {
  assert.equal(
    headerComment('/****\n * Copyright X\n * Permission granted\n ****/\n#include "a.h"\n'),
    '/****\n * Copyright X\n * Permission granted\n ****/',
  );
  assert.equal(headerComment('// Copyright Y\r\n//\r\n// MIT\r\n#pragma once\r\n'), '// Copyright Y\n//\n// MIT');
  assert.equal(
    htmlToText(
      '<h1>Notices</h1>\n<p>A &amp; B &#60;c&#62; &quot;d&quot;</p><details><summary>LICENSE</summary><pre>  x\n  y</pre></details>',
    ),
    'Notices\n\nA & B <c> "d"\nLICENSE\n  x\n  y',
  );
});

test('the notices text: a list, then each component with its license texts, identical texts once', () => {
  const mit = 'Copyright (c) A\n\nPermission is hereby granted...';
  const apache = 'Apache License\nVersion 2.0, January 2004';
  const text = render({
    name: '@bake-native/core',
    version: '9.9.9',
    components: [
      {
        name: 'a',
        version: '1.0.0',
        license: 'MIT OR Apache-2.0',
        url: 'https://crates.io/crates/a/1.0.0',
        where: ['dist/'],
        texts: [
          { title: 'LICENSE-APACHE', text: apache },
          { title: 'LICENSE-MIT', text: mit },
        ],
      },
      {
        name: 'b',
        version: null,
        license: 'Apache-2.0',
        url: '',
        where: ['tab-icons.js'],
        texts: [{ title: 'LICENSE', text: `${apache}\n` }],
      },
    ],
  });
  assert.match(text, /^THIRD-PARTY NOTICES: @bake-native\/core 9\.9\.9\n/);
  assert.match(text, /\n- a 1\.0\.0 \[MIT OR Apache-2\.0\]: dist\/\n- b \[Apache-2\.0\]: tab-icons\.js\n/);
  assert.equal(text.split(apache).length - 1, 1, 'the Apache text once');
  assert.match(text, /--- LICENSE ---\n\(The same text as LICENSE-APACHE of a 1\.0\.0 above\.\)/);
  assert.ok(text.includes(mit));
  assert.equal(noticesDigest(text), null, "an npm package's notices carry no inputs digest");
  assert.match(
    render({ name: '@bake-native/react', version: '9.9.9', components: [] }),
    /contains no third-party code/,
  );
});

test("a toolchain package's notices name the inputs they were made from", () => {
  for (const key of Object.keys(compat.toolchain)) {
    const text = render({
      name: compat.toolchain[key].package,
      version: compat['@bake-native/core'],
      key,
      components: [],
    });
    assert.equal(noticesDigest(text), inputsDigest(key), key);
  }
  assert.notEqual(inputsDigest('win32-x64'), inputsDigest('linux-x64'));
});

test('the Rust builds of each toolchain package are the ones build-toolchain.ts and the Apple runtime build', () => {
  for (const [key, entry] of Object.entries<any>(compat.toolchain)) {
    const builds = rustBuilds(key);
    const exe = (n) => (key.startsWith('win32') ? `${n}.exe` : n);
    assert.deepEqual(
      builds
        .filter((b) => b.manifest === 'native/rust/Cargo.toml' && b.pkg !== 'bake-abi' && b.pkg !== 'bake-host-gpui')
        .map((b) => b.where),
      entry.tools.filter((t) => t !== 'hermesc').map((t) => `bin/${exe(t)}`),
      key,
    );
    for (const b of builds.filter((x) => entry.tools.includes(x.pkg)))
      assert.deepEqual(b.features, HERMES_TOOLS.includes(b.pkg) ? ['host-hermes'] : [], `${key} ${b.pkg}`);
    assert.equal(
      builds.some((b) => b.pkg === 'bake-abi'),
      Boolean(entry.apple?.length),
      key,
    );
    assert.equal(builds.filter((b) => b.pkg === 'bake-host-gpui').length, entry.apps?.length ?? 0, key);
  }
  const apple = rustBuilds('darwin-arm64').find((b) => b.pkg === 'bake-abi');
  assert.deepEqual(apple.triples, ['aarch64-apple-ios', 'aarch64-apple-ios-sim']);
  assert.deepEqual(apple.features, ['hermes']);
  const app = rustBuilds('win32-x64').find((b) => b.where === 'bin/bakenative-app.exe');
  assert.equal(app.pkg, 'bake-host-gpui');
});

test('first-party crates are path crates inside the repository, not vendored; registry crates never are', () => {
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  assert.equal(firstParty({ source: null, manifest_path: `${repo}native/rust/crates/bake-document/Cargo.toml` }), true);
  assert.equal(firstParty({ source: null, manifest_path: `${repo}native/rust/vendor/taffy/Cargo.toml` }), false);
  assert.equal(firstParty({ source: null, manifest_path: '/elsewhere/crate/Cargo.toml' }), false);
  // A registry crate is third-party wherever the cargo home is (another drive on Windows).
  assert.equal(
    firstParty({
      source: 'registry+https://github.com/rust-lang/crates.io-index',
      manifest_path: `${repo}native/rust/crates/x/Cargo.toml`,
    }),
    false,
  );
});

test('Hermes: each external directory is a component or says why it is not built', () => {
  for (const [dir, v] of Object.entries<any>(HERMES_EXTERNAL)) {
    if (v.built)
      assert.ok(
        HERMES.some((c) => c.external === dir),
        dir,
      );
    else assert.ok(v.why, dir);
  }
  for (const c of HERMES) {
    if (c.external) assert.equal(HERMES_EXTERNAL[c.external]?.built, true, c.name);
    assert.equal(checkLicense(c.license).ok, true, c.name);
    assert.ok(c.texts.length, c.name);
  }
});

test('every published package ships its notices', () => {
  for (const [name, { dir, key }] of Object.entries(publishedPackages())) {
    const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
    assert.equal(pkg.name, name);
    assert.ok(pkg.files.includes(NOTICES), name);
    if (key) assert.deepEqual(pkg.files, packageFiles(key), name);
  }
  assert.deepEqual(
    Object.keys(publishedPackages())
      .filter((n) => !n.startsWith('@bake-native/toolchain-'))
      .sort(),
    [
      '@bake-native/bundler-vite',
      '@bake-native/codegen',
      '@bake-native/compiler',
      '@bake-native/core',
      '@bake-native/debugger-frontend',
      '@bake-native/octane',
      '@bake-native/octane-router',
      '@bake-native/plugin-rozenite',
      '@bake-native/react',
      '@bake-native/react-router',
      '@bake-native/router-core',
      '@bake-native/screens',
      '@bake-native/testing-octane',
      '@bake-native/testing-react',
      'bake-native',
      'create-bake-app',
    ],
  );
});

function storedZip(entries: Record<string, string | Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, dataBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

test('bundledAndroidRuntimeNotices reads valid AAR notices, rewrites where, and fails closed when incomplete', () => {
  const rel = bundledAndroidRuntimeRelPath('0.4.0');
  assert.equal(rel, 'android/com/bakenative/bakenative/0.4.0/bakenative-0.4.0.aar');

  const dir = mkdtempSync(join(tmpdir(), 'bake-aar-notices-'));
  try {
    const validDoc = {
      format: NOTICES_FORMAT,
      title: 'com.bakenative:bakenative 0.4.0',
      generator: 'tools/build-android-aar (BakeNative)',
      components: [
        {
          name: REQUIRED.bakeNative,
          version: '0.4.0',
          license: 'Apache-2.0',
          url: 'https://github.com/gronxb/bake-native',
          where: ['jni/arm64-v8a/libbakenative.so'],
          texts: [{ title: 'LICENSE', text: 'Apache 2.0' }],
        },
        {
          name: REQUIRED.hermes,
          version: 'abc',
          license: 'MIT',
          url: 'https://github.com/facebook/hermes',
          where: ['jni/arm64-v8a/libbakenative.so'],
          texts: [{ title: 'LICENSE', text: 'MIT' }],
        },
        {
          name: REQUIRED.rustStd,
          version: '1.85',
          license: 'MIT OR Apache-2.0',
          url: 'https://github.com/rust-lang/rust',
          where: ['jni/arm64-v8a/libbakenative.so'],
          texts: [{ title: 'LICENSE', text: 'MIT' }],
        },
        {
          name: REQUIRED.libcxx,
          version: '(Android NDK)',
          license: 'Apache-2.0 WITH LLVM-exception',
          url: 'https://libcxx.llvm.org',
          where: ['jni/arm64-v8a/libbakenative.so'],
          texts: [{ title: 'LICENSE', text: 'LLVM' }],
        },
      ],
    };

    const validAar = join(dir, 'valid.aar');
    writeFileSync(validAar, storedZip({ 'assets/bakenative-runtime/THIRD_PARTY_NOTICES.json': JSON.stringify(validDoc) }));
    const ok = bundledAndroidRuntimeNotices(validAar, rel);
    assert.deepEqual(ok.problems, []);
    assert.deepEqual(
      ok.components.map((c) => c.name),
      [REQUIRED.hermes, REQUIRED.rustStd, REQUIRED.libcxx],
    );
    assert.ok(ok.components.every((c) => c.where.length === 1 && c.where[0] === rel));

    const missingEntryAar = join(dir, 'missing-entry.aar');
    writeFileSync(missingEntryAar, storedZip({ 'AndroidManifest.xml': '<manifest/>' }));
    const missing = bundledAndroidRuntimeNotices(missingEntryAar, rel);
    assert.equal(missing.components.length, 0);
    assert.match(missing.problems[0], /is missing assets\/bakenative-runtime\/THIRD_PARTY_NOTICES\.json/);

    const incompleteAar = join(dir, 'incomplete.aar');
    writeFileSync(
      incompleteAar,
      storedZip({
        'assets/bakenative-runtime/THIRD_PARTY_NOTICES.json': JSON.stringify({
          ...validDoc,
          components: validDoc.components.filter((c) => c.name !== REQUIRED.libcxx),
        }),
      }),
    );
    const incomplete = bundledAndroidRuntimeNotices(incompleteAar, rel);
    assert.match(incomplete.problems[0], /does not list LLVM libc\+\+/);

    const corruptAar = join(dir, 'corrupt.aar');
    writeFileSync(corruptAar, 'not a zip');
    const corrupt = bundledAndroidRuntimeNotices(corruptAar, rel);
    assert.match(corrupt.problems[0], /cannot be read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
