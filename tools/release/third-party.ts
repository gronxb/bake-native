#!/usr/bin/env node
// Third-party notices of the published npm packages (AGENTS.md "Releasing"):
//   node tools/release/third-party.ts --check              every package's inventory (pnpm check)
//   node tools/release/third-party.ts --list [package...]   print the inventory
//   node tools/release/third-party.ts --write <package>     write <package dir>/THIRD_PARTY_NOTICES.txt
//   node tools/release/third-party.ts --runtime <kind> --out <dir>   a runtime's notices (txt + json) for app outputs
// <package> is an npm name (@bake-native/core) or a toolchain key (win32-x64). The check fails when
// a shipped third-party component has no license text, or a license outside ALLOWED (licenses.ts; an SPDX
// expression: one allowed choice of each OR, every part of an AND). Two licenses outside it are
// allowed for one named component each (licenses.ts SCOPED) and printed on every run: the GCC runtime that
// the Linux hermesc links statically and the Microsoft Visual C++ runtime of the Windows package.
//
// What a package ships, found from the build itself where the build can say so:
// - @bake-native/core: the npm packages tsdown bundled into dist/ (dist/third-party.json, written
//   by its tsdown.config.ts as built), and the files declared in ASSETS (fonts, the Gradle wrapper,
//   icon geometry). Any font, archive or library in the tarball that ASSETS does not declare fails.
// - The renderers, screens, router and its bindings ship their own sources (the same
//   guard). Their npm dependencies install separately with their own licenses.
// - @bake-native/toolchain-<key>: the crates `cargo tree` resolves for each Rust tool, app and the
//   Apple runtime, for the target and features tools/release/build-toolchain.ts and
//   tools/build-xcframework build them with (first-party crates, inside this repository and not
//   under a vendor/ directory, are this package's own code); the Rust standard library; Hermes and
//   what tools/build-hermes compiles into it (vendor/hermes at the pinned commit: every directory
//   under external/ is either a component or listed as not built, so a new one fails); and the
//   C/C++ runtime of the key (RUNTIMES).
// Each license text comes from the component's own files (a crate's or package's LICENSE files, a
// source header) and, only where a component has none, tools/release/licenses/.
//
// Toolchain notices are written when the package is staged (tools/release/stage-toolchain.ts, on
// the release job that built the binaries: it has the crate sources, vendor/hermes and the
// compiler) and carry a digest of their inputs; stage-toolchain.ts --verify and publish.ts
// refuse a notices file whose inputs changed. The other packages' notices are written by
// publish.ts right before it packs them.
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSETS,
  assetComponent,
  licenseFiles,
  mergeComponents,
  NOTICES,
  NOTICES_FORMAT,
  NOTICES_JSON,
  placedAt,
  renderComponents,
  REQUIRED,
  sortComponents,
  writeOutputNotices,
} from '../../packages/cli/src/notices.ts';
import { crateComponents, firstParty, sourceMissing, stdSource } from './crates.ts';
import { frontendInventory } from './devtools-frontend.ts';
import {
  ALLOWED,
  canonical,
  checkLicense,
  chosenLicenses,
  LICENSES,
  mplProblems,
  parseLicense,
  read,
  repo,
  run,
  SCOPED,
} from './licenses.ts';
import { RUNTIME_TRIPLES } from './runtime-triples.ts';
import { zipEntries } from './stage-toolchain.ts';

export { ALLOWED, ASSETS, checkLicense, chosenLicenses, firstParty, NOTICES, parseLicense, RUNTIME_TRIPLES, SCOPED };

const compat = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8'));

// ------------------------------------------------------------------------------------------ helpers

/** The leading comment block of a source file (its license header). */
export function headerComment(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0].startsWith('/*')) {
    const end = lines.findIndex((l) => l.includes('*/'));
    return lines.slice(0, end + 1).join('\n');
  }
  const end = lines.findIndex((l) => !l.startsWith('//'));
  return lines.slice(0, end < 0 ? lines.length : end).join('\n');
}
/** Readable text of an HTML notice (the Rust standard library's COPYRIGHT-library.html). */
export function htmlToText(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|h\d|li|summary|div|pre|ul|details)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => named[n.toLowerCase()] ?? m)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const exe = (key, name) => (key.startsWith('win32') ? `${name}.exe` : name);
// ------------------------------------------------------------------------------------------ the npm packages

const JS_PACKAGES = {
  '@bake-native/bundler-vite': 'bundler-vite',
  '@bake-native/codegen': 'codegen',
  '@bake-native/compiler': 'compiler',
  '@bake-native/core': 'core',
  '@bake-native/debugger-frontend': 'debugger-frontend',
  '@bake-native/plugin-rozenite': 'plugin-rozenite',
  'bake-native': 'cli',
  '@bake-native/react': 'react',
  '@bake-native/octane': 'octane',
  '@bake-native/router-core': 'router-core',
  '@bake-native/react-router': 'react-router',
  '@bake-native/octane-router': 'octane-router',
  '@bake-native/testing-react': 'testing-react',
  '@bake-native/testing-octane': 'testing-octane',
  '@bake-native/screens': 'screens',
  'create-bake-app': 'create-bake-app',
};

