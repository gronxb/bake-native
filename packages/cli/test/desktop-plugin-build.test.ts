import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import {
  buildDesktopModulePlugin,
  computeDesktopPluginFingerprint,
  MAC_DESKTOP_PLUGIN_FILE,
  macSwiftPluginArgs,
  pluginFingerprint,
  resolveDesktopPluginUnits,
  WINDOWS_DESKTOP_PLUGIN_FILE,
  windowsCargoPluginArgs,
} from '../src/desktop-plugin-build.ts';
import { macIntlClangArgs, resolveDesktopJsiInclude } from '../src/desktop-intl-build.ts';

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeSampleModule(root: string, implKind: 'mac' | 'windows', body: string) {
  const modDir = join(root, 'native/greeting');
  mkdirSync(modDir, { recursive: true });
  writeFileSync(
    join(modDir, 'Greeting.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Greeting extends NativeModule {
  hello(name: string): string;
}
export const Greeting = NativeModuleRegistry.getEnforcing<Greeting>('Greeting');
`,
  );
  if (implKind === 'mac') {
    writeFileSync(join(modDir, 'Greeting.mac.swift'), body);
  } else {
    writeFileSync(join(modDir, 'greeting.rs'), body);
  }
}

test('macSwiftPluginArgs and windowsCargoPluginArgs construct exact compiler invocations', () => {
  const macArgs = macSwiftPluginArgs({
    arch: 'arm64',
    minOs: '14.0',
    outPath: '/app/.bake/native/mac/plugin/libBakeAppModules.dylib',
    swiftFiles: ['/a.swift', '/b.swift'],
    frameworks: ['Security', 'CryptoKit', 'Security'],
  });
  assert.equal(macArgs[0], '--sdk');
  assert.equal(macArgs[1], 'macosx');
  assert.equal(macArgs[2], 'swiftc');
  assert.ok(macArgs.includes('arm64-apple-macosx14.0'));
  assert.ok(macArgs.includes('-emit-library'));
  assert.ok(macArgs.includes('-DBAKE_GPUI'));
  assert.ok(macArgs.includes(`@rpath/${MAC_DESKTOP_PLUGIN_FILE}`));
  const fwIdx = macArgs.indexOf('-framework');
  assert.notEqual(fwIdx, -1);
  assert.equal(macArgs[fwIdx + 1], 'CryptoKit');
  assert.equal(macArgs.filter((a) => a === '-framework').length, 2);

  const winArgs = windowsCargoPluginArgs({
    manifestPath: 'C:/app/.bake/native/windows/plugin/crate/Cargo.toml',
    targetDir: 'C:/app/.bake/desktop-plugin-cargo',
  });
  assert.deepEqual(winArgs, [
    'build',
    '--release',
    '--manifest-path',
    'C:/app/.bake/native/windows/plugin/crate/Cargo.toml',
    '--target-dir',
    'C:/app/.bake/desktop-plugin-cargo',
  ]);
});

test('pluginFingerprint is deterministic and detects source or option changes', () => {
  const files = [
    { path: 'b.swift', text: 'B' },
    { path: 'a.swift', text: 'A' },
  ];
  const h1 = pluginFingerprint('mac', files, { arch: 'arm64', minOs: '14.0' });
  const h2 = pluginFingerprint('mac', [...files].reverse(), { minOs: '14.0', arch: 'arm64' });
  const h3 = pluginFingerprint('mac', [{ path: 'a.swift', text: 'A2' }, files[0]!], { arch: 'arm64', minOs: '14.0' });
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('buildDesktopModulePlugin compiles macOS Swift dylib and caches warm builds', () => {
  const root = tempDir('bake-plugin-mac-');
  writeSampleModule(
    root,
    'mac',
    'final class GreetingModule: GreetingSpec { func hello(name: String) -> String { "Hi \\(name)" } }\n',
  );

  const calls: { cmd: string; args: string[] }[] = [];
  const fakeRun = (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    const outIdx = args.indexOf('-o');
    assert.notEqual(outIdx, -1);
    writeFileSync(args[outIdx + 1]!, 'fake-dylib');
    return '';
  };

  const first = buildDesktopModulePlugin({
    root,
    target: 'mac',
    appId: 'com.example.app',
    selectedModules: ['Greeting'],
    minOs: '14.0',
    arch: 'arm64',
    runTool: fakeRun,
  });
  assert.ok(first);
  assert.equal(first.cached, false);
  assert.equal(first.fileName, MAC_DESKTOP_PLUGIN_FILE);
  assert.deepEqual(first.modules, ['Greeting']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.cmd, 'xcrun');
  assert.equal(calls[0]!.args[0], '--sdk');
  assert.equal(calls[0]!.args[2], 'swiftc');

  // Warm build reuses cached dylib without invoking xcrun swiftc.
  const second = buildDesktopModulePlugin({
    root,
    target: 'mac',
    appId: 'com.example.app',
    selectedModules: ['Greeting'],
    minOs: '14.0',
    arch: 'arm64',
    runTool: fakeRun,
  });
  assert.ok(second);
  assert.equal(second.cached, true);
  assert.equal(second.fingerprint, first.fingerprint);
  assert.equal(calls.length, 1);

  // Editing the Swift source invalidates the fingerprint and triggers a rebuild.
  writeFileSync(
    join(root, 'native/greeting/Greeting.mac.swift'),
    'final class GreetingModule: GreetingSpec { func hello(name: String) -> String { "Hello \\(name)!" } }\n',
  );
  const third = buildDesktopModulePlugin({
    root,
    target: 'mac',
    appId: 'com.example.app',
    selectedModules: ['Greeting'],
    minOs: '14.0',
    arch: 'arm64',
    runTool: fakeRun,
  });
  assert.ok(third);
  assert.equal(third.cached, false);
  assert.notEqual(third.fingerprint, first.fingerprint);
  assert.equal(calls.length, 2);
});

test('buildDesktopModulePlugin compiles standalone Windows Rust cdylib without bake-host-gpui', () => {
  const root = tempDir('bake-plugin-win-');
  writeSampleModule(
    root,
    'windows',
    `use crate::greeting_spec::*;\nuse bake_runtime::modules::ModuleError;\n#[derive(Default)] pub struct GreetingModule;\nimpl GreetingSpec for GreetingModule { fn hello(&self, name: String) -> Result<String, ModuleError> { Ok(format!("Hi {name}")) } }\n`,
  );

  const calls: { cmd: string; args: string[] }[] = [];
  const fakeRun = (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    const targetIdx = args.indexOf('--target-dir');
    assert.notEqual(targetIdx, -1);
    const outDir = join(args[targetIdx + 1]!, 'release');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, WINDOWS_DESKTOP_PLUGIN_FILE), 'fake-dll');
    return '';
  };

  const built = buildDesktopModulePlugin({
    root,
    target: 'windows',
    appId: 'com.example.app',
    selectedModules: ['Greeting'],
    arch: 'x64',
    runTool: fakeRun,
  });
  assert.ok(built);
  assert.equal(built.cached, false);
  assert.equal(built.fileName, WINDOWS_DESKTOP_PLUGIN_FILE);
  assert.equal(readFileSync(built.pluginPath, 'utf8'), 'fake-dll');
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.cmd, 'cargo');

  const cargoToml = readFileSync(join(root, '.bake/native/windows/plugin/crate/Cargo.toml'), 'utf8');
  assert.match(cargoToml, /crate-type = \["cdylib"\]/);
  assert.doesNotMatch(cargoToml, /bake-host-gpui|hermes/);

  // Cargo.lock is preserved across Windows plugin rebuilds so offline incremental builds keep lockfile resolution.
  const lockPath = join(root, '.bake/native/windows/plugin/crate/Cargo.lock');
  writeFileSync(lockPath, '# preserved lock\n');
  writeFileSync(
    join(root, 'native/greeting/greeting.rs'),
    `use crate::greeting_spec::*;\nuse bake_runtime::modules::ModuleError;\n#[derive(Default)] pub struct GreetingModule;\nimpl GreetingSpec for GreetingModule { fn hello(&self, name: String) -> Result<String, ModuleError> { Ok(format!("Hello {name}!")) } }\n`,
  );
  const rebuilt = buildDesktopModulePlugin({
    root,
    target: 'windows',
    appId: 'com.example.app',
    selectedModules: ['Greeting'],
    arch: 'x64',
    runTool: fakeRun,
  });
  assert.ok(rebuilt && !rebuilt.cached);
  assert.equal(readFileSync(lockPath, 'utf8'), '# preserved lock\n');
});

