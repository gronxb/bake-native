#!/usr/bin/env node
// BakeNative.xcframework: the whole native runtime as ONE binary framework per slice.
//
//   node tools/build-xcframework/build.ts [--out dist/xcframework] [--force] [--slices mac]   (pnpm xcframework)
//
//   ios-arm64            BakeNativeKit.framework      (iOS device)
//   ios-arm64-simulator  BakeNativeKit.framework      (iOS simulator, Apple Silicon)
//   macos-arm64          BakeNativeAppKit.framework   (macOS, versioned bundle)
//
// Each framework is a single Swift module compiled from BakeNativeApple (native/apple: the Rust core
// driver, CoreText text backend, SVG replay, spec module runtime, SwiftUI controls) + the platform host
// (native/uikit or native/appkit), with the Rust core (libbake_abi.a: the bake_* C ABI, bake_text_*
// and the Hermes bridge) and Hermes itself (native/hermes/artifacts/static/<platform>/libhermes.a,
// `pnpm hermes`) linked statically with -hidden-l. Host apps `import BakeNativeKit` /
// `import BakeNativeAppKit` and need nothing else: no hermesvm.framework, no C++ interop.
//
// Sources are not edited: they are staged into the build directory with the cross-module imports
// (`import BakeNativeApple`, ...) removed, `BakeNativeApple.X` qualifications pointed at the merged
// module, and the C modules (`CBakeNativeRust`, `CBakeText`) imported `internal`, so they are used for
// the implementation only and never appear in the .swiftinterface (they are found through a
// private module map that is not shipped).
//
// Output is cached by a key over every input (sources, Hermes archives, compiler, this script,
// the Rust core features).
//
//   BAKE_XCFRAMEWORK_JOBS=1           slices built at once (default: all of them)
//   BAKE_RUST_FEATURES=perf-monitor   extra Rust core features of bake-abi (comma separated), as for
//                                    tools/build-rust-apple.sh; perf-monitor also compiles the
//                                    monitor's Swift side in (BAKE_PERF_MONITOR), as
//                                    BAKE_PERF_MONITOR_BUILD=1 does for the SwiftPM package
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import {
  RUNTIME_MODULE,
  SLICES,
  buildFramework,
  createXCFramework,
  hashFiles,
  listFiles,
  run,
  swiftVersion,
} from '../../packages/cli/src/xcframework.ts';

import { checkOutputNotices, REQUIRED, writeOutputNotices } from '../../packages/cli/src/notices.ts';
import { runtimeComponents } from '../release/third-party.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '../..');
const native = join(repo, 'native');
// SwiftPM may clean .build while a CLI package or a release is compiling.
const work = join(repo, '.bake/xcframework-runtime');
const artifacts = join(native, 'hermes/artifacts');
// BakeNativeCore: the compatibility name app sources (native module files) may still import.
const MERGED = ['BakeNativeApple', 'BakeNativeCore'];
const rust = join(native, 'rust');
const abiInclude = join(rust, 'apple/Sources/CBakeNativeRust/include');
const abiModuleMap = join(abiInclude, 'module.modulemap');
const RUST_TARGET = { ios: 'aarch64-apple-ios', 'ios-sim': 'aarch64-apple-ios-sim' };
/** bake-abi features: hermes plus BAKE_RUST_FEATURES. */
const rustFeatures = () =>
  [
    'hermes',
    ...(process.env.BAKE_RUST_FEATURES || '')
      .split(',')
      .map((f) => f.trim())
      .filter(Boolean),
  ].join(',');

async function abiLibrary(slice) {
  const target = RUST_TARGET[slice];
  const dir = resolve(process.env.CARGO_TARGET_DIR || join(work, 'rust'));
  await run(
    'cargo',
    [
      'build',
      '--manifest-path',
      join(rust, 'Cargo.toml'),
      '--target-dir',
      dir,
      '--locked',
      '--release',
      '--target',
      target,
      '-p',
      'bake-abi',
      '--lib',
      '--features',
      rustFeatures(),
    ],
    { cwd: rust },
  );
  return { dir: join(dir, target, 'release'), name: 'bake_abi' };
}
export const DEFAULT_OUT = join(repo, 'dist/xcframework');

