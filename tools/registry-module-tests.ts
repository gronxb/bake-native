#!/usr/bin/env node
// The registry modules' own unit tests across macOS (Swift), Windows (Rust), Android (Kotlin /
// Robolectric), Web (Vitest), and optionally iOS simulator (XCTest):
//   node tools/registry-module-tests.ts                   macOS: *Tests.swift, swift test
//   node tools/registry-module-tests.ts --target ios --device <udid>
//                                                          iOS: *Tests.swift, xcodebuild test
//   node tools/registry-module-tests.ts --target windows  Rust #[cfg(test)] tests: cargo test on
//                                                          Windows; elsewhere cargo test on portable
//                                                          modules + cargo check --tests for
//                                                          x86_64-pc-windows-msvc
//   node tools/registry-module-tests.ts --target android  Kotlin *Test.kt via Gradle
//                                                          :registry-modules:testDebugUnitTest
//   node tools/registry-module-tests.ts --target web      Web/JS & hasNative() fail-closed Vitest
//   node tools/registry-module-tests.ts --target all      runs web, mac, windows, android
//   --module <name>                                        only that module (repeatable)
//   --if-available                                         windows, off Windows: skip MSVC check if
//                                                          x86_64-pc-windows-msvc target is absent
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  appUnits,
  desktopPluginMacFiles,
  desktopPluginWindowsFiles,
  kotlinSpec,
  parseModuleSpec,
  rustId,
  snake,
  swiftSpec,
  type ModuleSpec,
} from '../packages/codegen/src/index.ts';
import {
  TEST_APP_ID,
  appDirectoriesRustTests,
  appDirectoriesSwiftTests,
} from '../packages/codegen/test/app-directories-cases.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const registry = join(repo, 'registry/modules');

const { values: o } = parseArgs({
  options: {
    target: { type: 'string', default: 'mac' },
    device: { type: 'string' },
    module: { type: 'string', multiple: true },
    out: { type: 'string' },
    'if-available': { type: 'boolean' },
  },
});

const VALID_TARGETS = ['mac', 'ios', 'windows', 'android', 'web', 'all'];
if (!VALID_TARGETS.includes(o.target)) {
  throw new Error(`--target ${o.target}: expected one of ${VALID_TARGETS.join(', ')}`);
}
if (o.target === 'ios' && !o.device) {
  throw new Error('--target ios needs --device <udid> of a free booted simulator (nothing here picks or creates one)');
}

interface DiscoveredModule {
  name: string;
  kind: 'module' | 'view';
  module: string;
  spec: ModuleSpec | null;
  files: { path: string; text: string }[];
}

function discoverModules(): DiscoveredModule[] {
  const available = readdirSync(registry)
    .filter((name) => existsSync(join(registry, name, 'module.json')))
    .sort();
  if (o.module?.length) {
    const unknown = o.module.filter((name) => !available.includes(name));
    if (unknown.length) {
      throw new Error(
        `unknown --module ${unknown.join(', ')} (available: ${available.join(', ')})`,
      );
    }
  }
  const result: DiscoveredModule[] = [];
  for (const name of available) {
    if (o.module?.length && !o.module.includes(name)) continue;
    const dir = join(registry, name);
    const manifestPath = join(dir, 'module.json');
    const meta = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const kind: 'module' | 'view' = meta.kind === 'view' ? 'view' : 'module';
    const paths = readdirSync(dir)
      .filter((f) => !f.startsWith('.') && f !== 'module.json')
      .sort();
    const specFile = paths.find((p) => p.endsWith('.native.ts'));
    const spec = kind === 'module' && specFile ? parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile) : null;
    const modName = spec?.name ?? (specFile ? specFile.replace(/\.native\.ts$/, '') : name);
    result.push({
      name,
      kind,
      module: modName,
      spec,
      files: paths.map((p) => ({ path: p, text: readFileSync(join(dir, p), 'utf8') })),
    });
  }
  return result;
}

