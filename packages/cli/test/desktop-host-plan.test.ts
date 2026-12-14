import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import {
  decideDesktopBuildMode,
  inspectDesktopCustomRequirements,
  loadPrebuiltDesktopNotices,
  parseNoticesText,
  resolvePrebuiltDesktopHost,
  selectDesktopRuntimeNotices,
} from '../src/desktop-host-plan.ts';
import { renderOutput, type NoticeComponent } from '../src/notices.ts';

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('inspectDesktopCustomRequirements allows built-in GPUI modules and flags custom modules, views, and Intl', () => {
  const builtinOnly = inspectDesktopCustomRequirements({
    manifest: {
      requires: {
        nativeModules: ['Clipboard', 'Linking', 'Share', 'Platform', 'Storage', 'BakeDialogs', 'HttpStream'],
      },
    },
  });
  assert.equal(builtinOnly.needsSourceBuild, false);
  assert.deepEqual(builtinOnly.reasons, []);

  // Registry modules not built into bakenative-app (such as Crypto) trigger a source Cargo build.
  const registryCrypto = inspectDesktopCustomRequirements({
    manifest: {
      requires: {
        nativeModules: ['Crypto'],
      },
    },
  });
  assert.equal(registryCrypto.needsSourceBuild, true);
  assert.deepEqual(registryCrypto.customModules, ['Crypto']);

  const customMod = inspectDesktopCustomRequirements({
    manifest: {
      requires: {
        nativeModules: ['Clipboard', 'Greeting'],
      },
    },
  });
  assert.equal(customMod.needsSourceBuild, true);
  assert.deepEqual(customMod.customModules, ['Greeting']);
  assert.match(customMod.reasons.join('; '), /custom desktop native module\(s\): Greeting/);

  const customView = inspectDesktopCustomRequirements({
    manifest: {
      requires: {
        views: { MapBox: 'deadbeef' },
      },
    },
    customViews: [
      {
        name: 'map-box',
        viewName: 'MapBox',
        files: [
          {
            path: 'map_box.rs',
            text: 'pub fn definition() -> bake_host_gpui::ViewDefinition { todo!() }',
          },
        ],
      },
      {
        name: 'portable-chart',
        viewName: 'PortableChart',
        files: [{ path: 'PortableChart.portable.ts', text: 'export const PortableChart = () => null;' }],
      },
    ],
  });
  assert.equal(customView.needsSourceBuild, true);
  assert.deepEqual(customView.customViews, ['MapBox']);
  assert.match(customView.reasons.join('; '), /custom Rust desktop view\(s\): MapBox/);

  const withIntl = inspectDesktopCustomRequirements({
    manifest: {
      intl: { locales: ['en', 'ko'], apis: ['DateTimeFormat'] },
    },
  });
  assert.equal(withIntl.needsSourceBuild, true);
  assert.equal(withIntl.hasIntl, true);
  assert.match(withIntl.reasons.join('; '), /FormatJS desktop Intl/);
});