test('resolveDesktopJsiInclude and macIntlClangArgs locate JSI headers and construct clang++ args', () => {
  const root = tempDir('bake-intl-jsi-');
  const includeDir = join(root, 'hermes/include');
  mkdirSync(join(includeDir, 'jsi'), { recursive: true });
  writeFileSync(join(includeDir, 'jsi/jsi.h'), '// jsi');

  assert.equal(resolveDesktopJsiInclude({ env: { BAKE_HERMES_ARTIFACTS: join(root, 'hermes') } }), includeDir);
  assert.equal(resolveDesktopJsiInclude({ env: {}, toolchainDir: null, repoCheckout: null }), null);

  const args = macIntlClangArgs({
    arch: 'arm64',
    minOs: '14.0',
    jsiInclude: includeDir,
    sdkDir: '/sdk',
    sources: ['/work/install.cpp', '/sdk/src/pluralrules.cpp'],
    outPath: '/work/libbakeapp-intl.dylib',
  });
  assert.equal(args[0], '--sdk');
  assert.equal(args[1], 'macosx');
  assert.equal(args[2], 'clang++');
  assert.ok(args.includes('-shared'));
  assert.ok(args.includes('dynamic_lookup'));
  assert.ok(args.includes(join('/sdk', 'src')));
  assert.ok(args.includes(join('/sdk', 'lib/aarch64-apple-darwin/libformatjs_intl_hermes.a')));
  assert.throws(
    () =>
      macIntlClangArgs({
        arch: 'x64',
        jsiInclude: includeDir,
        sdkDir: '/sdk',
        sources: [],
        outPath: '/work/libbakeapp-intl.dylib',
      }),
    /requires arm64/,
  );
});

