// Registration of an app's own modules and host functions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, onTestFinished } from 'vitest';
import { bundleAppModules, parseModuleSpec, registrationFiles, writeRegistration } from '@bake-native/codegen';
import { apps, bake, byPath, repo, tmp } from './native-link-support.ts';

const spec = (text, name) =>
  parseModuleSpec(`import type { Int, NativeModule } from '@bake-native/core';\n${text}`, `${name}.native.ts`);
const SPECS = new Map([
  [
    'OrderScreen',
    spec('export interface OrderScreen extends NativeModule { setTip(dollars: Int): void }', 'OrderScreen'),
  ],
  [
    'ActivityScreen',
    spec(
      'export interface ActivityScreen extends NativeModule { showDay(day: string, steps: Int): void }',
      'ActivityScreen',
    ),
  ],
  [
    'Analytics',
    spec('export interface Analytics extends NativeModule { track(event: string): Promise<void> }', 'Analytics'),
  ],
]);

test("BakeNativeBundleModules: the app's own modules the bundles call, as typed parameters, with their contracts", () => {
  const appModules = { required: ['OrderScreen', 'Haptics', 'Analytics'], optional: ['ActivityScreen'] };
  const files = byPath(registrationFiles('ios', ['Share'], { bakenative: '.', appModules, specs: SPECS }));
  const swift = files['BakeNativeBundleModules.swift'];
  // Built-ins are the host's: only the app's own, sorted; a required module is a required parameter.
  assert.match(swift, /static var entries: \[BakeNativeModuleEntry\] \{ BakeNativeAppModules\.entries \}/);
  assert.match(
    swift,
    /static func root\(activityScreen: \(any ActivityScreenSpec\)\? = nil, analytics: any AnalyticsSpec, orderScreen: any OrderScreenSpec\) -> BakeNativeModuleRegistry \{\n    let registry = BakeNativeModuleRegistry\(entries: entries\)\n/,
  );
  assert.match(swift, /registry\.register\(contentsOf: modules\.compactMap \{ \$0 \}\)\n    return registry/);
  assert.match(swift, /^import BakeNativeAppModules$/m);
  assert.match(
    swift,
    /^#if canImport\(BakeNativeApple\)\n@_spi\(BakeNativeGenerated\) import BakeNativeApple\n#elseif canImport\(BakeNativeKit\)\n@_spi\(BakeNativeGenerated\) import BakeNativeKit\n#endif$/m,
  );
  assert.doesNotMatch(swift, /Haptics/);
  assert.match(
    files['Sources/BakeNativeAppModules/Specs/OrderScreenSpec.swift'],
    /public protocol OrderScreenSpec: BakeNativeModule \{/,
  );
  assert.match(
    files['Sources/BakeNativeAppModules/Specs/AnalyticsSpec.swift'],
    /func track\(event: String\) async throws/,
  );
  const none = byPath(registrationFiles('mac', [], { bakenative: '.' }))['BakeNativeBundleModules.swift'];
  assert.match(none, /@_spi\(BakeNativeGenerated\) import BakeNativeCore/);
  assert.match(
    none,
    /static func root\(\) -> BakeNativeModuleRegistry \{\n    let registry = BakeNativeModuleRegistry\(entries: entries\)\n    return registry/,
  );
  // Kotlin and Rust: the same registration shape.
  const kt = byPath(registrationFiles('android', [], { appModules, specs: SPECS }));
  assert.match(
    kt['src/main/kotlin/com/bakenative/generated/BakeNativeBundleModules.kt'],
    /fun root\(activityScreen: ActivityScreenSpec\? = null, analytics: AnalyticsSpec, orderScreen: OrderScreenSpec\): List<BakeNativeModule> = listOfNotNull\(activityScreen, analytics, orderScreen\)/,
  );
  assert.match(
    kt['src/main/kotlin/com/bakenative/generated/AnalyticsSpec.kt'],
    /abstract suspend fun track\(event: String\)/,
  );
  const rs = byPath(registrationFiles('windows', [], { bakenative: '.', appModules, specs: SPECS }));
  assert.match(
    rs['bundle_modules.rs'],
    /pub fn root\(activity_screen: Option<impl ActivityScreenSpec>, analytics: impl AnalyticsSpec, order_screen: impl OrderScreenSpec\)/,
  );
  assert.match(rs['lib.rs'], /pub mod analytics_spec;/);
  assert.match(rs['Cargo.toml'], /bake-runtime = \{ path = "\.\/native\/rust\/crates\/bake-runtime" \}/);
  // A module the app calls without a spec is a build error naming the file to write.
  assert.throws(
    () =>
      registrationFiles('ios', [], {
        bakenative: '.',
        appModules: { required: ['Missing'], optional: [] },
        specs: SPECS,
      }),
    /native\.Missing: the app calls this module and there is no spec for it; declare it in native\/missing\/Missing\.native\.ts/,
  );
  assert.deepEqual(
    bundleAppModules([
      { manifest: { requires: { nativeModules: ['B'], optionalNativeModules: ['A', 'B'] } } },
      { manifest: { requires: { nativeModules: ['C'] } } },
      { manifest: { requires: {} } },
    ]),
    { required: ['B', 'C'], optional: ['A'] },
  );
});

test('a typed invoke wrapper and direct host calls survive the build and relink without generated specs', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  cpSync(join(apps, 'share/native'), join(root, 'native'), { recursive: true });
  cpSync(join(apps, 'share/bake-modules.json'), join(root, 'bake-modules.json'));
  const entry = join(root, 'src/App.tsx');
  const code = `import { invoke as call, hasNative, NativeModuleRegistry, Pressable } from '@bake-native/react';
function hello(name: string) { return call<string>('Greeting', 'hello', name); }
export default function App() {
  return <Pressable onPress={() => {
    call('Storage', 'get', 'name');
    NativeModuleRegistry.getEnforcing<{ reset(): void }>('Greeting').reset();
    if (hasNative('Analytics')) call('Analytics', 'track', hello('Ada'));
  }}>Hello</Pressable>;
}`;
  writeFileSync(entry, code);
  const run = (...args) =>
    spawnSync(process.execPath, [bake, ...args, '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  const build = run('build');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
  assert.deepEqual(requires.nativeModules, ['Greeting']);
  assert.deepEqual(requires.optionalNativeModules, ['Analytics']);
  assert.deepEqual(requires.runtimeCalls, { Analytics: ['track'], Greeting: ['hello', 'reset'] });
  assert.deepEqual(requires.modules, []);
  assert.equal(requires.native, undefined, 'invoke should not link unused Share');
  const link = run('native', 'link');
  assert.equal(link.status, 0, link.stdout + link.stderr);
  assert.ok(!existsSync(join(root, '.bake/native/ios/Sources/BakeNativeAppModules/Specs/GreetingSpec.swift')));
  writeFileSync(entry, code.replace("call<string>('Greeting', 'hello'", "call<string>('Share', 'typo'"));
  const mismatch = run('check');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /native\.Share\.typo/);
});

test('registry lookups keep required and optional host members in the built manifest', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  cpSync(join(apps, 'share/native'), join(root, 'native'), { recursive: true });
  cpSync(join(apps, 'share/bake-modules.json'), join(root, 'bake-modules.json'));
  const entry = join(root, 'src/App.tsx');
  const code = `import { NativeModuleRegistry as Registry, Pressable, type NativeModule } from '@bake-native/react';
interface Greeter extends NativeModule { hello(name: string): string }
const greeter = Registry.getEnforcing<Greeter>('Greeter');
export default function App() {
  return <Pressable onPress={() => {
    const analytics = Registry.get<{ track(message: string): void }>('Analytics');
    analytics?.track(greeter.hello('Ada'));
    Registry.get<{ capture(): void }>('Camera')?.capture();
  }}>Hello</Pressable>;
}`;
  writeFileSync(entry, code);
  const run = (command) =>
    spawnSync(process.execPath, [bake, command, '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  const build = run('build');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const { requires } = JSON.parse(readFileSync(join(root, 'dist/ios/manifest.json'), 'utf8'));
  assert.deepEqual(requires.nativeModules, ['Greeter']);
  assert.deepEqual(requires.optionalNativeModules, ['Analytics', 'Camera']);
  assert.deepEqual(requires.runtimeCalls, { Analytics: ['track'], Camera: ['capture'], Greeter: ['hello'] });
  assert.equal(requires.native, undefined);
  writeFileSync(entry, code.replace("'Greeter'", "'Share'"));
  const mismatch = run('check');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /native\.Share\.hello/);
});

test('a packaged app still declares the host capabilities it calls with invoke', (t) => {
  const root = tmp(t);
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { invoke } from '@bake-native/core';
export default function App() {
  return <bake-container onClick={() => invoke('Greeting', 'hello')}>Hello</bake-container>;
}`,
  );
  const check = (requires: string[]) => {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'sample', bakenative: { package: { requires } } }),
    );
    return spawnSync(process.execPath, [bake, 'check', '--root', root, '--target', 'ios'], { encoding: 'utf8' });
  };
  const missing = check([]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /native\.Greeting.*declared host capability/);
  const provided = check(['Greeting']);
  assert.equal(provided.status, 0, provided.stdout + provided.stderr);
});

test('bake check accepts a host function without a spec and enforces an existing spec on each target', (t) => {
  const root = tmp(t, 'bake-check-spec-');
  mkdirSync(join(root, 'src'));
  writeFileSync(
    join(root, 'src/App.tsrx'),
    "import { useEffect } from 'octane';\nimport { NativeModuleRegistry } from '@bake-native/octane';\n\nexport function App() @{\n  useEffect(() => { NativeModuleRegistry.getEnforcing('Vibration').vibrate([200]); }, []);\n  <text>{'hi'}</text>\n}\n",
  );
  // A junction: a Windows directory symlink needs developer mode.
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const check = (targets) =>
    spawnSync(process.execPath, [bake, 'check', '--root', root, '--target', targets], { encoding: 'utf8' });
  const none = check('ios');
  assert.equal(none.status, 0, none.stdout + none.stderr);
  // A spec alone: the host project implements it (BakeNativeBundleModules.root takes it).
  mkdirSync(join(root, 'native/vibration'), { recursive: true });
  writeFileSync(
    join(root, 'native/vibration/Vibration.native.ts'),
    "import type { NativeModule } from '@bake-native/core';\nexport interface Vibration extends NativeModule {\n  vibrate(pattern: number[]): void;\n}\n",
  );
  const spec = check('ios,android');
  assert.equal(spec.status, 0, spec.stdout + spec.stderr);
  // Implementations next to it: each target the app builds needs one (module-vibration).
  writeFileSync(
    join(root, 'native/vibration/Vibration.kt'),
    'package p\n\nclass VibrationModule : VibrationSpec() {\n    override fun vibrate(pattern: List<Double>) {}\n}\n',
  );
  const partial = check('ios,android');
  assert.equal(partial.status, 1);
  assert.match(partial.stdout, /✓ android/);
  assert.match(partial.stderr, /native\/vibration has no ios implementation .*\(module-vibration\)/);
  // The implementation against the spec, before any compiler (module-spec-vibration): a class
  // that does not implement the contract, then one that lacks a member.
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule {\n  public func vibrate(pattern: [Double]) {}\n}\n',
  );
  const loose = check('ios');
  assert.equal(loose.status, 1);
  assert.match(
    loose.stderr,
    /no ios implementation file declares a class, struct or actor that conforms to VibrationSpec.*\(module-spec-vibration\)/,
  );
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule: VibrationSpec {\n  // func vibrate(pattern: [Double]) {} is still to write\n}\n',
  );
  const missing = check('ios');
  assert.equal(missing.status, 1);
  assert.match(
    missing.stderr,
    /Vibration\.vibrate \(function\) is not implemented: the contract declares `func vibrate\(pattern: \[Double\]\) throws`/,
  );
  writeFileSync(
    join(root, 'native/vibration/Vibration.swift'),
    'import BakeNativeKit\n\npublic final class VibrationModule: VibrationSpec {\n  public func vibrate(pattern: [Double]) {}\n}\n',
  );
  const ok = check('ios,android');
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
}, 130_000);

test('the registration drops the generated contracts of modules the bundles no longer call', async (t) => {
  const { mkdtempSync, rmSync, writeFileSync: write, existsSync: exists } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const { writeRegistration } = await import('@bake-native/codegen');
  const dir = mkdtempSync(j(tmpdir(), 'bake-contracts-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  writeRegistration(dir, [
    { path: 'bundle_modules.rs', text: 'a' },
    { path: 'greeting_spec.rs', text: 'g' },
    { path: 'lib.rs', text: 'l' },
  ]);
  write(j(dir, 'notes_spec.txt'), 'kept: not a contract');
  const r = writeRegistration(dir, [
    { path: 'bundle_modules.rs', text: 'b' },
    { path: 'lib.rs', text: 'l' },
  ]);
  assert.ok(!exists(j(dir, 'greeting_spec.rs')), 'a stale contract is removed');
  assert.ok(r.written.includes('greeting_spec.rs'));
  assert.ok(exists(j(dir, 'lib.rs')) && exists(j(dir, 'notes_spec.txt')));
});
