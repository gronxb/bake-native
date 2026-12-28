import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { nativeDepComponents, registrationFiles, targetNativeDeps } from '@bake-native/codegen';
import { inspectDesktopCustomRequirements } from '../src/desktop-host-plan.ts';
import { macArchiveSlice } from '../src/desktop-xcframework-slice.ts';
import {
  buildDesktopModulePlugin,
  computeDesktopPluginFingerprint,
  resolveDesktopPluginUnits,
} from '../src/desktop-plugin-build.ts';

const slice = {
  LibraryIdentifier: 'macos-arm64_x86_64',
  SupportedPlatform: 'macos',
  SupportedArchitectures: ['arm64', 'x86_64'],
  LibraryPath: 'libDemoC.a',
  HeadersPath: 'Headers',
};

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'demo plugin '));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'native/demo');
  const bundle = join(dir, 'DemoC.xcframework');
  const base = join(bundle, slice.LibraryIdentifier);
  const headers = join(base, slice.HeadersPath);
  mkdirSync(join(headers, 'DemoC'), { recursive: true });
  writeFileSync(
    join(dir, 'Demo.native.ts'),
    "import type { NativeModule } from '@bake-native/core';\nexport interface Demo extends NativeModule { ping(): string; }",
  );
  writeFileSync(
    join(dir, 'Demo.mac.swift'),
    'import DemoC\nfinal class DemoModule: DemoSpec { func ping() -> String { "ok" } }',
  );
  writeFileSync(
    join(dir, 'Demo.native.json'),
    JSON.stringify({ apple: { binaryTargets: [{ name: 'DemoC', path: 'DemoC.xcframework', license: 'MIT' }] } }),
  );
  const archive = join(base, slice.LibraryPath);
  const map = join(headers, 'DemoC/module.modulemap');
  const header = join(headers, 'DemoC/demo.h');
  writeFileSync(archive, '!<arch>\n');
  writeFileSync(map, 'module DemoC { header "demo.h" export * }');
  writeFileSync(header, 'void ping(void);');
  const plist = join(bundle, 'Info.plist');
  writeFileSync(plist, 'bplist00');
  return { root, bundle, headers, archive, header, map, plist };
}

test('slice selection uses exact metadata, independent of directory naming and order', () => {
  const intel = { ...slice, LibraryIdentifier: 'intel', SupportedArchitectures: ['x86_64'] };
  const arm = { ...slice, LibraryIdentifier: 'other', SupportedArchitectures: ['arm64'] };
  const plist = { AvailableLibraries: [intel, arm] };
  assert.equal(macArchiveSlice(plist, 'x64').directory, 'intel');
  assert.equal(macArchiveSlice(plist, 'arm64').directory, 'other');
  assert.throws(() => macArchiveSlice(plist, 'ia32'), /unsupported/);
  assert.throws(() => macArchiveSlice({}, 'arm64'), /AvailableLibraries/);
  assert.throws(
    () => macArchiveSlice({ AvailableLibraries: [{ ...slice, LibraryPath: '/evil.a' }] }, 'arm64'),
    /LibraryPath/,
  );
});