function withCargoPath(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const cargoBin = process.env.HOME ? join(process.env.HOME, '.cargo', 'bin') : '';
  if (cargoBin && existsSync(cargoBin) && !(baseEnv.PATH ?? '').includes(cargoBin)) {
    return { ...baseEnv, PATH: `${cargoBin}:${baseEnv.PATH ?? ''}` };
  }
  return { ...baseEnv };
}

function run(cmd: string, args: string[], opts: Record<string, any> = {}): void {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const SWIFT_TEST_HELPERS = `// Test-only invocation helpers matching BakeNativeModule runtime conversions without Hermes.
import Foundation

private func bakeNormalizeTestArg(_ value: Any) -> Any {
  if let num = value as? NSNumber {
    if CFGetTypeID(num) == CFBooleanGetTypeID() { return value }
    if value is Int { return Double(num.intValue) }
    return value
  }
  if let arr = value as? [Any] { return arr.map(bakeNormalizeTestArg) }
  if let dict = value as? [String: Any] { return dict.mapValues(bakeNormalizeTestArg) }
  return value
}

public extension BakeNativeModule {
  func invoke(_ name: String, _ args: [Any] = []) throws -> Any? {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    if let value = member.value { return value() }
    if let call = member.call { return try call(args.map(bakeNormalizeTestArg)) }
    throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not a synchronous member")
  }

  func invokeAsync(_ name: String, _ args: [Any] = []) async throws -> Any? {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    guard let callAsync = member.callAsync else {
      throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not an async member")
    }
    let normalized = args.map(bakeNormalizeTestArg)
    let boxed: BakeNativeAny = try await withCheckedThrowingContinuation { cont in
      do {
        try callAsync(normalized, BakeNativePromiseHandle { result in
          switch result {
          case .success(let value): cont.resume(returning: BakeNativeAny(value))
          case .failure(let error): cont.resume(throwing: error)
          }
        })
      } catch {
        cont.resume(throwing: error)
      }
    }
    return boxed.value
  }

  func subscribe(_ name: String, emit: @escaping @Sendable (Any?) -> Void) throws -> BakeNativeSubscription {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    guard let sub = member.subscribe else {
      throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not an event member")
    }
    return try sub(emit)
  }
}
`;

const SWIFT_IOS_TEST_HELPERS = `// Test-only invocation helpers for iOS RegistryModuleTests via @testable BakeNativeKit.
import Foundation
@testable import BakeNativeKit

private func bakeNormalizeTestArg(_ value: Any) -> Any {
  if let num = value as? NSNumber {
    if CFGetTypeID(num) == CFBooleanGetTypeID() { return value }
    if value is Int { return Double(num.intValue) }
    return value
  }
  if let arr = value as? [Any] { return arr.map(bakeNormalizeTestArg) }
  if let dict = value as? [String: Any] { return dict.mapValues(bakeNormalizeTestArg) }
  return value
}

extension BakeNativeModule {
  func invoke(_ name: String, _ args: [Any] = []) throws -> Any? {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    if let value = member.value { return value() }
    if let call = member.call { return try call(args.map(bakeNormalizeTestArg)) }
    throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not a synchronous member")
  }

  func invokeAsync(_ name: String, _ args: [Any] = []) async throws -> Any? {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    guard let callAsync = member.callAsync else {
      throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not an async member")
    }
    let normalized = args.map(bakeNormalizeTestArg)
    let boxed: BakeNativeAny = try await withCheckedThrowingContinuation { cont in
      do {
        try callAsync(normalized, BakeNativePromiseHandle(complete: { result in
          switch result {
          case .success(let value): cont.resume(returning: BakeNativeAny(value))
          case .failure(let error): cont.resume(throwing: error)
          }
        }))
      } catch {
        cont.resume(throwing: error)
      }
    }
    return boxed.value
  }

  func subscribe(_ name: String, emit: @escaping @Sendable (Any?) -> Void) throws -> BakeNativeSubscription {
    guard let member = bakeNativeMembers.first(where: { $0.name == name }) else {
      throw BakeNativeModuleError(code: "E_UNKNOWN_FUNCTION", name)
    }
    guard let sub = member.subscribe else {
      throw BakeNativeModuleError(code: "E_NATIVE", "\\(name) is not an event member")
    }
    return try sub(emit)
  }
}
`;

const RUST_TEST_MODULE_HELPERS = `
// Test-only invocation harness matching greenfield-windows-runtime.ts without Hermes or GPUI.
#[cfg(test)]
pub(crate) struct TestModule(
    pub Box<dyn Fn(bool, &str, &[Any]) -> Result<Any, ModuleError>>,
);

#[cfg(test)]
impl TestModule {
    pub fn invoke(&self, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        self.call(false, name, args)
    }

    pub fn invoke_async(&self, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        self.call(true, name, args)
    }

    fn call(&self, worker: bool, name: &str, args: &[Any]) -> Result<Any, ModuleError> {
        (self.0)(worker, name, args)
    }
}
`;

function rustTestHelperForSpec(spec: ModuleSpec): string {
  const testCalls: string[] = [];
  for (const m of spec.members) {
    const method = rustId(snake(m.name));
    if (m.kind === 'constant') {
      testCalls.push(`        (false, "${m.name}", 0) => Ok(encode(module.${method}())),`);
      continue;
    }
    if (m.kind === 'event') continue;
    const args = m.params.map((_, i) => `argument(args, ${i})?`).join(', ');
    const required = m.params.filter((p) => !p.optional).length;
    const async = m.kind === 'asyncFunction';
    const count = `${required}..=${m.params.length}`;
    testCalls.push(`        (${async}, "${m.name}", ${count}) => module.${method}(${args}).map(encode),`);
  }
  return `
#[cfg(test)]
pub(crate) fn ${snake(spec.name)}_module(module: impl ${spec.name}Spec) -> TestModule {
    TestModule(Box::new(move |worker, name, args| match (worker, name, args.len()) {
${testCalls.join('\n')}
        _ => Err(ModuleError::new("E_ARGUMENT", format!("invalid call to {name}"))),
    }))
}
`;
}

function runMac(allModules: DiscoveredModule[], outOverride?: string): void {
  const modules = allModules.filter((m) => m.kind === 'module' && m.spec && m.files.some((f) => /Tests\.swift$/.test(f.path)));
  if (!modules.length) {
    console.log('no registry module has mac tests');
    return;
  }
  const out = resolve(outOverride ?? join(repo, '.bake-check/registry-modules/mac'));
  const scratch = `${out}-build`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const units = appUnits(
    'mac',
    modules.map((m) => ({
      name: m.name,
      module: m.module,
      locked: true,
      files: m.files.filter((f) => !/Tests\.swift$/.test(f.path)),
    })),
  );
  const specs = new Map(modules.map((m) => [m.module, m.spec!]));
  const pluginFiles = desktopPluginMacFiles(units, specs, TEST_APP_ID);

  for (const f of pluginFiles) {
    const dest = join(out, 'Sources/BakeNativeAppModules', f.path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, f.text);
  }
  writeFileSync(join(out, 'Sources/BakeNativeAppModules/BakeModuleTestHelpers.swift'), SWIFT_TEST_HELPERS);

  for (const m of modules) {
    for (const f of m.files.filter((x) => /Tests\.swift$/.test(x.path))) {
      const dest = join(out, 'Tests/RegistryModuleTests', m.name, f.path);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(registry, m.name, f.path), dest);
    }
  }

  mkdirSync(join(out, 'Tests/RegistryModuleTests'), { recursive: true });
  writeFileSync(join(out, 'Tests/RegistryModuleTests/AppDirectoriesTests.swift'), appDirectoriesSwiftTests());

  writeFileSync(
    join(out, 'Package.swift'),
    `// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "BakeNativeRegistryModuleTests",
  platforms: [.macOS(.v14)],
  products: [.library(name: "BakeNativeAppModules", targets: ["BakeNativeAppModules"])],
  targets: [
    .target(name: "BakeNativeAppModules", path: "Sources/BakeNativeAppModules"),
    .testTarget(
      name: "RegistryModuleTests",
      dependencies: ["BakeNativeAppModules"],
      path: "Tests/RegistryModuleTests"
    ),
  ]
)
`,
  );

  console.log(`registry modules with mac tests (${modules.length}): ${modules.map((m) => m.name).join(', ')} -> ${relative(repo, out)}`);
  run('swift', ['test', '--package-path', out, '--scratch-path', scratch]);
  console.log('registry module tests passed (mac)');
}