test('resolveDesktopPluginUnits skips mobile-only modules, views, and SwiftPM-dependent macOS modules without crashing', () => {
  const root = tempDir('bake-plugin-filter-');
  // Mobile-only module (no .rs for Windows, like default haptics in create-bake-app).
  mkdirSync(join(root, 'native/haptics'), { recursive: true });
  writeFileSync(
    join(root, 'native/haptics/Haptics.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Haptics extends NativeModule { impact(): void; }
export const Haptics = NativeModuleRegistry.getEnforcing<Haptics>('Haptics');
`,
  );
  writeFileSync(
    join(root, 'native/haptics/Haptics.mac.swift'),
    'final class HapticsModule: HapticsSpec { func impact() {} }\n',
  );
  // Registry view (kind: view) must never crash module resolution.
  mkdirSync(join(root, 'native/arrangement-view'), { recursive: true });
  writeFileSync(
    join(root, 'native/arrangement-view/module.json'),
    JSON.stringify({ name: 'arrangement-view', kind: 'view' }),
  );
  writeFileSync(join(root, 'native/arrangement-view/ArrangementView.ios.swift'), 'final class ArrangementView {}\n');
  // macOS module with a SwiftPM package dependency cannot compile with standalone swiftc.
  mkdirSync(join(root, 'native/spm-mod'), { recursive: true });
  writeFileSync(
    join(root, 'native/spm-mod/SpmMod.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface SpmMod extends NativeModule { ping(): string; }
export const SpmMod = NativeModuleRegistry.getEnforcing<SpmMod>('SpmMod');
`,
  );
  writeFileSync(
    join(root, 'native/spm-mod/SpmMod.mac.swift'),
    'final class SpmModModule: SpmModSpec { func ping() -> String { "ok" } }\n',
  );
  writeFileSync(join(root, 'native/spm-mod/LICENSE'), 'MIT License\n');
  writeFileSync(
    join(root, 'native/spm-mod/SpmMod.native.json'),
    JSON.stringify({
      apple: {
        packages: [
          {
            url: 'https://github.com/example/pkg',
            exact: '1.0.0',
            products: ['Pkg'],
            license: 'MIT',
            licenseFile: 'LICENSE',
          },
        ],
      },
    }),
  );

  // Windows resolves cleanly (0 units, no throw on haptics or arrangement-view!).
  const win = resolveDesktopPluginUnits(root, 'windows');
  assert.deepEqual(win.units, []);

  // macOS includes Haptics, excludes SpmMod with an explicit reason, and skips arrangement-view.
  const mac = resolveDesktopPluginUnits(root, 'mac');
  assert.deepEqual(mac.units.map((u) => u.module), ['Haptics']);
  assert.equal(mac.unsupported.length, 1);
  assert.equal(mac.unsupported[0]!.module, 'SpmMod');
  assert.match(mac.unsupported[0]!.reason, /SwiftPM/);

  // computeDesktopPluginFingerprint tracks source edits.
  const fp1 = computeDesktopPluginFingerprint({ root, target: 'mac', appId: 'com.example.app', selectedModules: ['Haptics'] });
  writeFileSync(
    join(root, 'native/haptics/Haptics.mac.swift'),
    'final class HapticsModule: HapticsSpec { func impact() { /* changed */ } }\n',
  );
  const fp2 = computeDesktopPluginFingerprint({ root, target: 'mac', appId: 'com.example.app', selectedModules: ['Haptics'] });
  assert.ok(fp1 && fp2 && fp1 !== fp2);
  // Another id is another plugin: the app's folders have it in their names.
  const other = computeDesktopPluginFingerprint({ root, target: 'mac', appId: 'com.example.other', selectedModules: ['Haptics'] });
  assert.notEqual(other, fp2);
});

test('buildDesktopModulePlugin fails closed without poisoning cache when compiler produces no output binary', () => {
  const root = tempDir('bake-plugin-missing-out-');
  writeSampleModule(
    root,
    'windows',
    `use crate::greeting_spec::*;\nuse bake_runtime::modules::ModuleError;\n#[derive(Default)] pub struct GreetingModule;\nimpl GreetingSpec for GreetingModule { fn hello(&self, name: String) -> Result<String, ModuleError> { Ok(name) } }\n`,
  );
  assert.throws(
    () =>
      buildDesktopModulePlugin({
        root,
        target: 'windows',
        appId: 'com.example.app',
        selectedModules: ['Greeting'],
        runTool: () => '',
      }),
    /without producing/,
  );
  assert.equal(existsSync(join(root, '.bake/native/windows/plugin/.fingerprint')), false);
});

test.skipIf(process.platform !== 'darwin')(
  'real macOS swiftc compiles registry Crypto.swift into a standalone libBakeAppModules.dylib without Cargo or --bakenative',
  async () => {
    const { cpSync } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const root = tempDir('bake-real-swift-plugin-');
    const repoRoot = join(import.meta.dirname, '../../..');
    const cryptoDir = join(root, 'native/crypto');
    mkdirSync(cryptoDir, { recursive: true });
    for (const file of ['Crypto.native.ts', 'Crypto.swift', 'module.json']) {
      cpSync(join(repoRoot, 'registry/modules/crypto', file), join(cryptoDir, file));
    }

    const built = buildDesktopModulePlugin({
      root,
      target: 'mac',
      appId: 'com.example.app',
      selectedModules: ['Crypto'],
      minOs: '14.0',
      arch: process.arch,
    });
    assert.ok(built);
    assert.equal(built.cached, false);
    assert.deepEqual(built.modules, ['Crypto']);

    // Verify dynamic library links ONLY Apple system frameworks (zero Hermes / BakeNative deps).
    const otool = execFileSync('otool', ['-L', built.pluginPath], { encoding: 'utf8' });
    assert.match(otool, /@rpath\/libBakeAppModules\.dylib/);
    assert.doesNotMatch(otool, /hermes|BakeNative|bakenative-app/i);

    // Verify all 6 bake_desktop_plugin_v1 C ABI symbols are exported.
    const nm = execFileSync('nm', ['-gU', built.pluginPath], { encoding: 'utf8' });
    for (const sym of [
      '_bake_desktop_plugin_abi_version',
      '_bake_desktop_plugin_manifest',
      '_bake_desktop_plugin_create',
      '_bake_desktop_plugin_release',
      '_bake_desktop_plugin_call',
      '_bake_desktop_plugin_free_str',
    ]) {
      assert.ok(nm.includes(sym), `missing exported symbol ${sym}`);
    }
  },
);

test('a copy of a built-in module goes into the plugin only when it has a member that the host lacks', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-plugin-builtins-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const units = () => ['windows', 'mac'].map((t) => resolveDesktopPluginUnits(root, t as any).units.map((u) => u.module));
  assert.deepEqual(units(), [[], []], 'an app without modules builds no plugin');

  const registry = join(import.meta.dirname, '../../../registry/modules');
  for (const name of ['clipboard', 'linking', 'share'])
    cpSync(join(registry, name), join(root, 'native', name), { recursive: true });
  assert.deepEqual(units(), [['Linking'], ['Linking']]);

  const spec = join(root, 'native/share/Share.native.ts');
  const text = readFileSync(spec, 'utf8');
  writeFileSync(spec, text.replace(/(  share\(data[^\n]*\n)/, '$1  /** Is there a target. */\n  canShare(): boolean;\n'));
  assert.deepEqual(units(), [
    ['Linking', 'Share'],
    ['Linking', 'Share'],
  ]);
});