/** Files in a tarball that are third-party unless declared (fonts, archives, native code). */
const OPAQUE = /\.(ttf|otf|ttc|woff2?|jar|aar|zip|tgz|wasm|node|dll|so|dylib|a|lib|exe)$/i;

const PACK = ['pack', '--dry-run', '--json', '--ignore-scripts'];
// An array of packs (npm 10, 11), or an object keyed by package name.
const packList = (out) => {
  const json = JSON.parse(out.slice(out.search(/[[{]/)));
  return (Array.isArray(json) ? json[0] : Object.values(json)[0]).files.map((f) => f.path);
};
const packed = new Map<string, string[]>();
/** The files `npm pack` would put in a package (package-relative). */
function packedFiles(dir) {
  if (!packed.has(dir)) packed.set(dir, packList(run('npm', PACK, { cwd: dir, shell: process.platform === 'win32' })));
  return packed.get(dir);
}
/** `npm pack --dry-run` of several packages at once (each is a separate npm process that mostly
 *  waits on its own startup), so packedFiles then reads them from memory. */
async function prefetchPackedFiles(dirs: string[]) {
  await Promise.all(
    dirs.map(
      (dir) =>
        new Promise<void>((done, fail) =>
          execFile(
            'npm',
            PACK,
            { cwd: dir, encoding: 'utf8', maxBuffer: 256 << 20, shell: process.platform === 'win32' },
            (err, stdout, stderr) => {
              if (err)
                return fail(new Error(`npm ${PACK.join(' ')} failed in ${dir}: ${(stderr || err.message).trim()}`));
              try {
                packed.set(dir, packList(stdout));
                done();
              } catch (e) {
                fail(e);
              }
            },
          ),
        ),
    ),
  );
}

const ANDROID_RUNTIME_NOTICES_ENTRY = `assets/bakenative-runtime/${NOTICES_JSON}`;
const ANDROID_RUNTIME_REQUIRED = [REQUIRED.bakeNative, REQUIRED.hermes, REQUIRED.rustStd, REQUIRED.libcxx];

/** Package-relative path of the Android runtime AAR staged into bake-native for release. */
export const bundledAndroidRuntimeRelPath = (version) =>
  `android/com/bakenative/bakenative/${version}/bakenative-${version}.aar`;

/**
 * Reads the third-party components embedded in a staged Android runtime AAR
 * (`assets/bakenative-runtime/THIRD_PARTY_NOTICES.json`, written by tools/build-android-aar/build.ts).
 */
export function bundledAndroidRuntimeNotices(aarFile, relPath) {
  let raw;
  try {
    const entry = zipEntries(readFileSync(aarFile)).get(ANDROID_RUNTIME_NOTICES_ENTRY);
    if (!entry)
      return { components: [], problems: [`bake-native: ${relPath} is missing ${ANDROID_RUNTIME_NOTICES_ENTRY}`] };
    raw = entry().toString('utf8');
  } catch (e) {
    return { components: [], problems: [`bake-native: ${relPath} cannot be read (${e.message})`] };
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (e) {
    return {
      components: [],
      problems: [`bake-native: ${relPath} has invalid ${ANDROID_RUNTIME_NOTICES_ENTRY} (${e.message})`],
    };
  }
  if (doc?.format !== NOTICES_FORMAT || !Array.isArray(doc.components)) {
    return {
      components: [],
      problems: [`bake-native: ${relPath} ${ANDROID_RUNTIME_NOTICES_ENTRY} is not format ${NOTICES_FORMAT}`],
    };
  }
  const problems = [];
  const names = new Set(doc.components.map((c) => c?.name));
  for (const required of ANDROID_RUNTIME_REQUIRED) {
    if (!names.has(required))
      problems.push(`bake-native: ${relPath} ${ANDROID_RUNTIME_NOTICES_ENTRY} does not list ${required}`);
  }
  const components = placedAt(
    doc.components.filter((c) => c && typeof c === 'object' && c.name !== REQUIRED.bakeNative),
    relPath,
  );
  return { components, problems };
}

function jsInventory(name) {
  const dir = join(repo, 'packages', JS_PACKAGES[name]);
  let components = [];
  const problems = [];
  const coveredFiles = [];
  if (name === 'bake-native' || name === 'create-bake-app') {
    const manifest = join(dir, 'dist/third-party.json');
    if (!existsSync(manifest))
      problems.push(`${name}: dist/third-party.json is missing (build it: pnpm --filter ${name} build)`);
    else {
      const where =
        name === 'create-bake-app' ? ['dist/ (bundled into create-bake-app)'] : ['dist/ (bundled into the bake CLI)'];
      for (const p of JSON.parse(read(manifest)).packages) {
        const pkgDir = resolve(dir, p.dir);
        const texts = existsSync(pkgDir) ? licenseFiles(pkgDir) : [];
        components.push({
          name: p.name,
          version: p.version,
          license: p.license,
          url: `https://www.npmjs.com/package/${p.name}/v/${p.version}`,
          where,
          texts,
        });
      }
    }
  }
  if (name === 'bake-native') {
    const version = JSON.parse(read(join(dir, 'package.json'))).version;
    const aarRel = bundledAndroidRuntimeRelPath(version);
    const aarFile = join(dir, aarRel);
    if (existsSync(aarFile)) {
      const runtime = bundledAndroidRuntimeNotices(aarFile, aarRel);
      problems.push(...runtime.problems);
      components = mergeComponents(components, runtime.components);
      coveredFiles.push(aarRel);
    }
  }
  const assets = ASSETS[name] ?? [];
  const zip = (file, entry) =>
    zipEntries(readFileSync(file)).get(entry)?.().toString('utf8').replace(/\r\n/g, '\n') ?? null;
  for (const a of assets) {
    const missing = a.files.filter((f) => !existsSync(join(dir, f)));
    if (missing.length)
      problems.push(`${name}: ${a.name}: ${missing.join(', ')} not found (packages/cli/src/notices.ts ASSETS)`);
    components.push(assetComponent(a, dir, { zip }));
  }
  if (name === '@bake-native/debugger-frontend') {
    const frontend = frontendInventory(dir, (id) =>
      typeof id === 'string'
        ? {
            title: `${id} (tools/release/licenses/devtools-frontend/${id}.txt)`,
            text: read(join(LICENSES, 'devtools-frontend', `${id}.txt`)),
          }
        : canonical(id.canonical),
    );
    components.push(...frontend.components);
    problems.push(...frontend.problems);
  }
  return { components, problems, assets, coveredFiles };
}

// ------------------------------------------------------------------------------------------ the toolchain packages

const TRIPLE = {
  'darwin-arm64': 'aarch64-apple-darwin',
  'darwin-x64': 'x86_64-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
  'win32-x64': 'x86_64-pc-windows-msvc',
};
/** The Rust tools that link the Hermes VM (`--features host-hermes`). */
export const HERMES_TOOLS = [];

/**
 * The features of the desktop host app (bakenative-app, unified Rust GPUI host `bake-host-gpui`).
 */
export function windowsAppFeatures() {
  return [];
}

/** The Rust builds a toolchain package ships: [{ where, manifest, pkg, features, triples }]. */
export function rustBuilds(key) {
  const entry = compat.toolchain[key];
  const builds = [];
  for (const tool of entry.tools.filter((t) => t !== 'hermesc'))
    builds.push({
      where: `bin/${exe(key, tool)}`,
      manifest: 'native/rust/Cargo.toml',
      pkg: tool,
      features: HERMES_TOOLS.includes(tool) ? ['host-hermes'] : [],
      triples: [TRIPLE[key]],
    });
  for (const app of entry.apps ?? [])
    builds.push({
      where: `bin/${exe(key, app)}`,
      manifest: 'native/rust/Cargo.toml',
      pkg: 'bake-host-gpui',
      features: windowsAppFeatures(),
      triples: [TRIPLE[key]],
    });
  if (entry.apple?.length)
    builds.push({
      where: `apple/${entry.apple[0]}`,
      manifest: 'native/rust/Cargo.toml',
      pkg: 'bake-abi',
      features: ['hermes'],
      triples: RUNTIME_TRIPLES.apple,
    });
  return builds;
}

/** vendor/hermes (BAKE_HERMES_BUILD_ROOT/hermes, as tools/build-hermes/hermesc.ts). */
const hermesSource = () => join(process.env.BAKE_HERMES_BUILD_ROOT || join(repo, 'vendor'), 'hermes');

/**
 * What tools/build-hermes (hermesc.ts, windows.ps1, Plugins/BuildHermes) compiles from each
 * directory of vendor/hermes/external: a component name, or why nothing is. Intl is off but on
 * Apple, where it uses the platform's APIs (no ICU); the JIT is off (HERMESVM_ALLOW_JIT 0);
 * Boost.Context is on (HERMES_ALLOW_BOOST_CONTEXT 1, linked by lib/Support, so hermesc has it too).
 */
export const HERMES_EXTERNAL = {
  asmjit: { built: false, why: 'the JIT is off (HERMESVM_ALLOW_JIT 0)' },
  boost: { built: true },
  dragonbox: { built: true },
  dtoa: { built: true },
  esprima: { built: false, why: 'test fixtures' },
  fast_float: { built: true },
  flowtest: { built: false, why: 'tests' },
  llvh: { built: true },
  'node-api-cts': { built: false, why: 'HERMES_ENABLE_NAPI=OFF' },
  'node-api-tests': { built: false, why: 'HERMES_ENABLE_NAPI=OFF' },
  zip: { built: true },
};

/** Hermes and the third-party code its build compiles in; `texts` read from vendor/hermes. */
export const HERMES = [
  {
    name: 'Hermes JavaScript engine (with JSI)',
    license: 'MIT',
    url: 'https://github.com/facebook/hermes',
    texts: [{ file: 'LICENSE' }],
  },
  {
    name: 'LLVH (LLVM support code in Hermes)',
    external: 'llvh',
    license: 'Apache-2.0 WITH LLVM-exception AND NCSA',
    url: 'https://llvm.org',
    texts: [{ file: 'external/llvh/LICENSE.txt' }],
  },
  {
    name: 'dtoa and g_fmt (David M. Gay, netlib)',
    external: 'dtoa',
    license: 'dtoa',
    url: 'https://www.netlib.org/fp/',
    texts: [{ file: 'external/dtoa/dtoa.c', header: true }],
  },
  {
    name: 'zip (kuba--/zip, with miniz)',
    external: 'zip',
    license: 'Unlicense',
    url: 'https://github.com/kuba--/zip',
    texts: [{ file: 'external/zip/UNLICENSE' }],
  },
  {
    name: 'Boost.Context',
    external: 'boost',
    license: 'BSL-1.0',
    url: 'https://www.boost.org',
    version: (src) =>
      readdirSync(join(src, 'external/boost'))
        .find((d) => d.startsWith('boost_'))
        ?.slice(6)
        .replaceAll('_', '.'),
    texts: [{ file: 'external/boost/boost_1_86_0/LICENSE_1_0.txt' }],
  },
  {
    name: 'Dragonbox',
    external: 'dragonbox',
    license: 'Apache-2.0 WITH LLVM-exception OR BSL-1.0',
    url: 'https://github.com/jk-jeon/dragonbox',
    texts: [
      { file: 'external/dragonbox/dragonbox/dragonbox.h', header: true },
      { file: 'external/boost/boost_1_86_0/LICENSE_1_0.txt' },
    ],
  },
  {
    name: 'fast_float',
    external: 'fast_float',
    license: 'Apache-2.0 OR MIT OR BSL-1.0',
    url: 'https://github.com/fastfloat/fast_float',
    texts: [{ file: 'external/fast_float/fast_float/fast_float.h', header: true }],
  },
  {
    name: 'libc++ regular expressions (in Hermes Regex)',
    license: 'NCSA OR MIT',
    url: 'https://libcxx.llvm.org',
    texts: [{ file: 'include/hermes/Regex/LICENSE.TXT' }],
  },
  {
    name: 'Unicode Character Database and DUCET tables (in Hermes)',
    license: 'Unicode-3.0',
    url: 'https://www.unicode.org/copyright.html',
    version: (src) => read(join(src, 'lib/Platform/Unicode/UnicodeData.inc')).match(/Unicode version ([\d.]+)/)?.[1],
    texts: [{ canonical: 'Unicode-3.0' }],
  },
];

/** The files of a key that contain Hermes (the compiler in hermesc, the VM elsewhere). */
function hermesWhere(key) {
  const entry = compat.toolchain[key];
  return [
    ...entry.tools.filter((t) => t === 'hermesc' || HERMES_TOOLS.includes(t)).map((t) => `bin/${exe(key, t)}`),
    ...(entry.libraries ?? []).filter((l) => /hermes/i.test(l)).map((l) => `bin/${l}`),
    ...(entry.apple?.length ? [`apple/${entry.apple[0]}`] : []),
  ];
}

function hermesComponents(where, problems, notes, strict) {
  const src = hermesSource();
  const head = existsSync(join(src, '.git'))
    ? spawnSync('git', ['-C', src, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim()
    : '';
  if (head !== compat.hermes.commit) {
    const why = `${src} is ${head ? `at ${head}` : 'not a checkout'}, not the pinned ${compat.hermes.commit} (node tools/build-hermes/hermesc.ts fetches it; BAKE_HERMES_BUILD_ROOT points elsewhere)`;
    // Writing notices needs the texts; the check reads them where the checkout is there.
    if (strict) problems.push(`Hermes: ${why}`);
    else notes.push(`Hermes license texts not checked: ${why}`);
    return [];
  }
  for (const dir of readdirSync(join(src, 'external'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name))
    if (!HERMES_EXTERNAL[dir])
      problems.push(
        `Hermes: vendor/hermes/external/${dir} is new: add it to HERMES_EXTERNAL (built or not, and why) and, when built, to HERMES (tools/release/third-party.ts)`,
      );
  for (const [dir, { built }] of Object.entries(HERMES_EXTERNAL)) {
    if (!existsSync(join(src, 'external', dir)))
      problems.push(`Hermes: HERMES_EXTERNAL names external/${dir}, which this Hermes does not have`);
    if (built && !HERMES.some((c) => c.external === dir))
      problems.push(`Hermes: external/${dir} is built but HERMES has no component for it`);
  }
  return HERMES.map((c) => ({
    name: c.name,
    version: c.version
      ? c.version(src)
      : c.external || c.name.includes('(in Hermes')
        ? `(Hermes ${compat.hermes.commit.slice(0, 12)})`
        : compat.hermes.commit.slice(0, 12),
    license: c.license,
    url: c.url,
    where,
    texts: c.texts.flatMap((t) => {
      if (t.canonical) return [canonical(t.canonical)];
      const file = join(src, t.file);
      if (!existsSync(file)) return [];
      return [
        {
          title: `vendor/hermes/${t.file}${t.header ? ' (its header)' : ''}`,
          text: t.header ? headerComment(read(file)) : read(file),
        },
      ];
    }),
  }));
}

/** The Rust standard library every Rust binary links: its own notice from the compiler's sysroot. */
function rustStd(where) {
  const sysroot = run('rustc', ['--print', 'sysroot']).trim();
  const version = run('rustc', ['--version'])
    .trim()
    .replace(/^rustc /, '');
  const html = join(sysroot, 'share/doc/rust/COPYRIGHT-library.html');
  const text = existsSync(html) ? htmlToText(read(html)) : '';
  // Every license the notice names (its in-tree files and the crates the library is built from).
  const licenses = [...new Set([...text.matchAll(/^\s*License: (.+)$/gm)].map((m) => m[1].trim()))];
  const source = stdSource(text);
  return {
    name: 'Rust standard library',
    version,
    license: licenses.length ? licenses.map((l) => (/\s/.test(l) ? `(${l})` : l)).join(' AND ') : 'Apache-2.0 OR MIT',
    url: 'https://github.com/rust-lang/rust',
    ...(source ? { source } : {}),
    where,
    texts: text ? [{ title: 'COPYRIGHT-library.html of the Rust toolchain that built it', text }] : [],
  };
}

/** The C/C++ runtime code a key's binaries carry. */
export const RUNTIMES = {
  'linux-x64': [
    {
      name: 'GCC runtime (libstdc++, libgcc)',
      version: () =>
        (process.platform === 'linux' && spawnSync('gcc', ['-dumpfullversion'], { encoding: 'utf8' }).stdout?.trim()) ||
        null,
      license: SCOPED['GCC runtime (libstdc++, libgcc)'].license,
      url: 'https://gcc.gnu.org/onlinedocs/libstdc++/manual/license.html',
      where: ['bin/hermesc'],
      texts: () => [
        {
          title: 'Note',
          text: "The Linux hermesc links libstdc++ and libgcc statically (tools/build-hermes/hermesc.ts). They are distributed\nunder the GNU GPL version 3 with the GCC Runtime Library Exception 3.1, which permits propagating a program\ncompiled with GCC under terms of the program's choice.",
        },
        canonical('GCC-exception-3.1'),
        canonical('GPL-3.0-or-later'),
      ],
    },
  ],
  'win32-x64': [
    {
      name: 'Microsoft Visual C++ runtime',
      // The release job's MSVC environment (VCToolsRedistDir ends in the redistributable's version).
      version: () =>
        process.env.VCToolsRedistDir?.replace(/[\\/]+$/, '')
          .split(/[\\/]/)
          .pop() || null,
      license: SCOPED['Microsoft Visual C++ runtime'].license,
      url: 'https://learn.microsoft.com/visualstudio/releases/2022/redistribution',
      where: () => [
        ...compat.toolchain['win32-x64'].libraries
          .filter((l) => /^(msvcp|vcruntime)\d/i.test(l))
          .map((l) => `bin/${l}`),
        'bin/hermesc.exe (static CRT)',
      ],
      texts: () => [
        {
          title: 'Notice',
          text: [
            'Copyright (c) Microsoft Corporation. All rights reserved.',
            '',
            'msvcp140.dll, vcruntime140.dll and vcruntime140_1.dll are Microsoft Visual C++ runtime files, copied',
            'unmodified from the Visual C++ redistributable folder of the Visual Studio installation that built this',
            'package. hermesc.exe links the Microsoft C runtime statically, and the Windows',
            'binaries in this package contain MSVC startup code. This Microsoft code is not covered by this',
            "package's Apache-2.0 license. Microsoft lists the Visual Studio 2022 files that may be redistributed at",
            'https://learn.microsoft.com/visualstudio/releases/2022/redistribution, and recommends the Visual C++',
            'Redistributable (https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist), which Windows',
            'Update services; the copies in bin/ are not updated by it.',
          ].join('\n'),
        },
      ],
    },
  ],
};

function toolchainInventory(key, strict) {
  const problems = [];
  const notes = [];
  const components = [
    ...crateComponents(rustBuilds(key)),
    rustStd([...new Set(rustBuilds(key).map((b) => b.where))].sort()),
    ...hermesComponents(hermesWhere(key), problems, notes, strict),
  ];
  const apps = (compat.toolchain[key].apps ?? []).map((app) => `bin/${exe(key, app)}`);
  if (apps.length) components.push(hostIconsComponent(apps));
  for (const r of RUNTIMES[key] ?? [])
    components.push({
      name: r.name,
      version: r.version(),
      license: r.license,
      url: r.url,
      where: typeof r.where === 'function' ? r.where() : r.where,
      texts: r.texts(),
    });
  return { components, problems, notes };
}

// ------------------------------------------------------------------------------------------ the runtime in an app

/** BakeNative itself: an app output that contains its runtime reproduces its Apache-2.0 notice. */
function bakeNativeComponent(where) {
  return {
    name: 'BakeNative',
    version: compat['@bake-native/core'],
    license: 'Apache-2.0',
    url: 'https://github.com/gronxb/bake-native',
    where,
    texts: [{ title: 'LICENSE', text: read(join(repo, 'packages/core/LICENSE')) }],
  };
}

/** Google's icon geometry inside a host: HeaderIcons.kt (Android), header_icons.rs (the macOS and Windows host). */
function hostIconsComponent(where) {
  const icons = ASSETS['@bake-native/core'].find((a) => a.files.includes('src/header-icons.json'));
  return assetComponent(icons, join(repo, 'packages/core'), { where });
}

/** The NDK's libc++, linked statically into the Android runtime's libbakenative.so (ANDROID_STL=c++_static). */
function libcxxComponent(where) {
  return {
    name: 'LLVM libc++ (C++ standard library)',
    version: '(Android NDK 28.2.13676358)',
    license: 'Apache-2.0 WITH LLVM-exception',
    url: 'https://libcxx.llvm.org',
    where,
    // The LLVM project's license, as Hermes carries it (LLVH is LLVM code under the same terms).
    texts: existsSync(join(hermesSource(), 'external/llvh/LICENSE.txt'))
      ? [
          {
            title: 'The LLVM project license (vendor/hermes/external/llvh/LICENSE.txt)',
            text: read(join(hermesSource(), 'external/llvh/LICENSE.txt')),
          },
        ]
      : [],
  };
}

/** The VC++ runtime of a Windows app: the DLLs copied next to the executable, and MSVC startup code. */
export function vcRuntimeComponent(where, dlls) {
  const name = 'Microsoft Visual C++ runtime';
  return {
    name,
    version: RUNTIMES['win32-x64'][0].version(),
    license: SCOPED[name].license,
    url: RUNTIMES['win32-x64'][0].url,
    where,
    texts: [
      {
        title: 'Notice',
        text: [
          'Copyright (c) Microsoft Corporation. All rights reserved.',
          '',
          `${
            dlls.length
              ? `${dlls.join(', ')} ${dlls.length === 1 ? 'is a Microsoft Visual C++ runtime file' : 'are Microsoft Visual C++ runtime files'}, copied unmodified`
              : 'The executable links Microsoft Visual C++ runtime code'
          } from the Visual C++ redistributable`,
          'of the Visual Studio installation that built @bake-native/toolchain-win32-x64, and the executables',
          'contain MSVC startup code. This Microsoft code is not covered by an open source license. Microsoft lists',
          'the Visual Studio 2022 files that may be redistributed at',
          'https://learn.microsoft.com/visualstudio/releases/2022/redistribution, and recommends the Visual C++',
          'Redistributable (https://learn.microsoft.com/cpp/windows/latest-supported-vc-redist), which Windows',
          'Update services; the copies next to the executable are not updated by it.',
        ].join('\n'),
      },
    ],
  };
}

/**
 * The third-party code of the BakeNative runtime inside an app output: { components, problems }.
 * `kind`: apple (bake-abi with Hermes: the Apple runtime and the macOS host built from a checkout),
 * android (the runtime AAR's libbakenative.so) or windows (`manifest`: the app's own Windows host
 * Cargo.toml, `pkg` its package; `roots`: directories whose path crates are the app's or
 * BakeNative's own code; `dlls`: the VC++ runtime DLLs copied next to the executable). `where`:
 * the output's files that contain it. `triples`: a subset of RUNTIME_TRIPLES[kind]. Always strict:
 * Hermes needs its pinned checkout, so its components are never left out silently.
 */
export function runtimeInventory(
  kind,
  {
    where,
    triples = RUNTIME_TRIPLES[kind],
    manifest,
    pkg,
    roots = [repo],
    dlls = [],
    strict = true,
    notes = [],
  }: Record<string, any> = {},
) {
  if (!RUNTIME_TRIPLES[kind]) throw new Error(`unknown runtime ${kind} (${Object.keys(RUNTIME_TRIPLES).join(', ')})`);
  const at = Array.isArray(where) ? where : [where];
  const build = {
    apple: { manifest: 'native/rust/Cargo.toml', pkg: 'bake-abi', features: ['hermes'] },
    android: { manifest: 'native/rust/Cargo.toml', pkg: 'bake-host-android', features: ['runtime-aar'] },
    windows: { manifest, pkg, features: [] },
  }[kind];
  if (!build.manifest || !build.pkg)
    throw new Error("runtimeInventory windows: pass the app host's manifest and package");
  const problems = [];
  const components = [
    bakeNativeComponent(at),
    ...crateComponents([{ ...build, where: at[0], triples }], roots).map((c) => ({ ...c, where: at })),
    rustStd(at),
    ...hermesComponents(at, problems, notes, strict),
    ...(kind === 'android' && (strict || existsSync(join(hermesSource(), 'external/llvh/LICENSE.txt')))
      ? [libcxxComponent(at)]
      : []),
    ...(kind !== 'apple' || triples.includes('aarch64-apple-darwin') ? [hostIconsComponent(at)] : []),
    ...(kind === 'windows' ? [vcRuntimeComponent(at, dlls)] : []),
  ];
  for (const c of components) {
    if (!c.license) problems.push(`${c.name} ${c.version ?? ''}: no license declared`);
    else {
      const verdict = checkLicense(c.license, SCOPED[c.name]?.license);
      if (!verdict.ok) problems.push(`${c.name} ${c.version ?? ''} (${c.license}): ${verdict.why}`);
    }
    if (!c.texts.some((t) => t.text.trim())) problems.push(`${c.name} ${c.version ?? ''}: no license text found`);
  }
  problems.push(...mplProblems(components, sourceMissing));
  return { components: sortComponents(components), problems };
}

/** runtimeInventory, or throws with every problem (a build that writes notices fails closed). */
export function runtimeComponents(kind, opts) {
  const { components, problems } = runtimeInventory(kind, opts);
  if (problems.length)
    throw new Error(`third-party notices of the ${kind} runtime:\n${problems.map((p) => `  ✗ ${p}`).join('\n')}`);
  return components;
}

/** The digest of what a toolchain package's notices are made from (the version table's entry, the lock files, this file). */
export function inputsDigest(key) {
  const h = createHash('sha256');
  h.update(
    JSON.stringify({
      version: compat['@bake-native/core'],
      hermes: compat.hermes.commit,
      toolchain: compat.toolchain[key],
      features: compat.toolchain[key].apps?.length ? windowsAppFeatures() : [],
    }),
  );
  // As text with LF line ends: a Windows checkout may have CRLF, the publish job's (Linux) has LF.
  for (const manifest of [...new Set(rustBuilds(key).map((b) => b.manifest))].sort())
    h.update(manifest).update(read(join(repo, dirname(manifest), 'Cargo.lock')));
  for (const file of ['third-party.ts', 'crates.ts', 'licenses.ts']) h.update(read(join(repo, 'tools/release', file)));
  return h.digest('hex');
}

// ------------------------------------------------------------------------------------------ inventory, notices

const toolchainKey = (name) =>
  Object.keys(compat.toolchain).find((k) => k === name || compat.toolchain[k].package === name);
/** Every published package: npm name -> { dir, key? }. */
export function publishedPackages(): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [name, dir] of Object.entries(JS_PACKAGES)) out[name] = { dir: join(repo, 'packages', dir) };
  for (const [key, { package: name }] of Object.entries<any>(compat.toolchain))
    out[name] = { dir: join(repo, 'packages', `toolchain-${key}`), key };
  return out;
}

/**
 * A package's components and the problems with them: { name, version, key, components, problems,
 * notes }. `strict: false` (--check, --list) only notes a missing Hermes checkout; writing notices
 * needs it.
 */
export function inventory(nameOrKey, { strict = true } = {}) {
  const key = toolchainKey(nameOrKey);
  const name = key ? compat.toolchain[key].package : nameOrKey;
  const entry = publishedPackages()[name];
  if (!entry)
    throw new Error(`no published package ${nameOrKey}: one of ${Object.keys(publishedPackages()).join(', ')}`);
  const pkg = JSON.parse(read(join(entry.dir, 'package.json')));
  const {
    components,
    problems,
    notes = [],
    assets = [],
    coveredFiles = [],
  }: Record<string, any> = key ? toolchainInventory(key, strict) : jsInventory(name);
  // Fonts, archives and native files in an npm package's own sources must be declared.
  if (!key) {
    const covered = new Set([...assets.flatMap((a) => a.files), ...coveredFiles]);
    for (const file of packedFiles(entry.dir))
      if (OPAQUE.test(file) && !covered.has(file))
        problems.push(
          `${name}: ${file} ships in the tarball and is not declared (packages/cli/src/notices.ts ASSETS: its source, license and license text)`,
        );
  }
  for (const c of components) {
    const scoped = SCOPED[c.name]?.license;
    if (!c.license) problems.push(`${name}: ${c.name} ${c.version ?? ''}: no license declared`);
    else {
      const verdict = checkLicense(c.license, scoped);
      if (!verdict.ok) problems.push(`${name}: ${c.name} ${c.version ?? ''} (${c.license}): ${verdict.why}`);
    }
    if (!c.texts.some((t) => t.text.trim()))
      problems.push(
        `${name}: ${c.name} ${c.version ?? ''}: no license text found (a LICENSE file in its source, or tools/release/licenses/)`,
      );
  }
  problems.push(...mplProblems(components, sourceMissing).map((p) => `${name}: ${p}`));
  sortComponents(components);
  return { name, version: pkg.version, key, components, problems, notes };
}

/** THIRD_PARTY_NOTICES.txt of an inventory. Identical license texts are printed once. */
export function render({ name, version, key, components }: { name: any; version: any; key?: any; components: any }) {
  const out = [
    `THIRD-PARTY NOTICES: ${name} ${version}`,
    ...(key ? [`[bake-third-party inputs ${inputsDigest(key)}]`] : []),
    'Generated by tools/release/third-party.ts (https://github.com/gronxb/bake-native). Do not edit.',
    '',
  ];
  if (!components.length) {
    out.push(
      `${name} contains no third-party code. Its npm dependencies are installed separately and carry`,
      'their own licenses.',
      '',
    );
    return out.join('\n');
  }
  out.push(
    `${name} is licensed under the Apache License, Version 2.0 (LICENSE). It also contains the third-party`,
    'components below, each licensed by its authors under its own terms (reproduced after the list).',
    '',
  );
  out.push(...renderComponents(components));
  return out.join('\n') + '\n';
}

/** Writes a package's notices (or `to`); throws with every problem when the inventory has any. */
export function writeNotices(nameOrKey, to?: any) {
  const inv = inventory(nameOrKey);
  if (inv.problems.length)
    throw new Error(`third-party notices of ${inv.name}:\n${inv.problems.map((p) => `  ✗ ${p}`).join('\n')}`);
  const file = to ?? join(publishedPackages()[inv.name].dir, NOTICES);
  writeFileSync(file, render(inv));
  return { file, inventory: inv };
}

/** The inputs digest a toolchain notices file was made from, or null. */
export const noticesDigest = (text) => text.match(/^\[bake-third-party inputs ([0-9a-f]{64})\]$/m)?.[1] ?? null;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...args] = process.argv.slice(2);
  const all = Object.keys(publishedPackages());
  if (mode === '--write' && args.length === 1) {
    const { file, inventory: inv } = writeNotices(args[0]);
    console.log(`✓ ${relative(repo, file)}: ${inv.components.length} third-party components`);
  } else if (mode === '--runtime' && args.length >= 1) {
    // The notices of a runtime build (tools/build-xcframework, tools/build-android-aar): JSON and text in --out.
    const kind = args[0];
    const opt = (name) => {
      const i = args.indexOf(name);
      return i > 0 ? args[i + 1] : undefined;
    };
    const out = resolve(opt('--out') ?? '.');
    const components = runtimeComponents(kind, {
      where: opt('--where') ?? `the BakeNative ${kind} runtime`,
      triples: opt('--triples')?.split(','),
    });
    writeOutputNotices(out, {
      title: `BakeNative ${kind} runtime ${compat['@bake-native/core']}`,
      generator: 'tools/release/third-party.ts (https://github.com/gronxb/bake-native)',
      components,
    });
    console.log(`✓ ${relative(process.cwd(), join(out, NOTICES))}: ${components.length} components`);
  } else if (mode === '--list' || mode === '--check') {
    let failed = false;
    const names = args.length ? args : all;
    const packages = publishedPackages();
    await prefetchPackedFiles(names.filter((n) => packages[n] && !packages[n].key).map((n) => packages[n].dir));
    for (const name of names) {
      const inv = inventory(name, { strict: false });
      const licenses = [
        ...new Set(inv.components.flatMap((c) => chosenLicenses(c.license, SCOPED[c.name]?.license))),
      ].sort();
      if (mode === '--list') {
        console.log(`${inv.name} ${inv.version}: ${inv.components.length} components`);
        for (const c of inv.components)
          console.log(`  ${c.name} ${c.version ?? ''} (${c.license}): ${c.where.join(', ')}`);
      } else if (!inv.problems.length)
        console.log(
          `✓ ${inv.name}: ${inv.components.length} third-party components${licenses.length ? `; used under ${licenses.join(', ')}` : ''}`,
        );
      for (const p of inv.problems) console.error(`✗ ${p}`);
      for (const n of inv.notes) console.log(`! ${inv.name}: ${n}`);
      failed ||= inv.problems.length > 0;
      for (const c of inv.components)
        if (SCOPED[c.name])
          console.log(
            `! ${inv.name}: ${c.name} (${c.license}) is allowed for this component only: ${SCOPED[c.name].why}`,
          );
    }
    // The runtimes app outputs contain (bake build writes their notices into the app): every
    // component has a license text on the allowlist. The Windows host is the app's own
    // (examples/windows stands in for it: the same crates as the toolchain's bakenative-app).
    if (!args.length) {
      for (const kind of ['apple', 'android']) {
        const notes = [];
        const { components, problems } = runtimeInventory(kind, { where: `the ${kind} runtime`, strict: false, notes });
        if (mode === '--check' && !problems.length)
          console.log(`✓ the ${kind} runtime in an app: ${components.length} components`);
        for (const p of problems) console.error(`✗ the ${kind} runtime: ${p}`);
        for (const n of notes) console.log(`! the ${kind} runtime: ${n}`);
        failed ||= problems.length > 0;
      }
    }
    if (failed) process.exit(1);
  } else {
    console.error(
      'usage: third-party.ts --check | --list [package...] | --write <package> | --runtime apple|android --out <dir> [--where <label>] [--triples a,b]',
    );
    process.exit(2);
  }
}