function runIos(allModules: DiscoveredModule[], device: string, outOverride?: string): void {
  const modules = allModules.filter((m) => m.kind === 'module' && m.spec && m.files.some((f) => /Tests\.swift$/.test(f.path)));
  if (!modules.length) {
    console.log('no registry module has ios tests');
    return;
  }
  const out = resolve(outOverride ?? join(repo, '.bake-check/registry-modules/ios'));
  const scratch = `${out}-build`;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const units = appUnits(
    'ios',
    modules.map((m) => ({
      name: m.name,
      module: m.module,
      locked: true,
      files: m.files.filter((f) => !/Tests\.swift$/.test(f.path)),
    })),
  );
  for (const m of modules) {
    const dest = join(out, 'Sources/BakeNativeAppModules/Generated', `${m.module}Spec.swift`);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, swiftSpec(m.spec!));
  }
  for (const u of units) {
    for (const f of u.files) {
      const dest = join(out, 'Sources/BakeNativeAppModules/App', u.name, f.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, f.text);
    }
  }
  mkdirSync(join(out, 'Tests/RegistryModuleTests'), { recursive: true });
  writeFileSync(join(out, 'Tests/RegistryModuleTests/BakeModuleTestHelpers.swift'), SWIFT_IOS_TEST_HELPERS);
  for (const m of modules) {
    for (const f of m.files.filter((x) => /Tests\.swift$/.test(x.path))) {
      const dest = join(out, 'Tests/RegistryModuleTests', m.name, f.path);
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(registry, m.name, f.path), dest);
    }
  }

  const bakeNativePath = relative(out, repo).split('\\').join('/');
  writeFileSync(
    join(out, 'Package.swift'),
    `// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "BakeNativeAppModules",
  platforms: [.iOS(.v16)],
  products: [.library(name: "BakeNativeAppModules", targets: ["BakeNativeAppModules"])],
  dependencies: [
    .package(name: "BakeNative", path: ${JSON.stringify(bakeNativePath)}),
  ],
  targets: [
    .target(
      name: "BakeNativeAppModules",
      dependencies: [
        .product(name: "BakeNativeKit", package: "BakeNative"),
      ],
      path: "Sources/BakeNativeAppModules"
    ),
    .testTarget(
      name: "RegistryModuleTests",
      dependencies: [
        "BakeNativeAppModules",
        .product(name: "BakeNativeKit", package: "BakeNative"),
      ],
      path: "Tests/RegistryModuleTests"
    ),
  ]
)
`,
  );

  console.log(`registry modules with ios tests (${modules.length}): ${modules.map((m) => m.name).join(', ')} -> ${relative(repo, out)}`);
  run(
    'xcodebuild',
    [
      'test',
      '-quiet',
      '-scheme',
      'BakeNativeAppModules',
      '-destination',
      `platform=iOS Simulator,id=${device}`,
      '-derivedDataPath',
      scratch,
      'ARCHS=arm64',
      'ONLY_ACTIVE_ARCH=YES',
    ],
    { cwd: out },
  );
  console.log('registry module tests passed (ios)');
}