test('resolvePrebuiltDesktopHost resolves explicit, env, toolchain, and checkout hosts with Windows DLL discovery', () => {
  const root = tempDir('bake-prebuilt-host-');
  const tcDir = join(root, 'node_modules/@bake-native/toolchain-win32-x64');
  const tcBin = join(tcDir, 'bin');
  mkdirSync(tcBin, { recursive: true });
  const tcExe = join(tcBin, 'bakenative-app.exe');
  writeFileSync(tcExe, 'exe');
  writeFileSync(join(tcBin, 'hermesvm.dll'), 'dll');
  writeFileSync(join(tcBin, 'bakenative_hermes.dll'), 'dll');

  const resolvedTc = resolvePrebuiltDesktopHost({
    target: 'windows',
    env: {},
    toolchainDir: tcDir,
    repoCheckout: null,
  });
  assert.equal(resolvedTc?.source, 'toolchain');
  assert.equal(resolvedTc?.binary, tcExe);
  assert.equal(resolvedTc?.dllDir, tcBin);
  assert.equal(resolvedTc?.toolchainDir, tcDir);

  // Explicit --host wins over env and toolchain.
  const customExe = join(root, 'custom/my-host.exe');
  mkdirSync(join(root, 'custom'), { recursive: true });
  writeFileSync(customExe, 'custom');
  const resolvedExplicit = resolvePrebuiltDesktopHost({
    target: 'windows',
    explicitHost: customExe,
    env: { BAKE_WINDOWS_HOST: tcExe },
    toolchainDir: tcDir,
    repoCheckout: null,
  });
  assert.equal(resolvedExplicit?.source, 'explicit');
  assert.equal(resolvedExplicit?.binary, customExe);
  assert.equal(resolvedExplicit?.dllDir, tcBin);

  // Missing explicit or env path fails closed.
  assert.throws(
    () =>
      resolvePrebuiltDesktopHost({
        target: 'mac',
        explicitHost: join(root, 'missing-bin'),
        env: {},
        toolchainDir: null,
        repoCheckout: null,
      }),
    /--host: desktop host not found/,
  );
  assert.throws(
    () =>
      resolvePrebuiltDesktopHost({
        target: 'mac',
        env: { BAKE_MAC_HOST: join(root, 'missing-env-bin') },
        toolchainDir: null,
        repoCheckout: null,
      }),
    /BAKE_MAC_HOST: desktop host not found/,
  );

  // Workspace staging dir under <repo>/packages/toolchain-* is skipped when inside a checkout.
  const fakeRepo = join(root, 'repo');
  const stagingTc = join(fakeRepo, 'packages/toolchain-darwin-arm64');
  mkdirSync(join(stagingTc, 'bin'), { recursive: true });
  writeFileSync(join(stagingTc, 'bin/bakenative-app'), 'staged');
  const skipped = resolvePrebuiltDesktopHost({
    target: 'mac',
    env: {},
    toolchainDir: stagingTc,
    repoCheckout: fakeRepo,
  });
  assert.equal(skipped, null);
});

test('decideDesktopBuildMode chooses prebuilt by default and falls back or fails closed accurately', () => {
  const noCustom = { needsSourceBuild: false, reasons: [], customModules: [], customViews: [], hasIntl: false };
  const prebuiltMac = { binary: '/tc/bin/bakenative-app', toolchainDir: '/tc', source: 'toolchain' as const };

  // 1. General app + prebuilt host => prebuilt mode (no Cargo.toml or --bakenative needed!)
  const plan1 = decideDesktopBuildMode({
    target: 'mac',
    hostDir: '/app/macos',
    hostDirHasCargo: false,
    customRequirements: noCustom,
    prebuiltHost: prebuiltMac,
    repoCheckout: null,
  });
  assert.equal(plan1.mode, 'prebuilt');
  assert.equal(plan1.host.binary, '/tc/bin/bakenative-app');

  // 2. Explicit --bakenative => source mode
  const plan2 = decideDesktopBuildMode({
    target: 'mac',
    bakenative: '/checkout',
    hostDir: '/app/macos',
    hostDirHasCargo: true,
    customRequirements: noCustom,
    prebuiltHost: prebuiltMac,
    repoCheckout: null,
    hasCheckoutCargo: (d) => d === '/checkout',
  });
  assert.equal(plan2.mode, 'source');
  assert.equal(plan2.checkout, '/checkout');

  // 3. Custom Rust module without checkout => fail closed naming the module and --bakenative
  assert.throws(
    () =>
      decideDesktopBuildMode({
        target: 'mac',
        hostDir: '/app/macos',
        hostDirHasCargo: true,
        customRequirements: {
          needsSourceBuild: true,
          reasons: ['custom desktop native module(s): MyNative'],
          customModules: ['MyNative'],
          customViews: [],
          hasIntl: false,
        },
        prebuiltHost: prebuiltMac,
        repoCheckout: null,
      }),
    /custom desktop native module\(s\): MyNative[\s\S]*--bakenative <checkout>/,
  );

  // 4. Custom Rust module inside checkout => automatic source mode
  const plan4 = decideDesktopBuildMode({
    target: 'mac',
    hostDir: '/app/macos',
    hostDirHasCargo: true,
    customRequirements: {
      needsSourceBuild: true,
      reasons: ['custom desktop native module(s): MyNative'],
      customModules: ['MyNative'],
      customViews: [],
      hasIntl: false,
    },
    prebuiltHost: prebuiltMac,
    repoCheckout: '/repo',
    hasCheckoutCargo: (d) => d === '/repo',
  });
  assert.equal(plan4.mode, 'source');
  assert.equal(plan4.checkout, '/repo');

  // 5. Missing toolchain package outside checkout => fail closed with reinstall hint
  assert.throws(
    () =>
      decideDesktopBuildMode({
        target: 'mac',
        hostDir: '/app/macos',
        hostDirHasCargo: false,
        customRequirements: noCustom,
        prebuiltHost: null,
        repoCheckout: null,
      }),
    /@bake-native\/toolchain-darwin-arm64[\s\S]*--include=optional/,
  );

  // 6. Windows prebuilt without DLLs => fail closed
  assert.throws(
    () =>
      decideDesktopBuildMode({
        target: 'windows',
        hostDir: '/app/windows',
        hostDirHasCargo: false,
        customRequirements: noCustom,
        prebuiltHost: { binary: '/tc/bin/bakenative-app.exe', source: 'toolchain' },
        repoCheckout: null,
      }),
    /missing its Hermes DLLs/,
  );
});