/** The platform host's String Catalog (iOS). */
const catalog = (_os?: any) => join(native, 'uikit', 'Resources/Localizable.xcstrings');

/** Swift sources of the iOS runtime (native/uikit/Sources). */
function runtimeSources(_os?: any) {
  return listFiles(join(native, 'uikit/Sources'), '.swift');
}
// The Hermes bridge is inside libbake_abi.a (bake-abi feature `hermes`): no C++ of our own here.
const CXX = [];
// Every C header exported by CBakeNativeRust (bake_core.h, bake_jsi_c.h, bake_svg.h).
const HEADERS = existsSync(abiInclude)
  ? readdirSync(abiInclude)
      .filter((h) => h.endsWith('.h'))
      .sort()
      .map((h) => join(abiInclude, h))
  : [];

/** The source rewrite that merges the runtime modules into `module` (staged copies only). */
export function mergeSource(text, module) {
  const names = MERGED.join('|');
  return (
    text
      // Any attribute before the import (`@_exported`, `@_spi(Testing)`): the merged module has the
      // SPI too, so nothing is lost.
      .replace(
        new RegExp(`^[ \\t]*(?:@[A-Za-z_]+(?:\\([^)]*\\))?[ \\t]+)*import[ \\t]+(${names})[ \\t]*$`, 'gm'),
        '// (merged into this module)',
      )
      .replace(/^([ \t]*)(?:@_exported[ \t]+)?import[ \t]+(CBakeNativeRust|CBakeText)[ \t]*$/gm, '$1internal import $2')
      // Merging CSS and SwiftUI brings both ColorScheme types into the same file scope.
      .replace('let scheme: ColorScheme? = switch m["scheme"]', 'let scheme: SwiftUI.ColorScheme? = switch m["scheme"]')
      // Module selector (`M::T`), not `M.T`: still right when the module has a type named like
      // itself (--embed-runtime: module ExampleApp with `public enum ExampleApp`).
      .replace(new RegExp(`\\b(${names})\\.(?=[A-Z])`, 'g'), `${module}::`)
  );
}

/**
 * Stages the runtime as Swift module `module` for `slice` under `dir`; returns the
 * buildFramework() inputs (sources, C++ files, private include paths, static Hermes).
 * Also used by `bake build --xcframework --embed-runtime` (module = the app product).
 */
export async function stageRuntime(slice, module, dir) {
  const os = SLICES[slice].os;
  const src = join(dir, 'src');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(src, { recursive: true });
  const swift = runtimeSources(os).map((file) => {
    // Unique basenames: one module may not contain two files with the same name (Text.swift).
    const staged = join(src, relative(native, file).replaceAll('/', '_'));
    let source = readFileSync(file, 'utf8');
    if (
      /^import SwiftUI$/m.test(source) &&
      /ObservableObject|@Published/.test(source) &&
      !/^import Combine$/m.test(source)
    ) {
      source = 'import Combine\n' + source;
    }
    writeFileSync(staged, `// staged from ${relative(repo, file)}\n` + mergeSource(source, module));
    return staged;
  });
  const lib = join(artifacts, 'static', SLICES[slice].sdk);
  if (!existsSync(join(lib, 'libhermes.a'))) {
    throw new Error(
      `${relative(repo, lib)}/libhermes.a is missing: run \`pnpm hermes\` (builds the static Hermes archives too)`,
    );
  }
  // The host's localized strings (VoiceOver: native/uikit/Resources/Localizable.xcstrings) as
  // <lang>.lproj next to the binary, where `BakeAxStrings` looks them up (Bundle(for:)).
  let localizations;
  if (existsSync(catalog(os))) {
    localizations = join(dir, 'lproj');
    await run('xcrun', ['xcstringstool', 'compile', catalog(os), '--output-directory', localizations]);
  }
  // The third-party notices of what this slice links (the Rust core's crates, the Rust standard
  // library, Hermes): THIRD_PARTY_NOTICES.txt / .json in the framework's resources, so every app
  // that embeds the framework carries them (and `bake build` merges them into its outputs').
  const notices = join(dir, 'notices');
  writeOutputNotices(notices, {
    title: `${module}.framework (${slice}) ${version()}`,
    generator: 'tools/build-xcframework (BakeNative)',
    components: runtimeComponents('apple', { triples: [RUST_TARGET[slice]], where: `${module}.framework` }),
  });
  return {
    swift,
    cxx: CXX,
    extraResources: notices,
    // Use the same private module map as SwiftPM. Staging a second map redefines CBakeNativeRust.
    includes: [abiInclude, join(artifacts, 'include')],
    staticLibs: [await abiLibrary(slice), { dir: lib, name: 'hermes' }],
    keepSymbols: ['_bake_doc_new'],
    localizations,
    // The hosts' internals are `package` (native/swift-public-api.txt): the runtime module (or an
    // app product the runtime is merged into) is a member of the BakeNative package; an app's own
    // module is not, so it sees only the public API.
    // bake_jsi.cpp weak-imports the app's optional Intl installer. Allow exactly that
    // symbol to be supplied by the host, including when embedding the runtime.
    swiftFlags: ['-package-name', 'BakeNative', '-Xlinker', '-U', '-Xlinker', '_bake_app_install_intl'],
  };
}