test('a local universal archive reaches the mac plugin, generated package, notices and cache', () => {
  const { root, archive, headers, plist, header, map } = fixture();
  const compiles: string[][] = [];
  const runTool = (cmd: string, args: string[]) => {
    if (cmd === 'plutil') {
      assert.deepEqual(args, ['-convert', 'json', '-o', '-', plist]);
      return JSON.stringify({
        AvailableLibraries: [
          { ...slice, SupportedPlatform: 'ios' },
          { ...slice, SupportedPlatformVariant: 'maccatalyst' },
          slice,
        ],
      });
    }
    assert.equal(cmd, 'xcrun');
    compiles.push(args);
    writeFileSync(args[args.indexOf('-o') + 1]!, 'dylib');
    return '';
  };
  const opts = { root, target: 'mac' as const, appId: 'com.example.demo', arch: 'x64', runTool };
  const { units, unsupported } = resolveDesktopPluginUnits(root, 'mac', undefined, opts);
  assert.deepEqual(unsupported, []);
  const plan = inspectDesktopCustomRequirements({
    target: 'mac',
    availablePluginModules: units.map((u) => u.module),
    unsupportedPluginModules: unsupported,
  });
  assert.deepEqual(plan.pluginModules, ['Demo']);
  const pkg = registrationFiles('mac', { app: units, bakenative: '../..', out: join(root, '.bake/native/mac') }).find(
    (f) => f.path === 'Package.swift',
  );
  assert.ok(pkg?.text.includes('.binaryTarget(name: "DemoC", path: "../../../native/demo/DemoC.xcframework")'));
  const notices = nativeDepComponents(targetNativeDeps('mac', units).libraries, 'mac');
  assert.equal(notices[0]?.name, 'DemoC');
  const build = () => buildDesktopModulePlugin({ ...opts, selectedModules: plan.pluginModules })!;
  const first = build();
  assert.equal(first.fingerprint, computeDesktopPluginFingerprint(opts));
  assert.equal(build().cached, true);
  assert.equal(compiles.length, 1);
  const args = compiles[0]!;
  assert.ok(args.includes('x86_64-apple-macosx14.0'));
  assert.equal(args[args.indexOf('-I') + 1], headers);
  const mapIndex = args.indexOf(`-fmodule-map-file=${map}`);
  assert.equal(args[mapIndex - 1], '-Xcc');
  assert.equal(args.filter((a) => a === archive).length, 1);
  for (const file of [archive, header, map, plist]) {
    const before = computeDesktopPluginFingerprint(opts);
    writeFileSync(file, 'changed', { flag: 'a' });
    const after = computeDesktopPluginFingerprint(opts);
    assert.notEqual(after, before);
    const rebuilt = build();
    assert.equal(rebuilt.cached, false);
    assert.equal(rebuilt.fingerprint, after);
    assert.equal(build().cached, true);
  }
});

test('only a single exact macOS archive with contained paths is eligible', () => {
  const { root, map } = fixture();
  const resolve = (libraries: unknown[], arch = 'arm64') =>
    resolveDesktopPluginUnits(root, 'mac', undefined, {
      arch,
      runTool: () => JSON.stringify({ AvailableLibraries: libraries }),
    });
  const arm = { ...slice, SupportedArchitectures: ['arm64'] };
  assert.deepEqual(resolve([arm]).unsupported, []);
  assert.match(resolve([arm], 'x64').unsupported[0]!.reason, /x86_64/);
  for (const libraries of [
    [],
    [slice, slice],
    [{ ...slice, SupportedPlatform: 'ios' }],
    [{ ...slice, SupportedPlatformVariant: 'maccatalyst' }],
    [{ ...slice, SupportedArchitectures: ['arm64e'] }],
    [{ ...slice, LibraryPath: 'DemoC.framework' }],
    [{ ...slice, LibraryPath: 'DemoC.dylib' }],
    [{ ...slice, LibraryPath: 'gone.a' }],
    [{ ...slice, LibraryIdentifier: '../DemoC.xcframework/' + slice.LibraryIdentifier }],
    [{ ...slice, HeadersPath: '../' + slice.LibraryIdentifier + '/Headers' }],
  ]) {
    const result = resolve(libraries);
    assert.deepEqual(result.units, []);
    assert.match(result.unsupported[0]!.reason, /DemoC/);
  }
  rmSync(map);
  assert.match(resolve([slice]).unsupported[0]!.reason, /modulemap/);
});

test('reject escaped header directories and remote binaries before compilation', () => {
  const { root, headers } = fixture();
  const outside = join(root, 'other');
  mkdirSync(outside);
  writeFileSync(join(outside, 'module.modulemap'), 'module Other {}');
  rmSync(headers, { recursive: true });
  symlinkSync(outside, headers, 'junction');
  const runTool = () => JSON.stringify({ AvailableLibraries: [slice] });
  assert.throws(
    () =>
      buildDesktopModulePlugin({
        root,
        target: 'mac',
        appId: 'com.example.demo',
        arch: 'arm64',
        selectedModules: ['Demo'],
        runTool,
      }),
    /contained directory/,
  );
  writeFileSync(
    join(root, 'native/demo/Demo.native.json'),
    JSON.stringify({
      apple: {
        binaryTargets: [
          {
            name: 'Remote',
            url: 'https://example.com/Remote.zip',
            checksum: 'a'.repeat(64),
            license: 'MIT',
          },
        ],
      },
    }),
  );
  const result = resolveDesktopPluginUnits(root, 'mac', undefined, { runTool });
  assert.deepEqual(result.units, []);
  assert.match(result.unsupported[0]!.reason, /Remote/);
});