function writeRustCrate(modules: DiscoveredModule[], out: string): void {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const units = appUnits(
    'windows',
    modules.map((m) => ({ name: m.name, module: m.module, locked: true, files: m.files })),
  );
  const specs = new Map(modules.map((m) => [m.module, m.spec!]));
  const files = desktopPluginWindowsFiles(units, specs, [], undefined, TEST_APP_ID);

  for (const f of files) {
    let text = f.text;
    if (f.path === 'Cargo.toml') {
      text = text.replace('crate-type = ["cdylib"]', 'crate-type = ["rlib"]') + '\n[workspace]\n';
    } else if (f.path === 'src/modules.rs') {
      text += RUST_TEST_MODULE_HELPERS;
    } else if (f.path === 'src/app_directories.rs') {
      text += appDirectoriesRustTests();
    } else if (/^src\/.+_spec\.rs$/.test(f.path)) {
      const mod = modules.find((m) => `src/${snake(m.module)}_spec.rs` === f.path);
      if (mod?.spec) text += rustTestHelperForSpec(mod.spec);
    }
    const dest = join(out, f.path);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text);
  }
}

function hasWin32Ffi(m: DiscoveredModule): boolean {
  return m.files.some(
    (f) => f.path.endsWith('.rs') && (/#\[link\(/.test(f.text) || /extern\s+"system"/.test(f.text)),
  );
}

function runWindows(allModules: DiscoveredModule[], outOverride?: string): void {
  const modules = allModules.filter(
    (m) => m.kind === 'module' && m.spec && m.files.some((f) => f.path.endsWith('.rs') && /#\[cfg\(test\)\]/.test(f.text)),
  );
  if (!modules.length) {
    console.log('no registry module has windows tests');
    return;
  }
  const out = resolve(outOverride ?? join(repo, '.bake-check/registry-modules/windows'));
  const scratch = `${out}-build`;
  const env = withCargoPath({ ...process.env, CARGO_TARGET_DIR: scratch });

  writeRustCrate(modules, out);
  console.log(
    `registry modules with windows tests (${modules.length}): ${modules.map((m) => m.name).join(', ')} -> ${relative(repo, out)}`,
  );

  if (process.platform === 'win32') {
    run('cargo', ['test', '--manifest-path', join(out, 'Cargo.toml')], { env, cwd: repo });
    console.log('registry module tests passed (windows)');
    return;
  }

  // Off Windows: actually execute all portable (non-Win32-FFI) Rust module tests on the host,
  // AND compile-check every module's #[cfg(test)] suite for x86_64-pc-windows-msvc.
  const portable = modules.filter((m) => !hasWin32Ffi(m));
  if (portable.length) {
    const portableOut = `${out}-portable`;
    writeRustCrate(portable, portableOut);
    console.log(`running portable Rust module tests natively (${portable.length}): ${portable.map((m) => m.name).join(', ')}`);
    run('cargo', ['test', '--manifest-path', join(portableOut, 'Cargo.toml')], { env, cwd: repo });
  }

  const installed = spawnSync('rustup', ['target', 'list', '--installed'], { encoding: 'utf8', env }).stdout ?? '';
  if (!installed.split('\n').map((s) => s.trim()).includes('x86_64-pc-windows-msvc')) {
    if (o['if-available']) {
      console.log('skipped MSVC compile check: no x86_64-pc-windows-msvc rustup target (rustup target add x86_64-pc-windows-msvc)');
      return;
    }
    throw new Error('missing x86_64-pc-windows-msvc rustup target (pass --if-available to skip off Windows)');
  }
  run(
    'cargo',
    ['check', '--tests', '--target', 'x86_64-pc-windows-msvc', '--manifest-path', join(out, 'Cargo.toml')],
    { env, cwd: repo },
  );
  console.log('registry module tests passed (windows: portable tests executed + all MSVC tests compiled)');
}

function runAndroid(allModules: DiscoveredModule[], outOverride?: string): void {
  const modules = allModules.filter((m) => m.files.some((f) => /Test\.kt$/.test(f.path)));
  if (!modules.length) {
    console.log('no registry module has android tests');
    return;
  }
  const out = resolve(outOverride ?? join(repo, '.bake-check/registry-modules/android'));
  rmSync(out, { recursive: true, force: true });
  const mainKotlin = join(out, 'src/main/kotlin');
  const testKotlin = join(out, 'src/test/kotlin');
  const genKotlin = join(mainKotlin, 'com/bakenative/generated');
  mkdirSync(genKotlin, { recursive: true });
  mkdirSync(testKotlin, { recursive: true });

  for (const m of modules) {
    if (m.kind === 'module' && m.spec) {
      writeFileSync(join(genKotlin, `${m.module}Spec.kt`), kotlinSpec(m.spec, 'com.bakenative.generated'));
    }
    for (const f of m.files.filter((x) => x.path.endsWith('.kt'))) {
      const dest = /Test\.kt$/.test(f.path)
        ? join(testKotlin, 'app', m.name, f.path)
        : join(mainKotlin, 'app', m.name, f.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, f.text);
    }
  }
  // Tests of a module in a real root. They reach into the host, so they are not shipped with the module.
  const rootTests = join(repo, 'native/android/registry-modules/root-tests');
  cpSync(join(rootTests, 'ClosedRoot.kt'), join(testKotlin, 'root/ClosedRoot.kt'));
  for (const m of modules) {
    if (existsSync(join(rootTests, m.name)))
      cpSync(join(rootTests, m.name), join(testKotlin, 'root', m.name), { recursive: true });
  }

  console.log(
    `registry modules with android tests (${modules.length}): ${modules.map((m) => m.name).join(', ')} -> ${relative(repo, out)}`,
  );
  const gradlew = process.platform === 'win32' ? 'native/android/gradlew.bat' : 'native/android/gradlew';
  run(
    process.platform === 'win32' ? gradlew : 'sh',
    [
      ...(process.platform === 'win32' ? [] : [gradlew]),
      '--project-dir',
      'native/android',
      `-Pbakenative.registryModulesDir=${out}`,
      ':registry-modules:testDebugUnitTest',
      '--rerun',
    ],
    { cwd: repo },
  );
  console.log('registry module tests passed (android)');
}

function runWeb(allModules: DiscoveredModule[]): void {
  const moduleTests = allModules.flatMap((m) =>
    m.files.filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f.path)).map((f) => join('registry/modules', m.name, f.path)),
  );
  const suiteDir = join(repo, 'tests/native-modules/registry-modules');
  const suiteTests = existsSync(suiteDir)
    ? readdirSync(suiteDir)
        .filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f))
        .filter((f) => {
          if (!o.module?.length) return true;
          const stem = f.replace(/\.test\.[cm]?[jt]sx?$/, '');
          return o.module.includes(stem);
        })
        .sort()
        .map((f) => join('tests/native-modules/registry-modules', f))
    : [];
  const all = [...moduleTests, ...suiteTests];
  if (!all.length) {
    console.log('no registry module has web tests');
    return;
  }
  console.log(`registry module web tests (${all.length}): ${all.join(', ')}`);
  const vitest = join(repo, 'node_modules/vitest/vitest.mjs');
  run(process.execPath, [vitest, 'run', ...all], { cwd: repo });
  console.log('registry module tests passed (web)');
}

const discovered = discoverModules();
if (o.target === 'all') {
  runWeb(discovered);
  if (process.platform === 'darwin') runMac(discovered);
  runWindows(discovered);
  runAndroid(discovered);
} else if (o.target === 'mac') {
  runMac(discovered, o.out);
} else if (o.target === 'ios') {
  runIos(discovered, o.device!, o.out);
} else if (o.target === 'windows') {
  runWindows(discovered, o.out);
} else if (o.target === 'android') {
  runAndroid(discovered, o.out);
} else if (o.target === 'web') {
  runWeb(discovered);
}