export function version() {
  return JSON.parse(readFileSync(join(repo, 'packages/core/package.json'), 'utf8')).version;
}

/** Cache key: every runtime input. */
export function runtimeKey() {
  const files = [
    ...new Set([
      ...runtimeSources(),
      ...listFiles(join(native, 'jsi'), '.cpp'),
      ...listFiles(join(native, 'jsi'), '.h'),
      ...CXX,
      ...HEADERS,
      ...[catalog()].filter((f) => existsSync(f)),
      fileURLToPath(import.meta.url),
      join(repo, 'packages/cli/src/xcframework.ts'),
      join(repo, 'packages/compiler/src/bundle-compat.ts'),
      // The notices in each framework (stageRuntime).
      join(repo, 'packages/cli/src/notices.ts'),
      join(repo, 'tools/release/third-party.ts'),
    ]),
  ];
  files.push(abiModuleMap, join(rust, 'Cargo.toml'), join(rust, 'Cargo.lock'));
  for (const dir of ['crates', 'vendor']) {
    const root = join(rust, dir);
    if (existsSync(root)) files.push(...listFiles(root, '.rs'), ...listFiles(root, 'Cargo.toml'));
  }
  const libs = Object.values(SLICES).map(({ sdk: p }) => {
    const f = join(artifacts, 'static', p, 'libhermes.a');
    return existsSync(f) ? `${p}:${statSync(f).size}:${statSync(f).mtimeMs}` : `${p}:missing`;
  });
  return hashFiles(
    files,
    [
      version(),
      swiftVersion(),
      execFileSync('rustc', ['-Vv'], { encoding: 'utf8' }),
      `features ${rustFeatures()}`,
      ...libs,
    ].join('\n'),
  );
}

/** Checks the "nothing leaks" contract; returns a short report (throws on a leak). */
export async function verifyRuntime(results) {
  const lines = [];
  for (const [slice, r] of Object.entries<any>(results)) {
    const module = RUNTIME_MODULE[SLICES[slice].os];
    const binary = join(r.framework, module);
    const links = (await run('otool', ['-L', binary]))
      .split('\n')
      .slice(1)
      .map((l) => l.trim().split(' (')[0])
      .filter(Boolean);
    const externalRuntime = links.filter((l) => /hermes|bake_abi/i.test(l));
    if (externalRuntime.length) throw new Error(`${slice}: links ${externalRuntime}`);
    const exported = (await run('nm', ['-gU', binary])).split('\n').filter(Boolean);
    // Only Swift (and the ObjC metadata of its UIView / NSView subclasses) may be exported.
    const leaked = exported.filter((l) => !/ _\$s| _OBJC_(METACLASS|CLASS)_\$__TtC/.test(l));
    if (leaked.length)
      throw new Error(
        `${slice}: ${leaked.length} Hermes/JSI/Rust/C ABI symbols exported, e.g. ${leaked.slice(0, 3).join(' | ')}`,
      );
    const symbols = await run('nm', [binary]);
    if (!/^\w+ [tT] _bake_doc_new$/m.test(symbols)) throw new Error(`${slice}: missing the linked Rust host ABI`);
    for (const iface of [r.interface, r.privateInterface]) {
      const text = readFileSync(iface, 'utf8');
      const bad = text.match(
        /\b(BakeNativeHermes|HermesBridge|BakeNativeApple|BakeNativeSVG|CBakeNativeRust|CBakeText|bake_\w+|Cxx|cxx-interoperability-mode=default)\b/g,
      );
      if (bad) throw new Error(`${relative(repo, iface)} mentions ${[...new Set(bad)].join(', ')}`);
    }
    const notices = checkOutputNotices(r.resources, {
      expect: [REQUIRED.bakeNative, REQUIRED.hermes, REQUIRED.rustStd],
    });
    if (notices.length) throw new Error(`${slice}: third-party notices: ${notices.join('; ')}`);
    const imports = readFileSync(r.interface, 'utf8')
      .match(/^import \S+/gm)
      .map((l) => l.slice(7));
    lines.push(
      `${slice.padEnd(8)} ${(statSync(binary).size / 1e6).toFixed(2)} MB  ` +
        `links ${links.filter((l) => !/^(\/System\/|\/usr\/lib\/|@rpath\/)/.test(l)).join(', ') || 'system libraries only'}  ` +
        `imports ${imports.filter((m) => !m.startsWith('_') && m !== 'Swift').join(', ')}  exports ${exported.length} Swift symbols`,
    );
  }
  return lines;
}