test('parseNoticesText and loadPrebuiltDesktopNotices round-trip toolchain notices and resolve deduplicated texts', () => {
  const sharedMit = 'Permission is hereby granted, free of charge, to any person obtaining a copy.';
  const sampleComponents: NoticeComponent[] = [
    {
      name: 'BakeNative',
      version: '0.7.2',
      license: 'Apache-2.0',
      url: 'https://github.com/gronxb/bake-native',
      where: ['bin/bakenative-app'],
      texts: [{ title: 'LICENSE', text: 'Apache License 2.0 text' }],
    },
    {
      name: 'Hermes JavaScript engine (with JSI)',
      version: 'f7b0b8632a92',
      license: 'MIT',
      url: 'https://github.com/facebook/hermes',
      where: ['bin/bakenative-app', 'bin/hermesc'],
      texts: [{ title: 'LICENSE', text: sharedMit }],
    },
    {
      name: 'OtherToolOnly',
      version: '1.0.0',
      license: 'MIT',
      url: 'https://example.com/other',
      where: ['bin/bake-css-lint'],
      texts: [{ title: 'LICENSE', text: sharedMit }],
    },
    {
      name: 'Rust standard library',
      version: '1.85.0',
      license: 'MIT OR Apache-2.0',
      url: 'https://github.com/rust-lang/rust',
      where: ['bin/bakenative-app'],
      texts: [{ title: 'LICENSE-MIT', text: sharedMit }],
    },
  ];

  const rendered = renderOutput({
    title: '@bake-native/toolchain-darwin-arm64 0.7.2',
    generator: 'test',
    components: sampleComponents,
  });
  assert.match(rendered, /\(The same text as LICENSE of Hermes JavaScript engine \(with JSI\) f7b0b8632a92 above\.\)/);

  const parsed = parseNoticesText(rendered);
  assert.equal(parsed.length, 4);
  const rustStd = parsed.find((c) => c.name === 'Rust standard library');
  assert.equal(rustStd?.version, '1.85.0');
  assert.equal(rustStd?.texts[0].text, sharedMit, 'deduplicated license backreference must resolve to full text');

  const selected = selectDesktopRuntimeNotices(parsed, 'mac', ['Contents/MacOS/MyApp']);
  assert.deepEqual(
    selected.map((c) => c.name),
    ['BakeNative', 'Hermes JavaScript engine (with JSI)', 'Rust standard library'],
  );
  assert.deepEqual(selected[0].where, ['Contents/MacOS/MyApp']);

  const dir = tempDir('bake-tc-notices-');
  writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), rendered);
  const loaded = loadPrebuiltDesktopNotices({
    toolchainDir: dir,
    target: 'mac',
    packagedWhere: ['Contents/MacOS/MyApp'],
  });
  assert.equal(loaded?.length, 3);
  assert.equal(loaded?.[1].texts[0].text, sharedMit);
});