/** Builds (or reuses) <out>/BakeNative.xcframework; returns its path. */
export async function buildRuntime({
  out = DEFAULT_OUT,
  force = false,
  log = console.log,
  slices = Object.keys(SLICES),
} = {}) {
  const xcf = join(out, 'BakeNative.xcframework');
  const stamp = join(out, 'BakeNative.key');
  const key = runtimeKey() + (slices.length === Object.keys(SLICES).length ? '' : `-${slices.join('+')}`);
  if (!force && existsSync(xcf) && existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === key) {
    log(`BakeNative.xcframework up to date (${key}): ${relative(process.cwd(), xcf)}`);
    return xcf;
  }
  const t0 = performance.now();
  const results = {};
  const buildSlice = async (slice) => {
    const t = performance.now();
    const module = RUNTIME_MODULE[SLICES[slice].os];
    const spec = await stageRuntime(slice, module, join(work, 'stage', slice));
    // A perf-monitor core links the monitor's Swift side only with BAKE_PERF_MONITOR defined (as
    // BAKE_PERF_MONITOR_BUILD=1 does for the SwiftPM package); without it a Release runtime drops it.
    const perf = rustFeatures().split(',').includes('perf-monitor') ? ['-D', 'BAKE_PERF_MONITOR'] : [];
    results[slice] = await buildFramework({
      ...spec,
      swiftFlags: [...(spec.swiftFlags ?? []), ...perf],
      module,
      slice,
      bundleId: `com.bakenative.${module}`,
      version: version(),
      work: join(work, 'build', slice),
      out: join(work, 'frameworks', slice),
    });
    log(`  ${slice.padEnd(8)} ${module}.framework  ${((performance.now() - t) / 1000).toFixed(0)}s`);
  };
  // BAKE_XCFRAMEWORK_JOBS=1: one slice at a time (a shared machine); default: every slice at once.
  const jobs = Math.max(1, Number(process.env.BAKE_XCFRAMEWORK_JOBS) || slices.length);
  const queue = [...slices];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      for (let slice = queue.shift(); slice; slice = queue.shift()) await buildSlice(slice);
    }),
  );
  for (const line of await verifyRuntime(results)) log(`  ${line}`);
  mkdirSync(out, { recursive: true });
  await createXCFramework(
    slices.map((s) => results[s].framework),
    xcf,
  );
  writeFileSync(stamp, key + '\n');
  log(
    `BakeNative.xcframework (${key}) in ${((performance.now() - t0) / 1000).toFixed(0)}s: ${relative(process.cwd(), xcf)}`,
  );
  return xcf;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outIdx = args.indexOf('--out');
  // --slices mac (or ios,ios-sim): only those slices (e.g. a checkout with only the macOS Hermes).
  const slicesIdx = args.indexOf('--slices');
  buildRuntime({
    out: outIdx >= 0 ? resolve(args[outIdx + 1]) : DEFAULT_OUT,
    force: args.includes('--force'),
    ...(slicesIdx >= 0 ? { slices: args[slicesIdx + 1].split(',') } : {}),
  }).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
