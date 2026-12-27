import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

test('inspectDesktopCustomRequirements runs local custom/registry modules as dynamic plugins and flags unimplemented modules, views, and Intl', () => {
  const builtinOnly = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: {
        nativeModules: ['Clipboard', 'Linking', 'Share', 'Platform', 'Storage', 'BakeDialogs', 'HttpStream'],
      },
    },
    availablePluginModules: [],
  });
  assert.equal(builtinOnly.needsSourceBuild, false);
  assert.deepEqual(builtinOnly.pluginModules, []);
  assert.deepEqual(builtinOnly.reasons, []);

  // Registry/custom modules with local desktop implementations run on prebuilt host via dynamic plugin (no --bakenative!).
  const pluginCrypto = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: {
        nativeModules: ['Clipboard', 'Crypto'],
        optionalNativeModules: ['Haptics'],
      },
    },
    availablePluginModules: ['Crypto'],
  });
  assert.equal(pluginCrypto.needsSourceBuild, false);
  assert.deepEqual(pluginCrypto.pluginModules, ['Crypto']);
  assert.deepEqual(pluginCrypto.unimplementedModules, []);

  // Required module with no desktop plugin implementation still fails closed to source build guidance.
  const customMod = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: {
        nativeModules: ['Clipboard', 'Greeting'],
      },
    },
    availablePluginModules: [],
  });
  assert.equal(customMod.needsSourceBuild, true);
  assert.deepEqual(customMod.customModules, ['Greeting']);
  assert.deepEqual(customMod.unimplementedModules, ['Greeting']);
  assert.match(customMod.reasons.join('; '), /Greeting/);

  const customView = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: {
        views: { MapBox: 'deadbeef' },
      },
    },
    availablePluginModules: [],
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
    target: 'mac',
    manifest: {
      intl: { locales: ['en', 'ko'], apis: ['DateTimeFormat'] },
    },
    availablePluginModules: [],
  });
  assert.equal(withIntl.needsSourceBuild, true);
  assert.equal(withIntl.hasIntl, true);
  assert.equal(withIntl.dynamicIntl, false);
  assert.match(withIntl.reasons.join('; '), /FormatJS desktop Intl/);

  const withDynamicIntl = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      intl: { locales: ['en', 'ko'], apis: ['PluralRules'] },
    },
    availablePluginModules: [],
    supportsDynamicIntl: true,
  });
  assert.equal(withDynamicIntl.needsSourceBuild, false);
  assert.equal(withDynamicIntl.dynamicIntl, true);

  // The app's own copy of a built-in module is in the plugin, and wins over the host's.
  const extendedLinking = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: {
        nativeModules: ['Linking'],
        native: { 'Linking.openSettings': 'sig1' },
      },
    },
    availablePluginModules: ['Linking'],
  });
  assert.equal(extendedLinking.needsSourceBuild, false);
  assert.deepEqual(extendedLinking.pluginModules, ['Linking']);
  // Without a copy, a call of a member that the host lacks is an error; one it has is not.
  const linking = (member: string) =>
    inspectDesktopCustomRequirements({
      target: 'mac',
      manifest: { requires: { nativeModules: ['Linking'], native: { [`Linking.${member}`]: 'sig1' } } },
      availablePluginModules: [],
    }).missingPluginModules;
  assert.deepEqual(linking('notInThisHost'), ['Linking']);
  assert.deepEqual(linking('openURL'), []);

  // Unsupported plugin modules (e.g. macOS SwiftPM packages) surface their exact reason without a misleading "Add a macOS implementation" hint.
  const spmMod = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: {
      requires: { nativeModules: ['SpmMod'] },
    },
    availablePluginModules: [],
    unsupportedPluginModules: [{ module: 'SpmMod', reason: 'requires Apple SwiftPM/XCFramework dependencies (Pkg)' }],
  });
  assert.equal(spmMod.needsSourceBuild, true);
  assert.deepEqual(spmMod.missingPluginModules, []);
  assert.match(spmMod.reasons.join('; '), /SpmMod \(requires Apple SwiftPM\/XCFramework dependencies \(Pkg\)\)/);
  assert.throws(
    () =>
      decideDesktopBuildMode({
        target: 'mac',
        hostDir: '/app/macos',
        hostDirHasCargo: true,
        customRequirements: spmMod,
        prebuiltHost: { binary: '/tc/bin/bakenative-app', toolchainDir: '/tc', source: 'toolchain' },
        repoCheckout: null,
      }),
    (err: Error) =>
      /SpmMod \(requires Apple SwiftPM\/XCFramework dependencies \(Pkg\)\)/.test(err.message) &&
      !/Add a macOS implementation/.test(err.message),
  );
});

test('inspectDesktopCustomRequirements builds from source only for desktop code the app links', () => {
  const appModule = (module: string, ...paths: string[]) => ({
    name: module.toLowerCase(),
    module,
    kind: 'module',
    files: [`${module}.native.ts`, ...paths].map((path) => ({ path })),
  });
  const optional = (module: string, target: 'mac' | 'windows', modules: ReturnType<typeof appModule>[]) =>
    inspectDesktopCustomRequirements({
      target,
      manifest: { requires: { nativeModules: ['Linking'], optionalNativeModules: [module] } },
      appModules: modules,
    });

  // The router template: an optional screen module whose folder holds only its spec, on every desktop target.
  for (const target of ['mac', 'windows'] as const) {
    const screens = optional('BakeNativeScreen', target, [appModule('BakeNativeScreen')]);
    assert.equal(screens.needsSourceBuild, false, target);
    assert.deepEqual(screens.customModules, []);
    // An optional module with no folder at all has nothing to compile either.
    assert.equal(optional('Haptics', target, []).needsSourceBuild, false, target);
  }
  // Optional modules with code for the target are compiled into the host: Rust on Windows, Swift on macOS.
  assert.deepEqual(optional('Greeting', 'windows', [appModule('Greeting', 'greeting.rs')]).customModules, ['Greeting']);
  assert.deepEqual(optional('Greeting', 'mac', [appModule('Greeting', 'Greeting.swift')]).customModules, ['Greeting']);
  assert.deepEqual(optional('Greeting', 'mac', [appModule('Greeting', 'Greeting.mac.swift')]).customModules, [
    'Greeting',
  ]);
  // Code for other targets, and tests, are not compiled into this desktop host.
  for (const paths of [['Greeting.ios.swift', 'Greeting.kt', 'greeting.rs'], ['Greeting.web.ts']])
    assert.equal(optional('Greeting', 'mac', [appModule('Greeting', ...paths)]).needsSourceBuild, false);
  for (const paths of [['Greeting.swift', 'Greeting.kt'], ['greeting_test.rs'], ['tests/greeting.rs']])
    assert.equal(optional('Greeting', 'windows', [appModule('Greeting', ...paths)]).needsSourceBuild, false);
  // A view folder with the same name is not the module's implementation.
  assert.equal(
    optional('Greeting', 'windows', [{ ...appModule('Greeting', 'greeting.rs'), kind: 'view' }]).needsSourceBuild,
    false,
  );

  // A required module the prebuilt host lacks still needs a host build, with or without an app folder.
  const required = inspectDesktopCustomRequirements({
    target: 'mac',
    manifest: { requires: { nativeModules: ['BakeNativeScreen'] } },
    appModules: [appModule('BakeNativeScreen')],
  });
  assert.equal(required.needsSourceBuild, true);
  assert.deepEqual(required.customModules, ['BakeNativeScreen']);

  // The npm user's path: the router app packages with the prebuilt toolchain host and no checkout.
  const plan = decideDesktopBuildMode({
    target: 'mac',
    hostDir: '/app/macos',
    hostDirHasCargo: true,
    customRequirements: optional('BakeNativeScreen', 'mac', [appModule('BakeNativeScreen')]),
    prebuiltHost: { binary: '/tc/bin/bakenative-app', toolchainDir: '/tc', source: 'toolchain' },
    repoCheckout: null,
  });
  assert.equal(plan.mode, 'prebuilt');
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
  const noCustom = {
    needsSourceBuild: false,
    reasons: [],
    customModules: [],
    pluginModules: [],
    unimplementedModules: [],
    customViews: [],
    hasIntl: false,
    dynamicIntl: false,
  };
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
  assert.deepEqual(plan1.pluginModules, []);

  // 1b. App with local custom desktop native modules => prebuilt mode + dynamic plugin (no --bakenative!)
  const plan1b = decideDesktopBuildMode({
    target: 'mac',
    hostDir: '/app/macos',
    hostDirHasCargo: false,
    customRequirements: {
      ...noCustom,
      customModules: ['Crypto'],
      pluginModules: ['Crypto'],
    },
    prebuiltHost: prebuiltMac,
    repoCheckout: null,
  });
  assert.equal(plan1b.mode, 'prebuilt');
  assert.deepEqual(plan1b.pluginModules, ['Crypto']);

  // 2. Explicit --bakenative => source mode
  const plan2 = decideDesktopBuildMode({
    target: 'mac',
    bakenative: '/checkout',
    hostDir: '/app/macos',
    hostDirHasCargo: true,
    customRequirements: noCustom,
    prebuiltHost: prebuiltMac,
    repoCheckout: null,
    hasCheckoutCargo: (d) => d === resolve('/checkout'),
  });
  assert.equal(plan2.mode, 'source');
  assert.equal(plan2.checkout, resolve('/checkout'));

  // 3. Unimplemented custom module without checkout => fail closed naming native/ plugin option and --bakenative
  assert.throws(
    () =>
      decideDesktopBuildMode({
        target: 'mac',
        hostDir: '/app/macos',
        hostDirHasCargo: true,
        customRequirements: {
          ...noCustom,
          needsSourceBuild: true,
          reasons: ['custom desktop native module(s) without a local desktop plugin implementation: MyNative'],
          customModules: ['MyNative'],
          unimplementedModules: ['MyNative'],
        },
        prebuiltHost: prebuiltMac,
        repoCheckout: null,
      }),
    /MyNative[\s\S]*native\/<name>\/[\s\S]*--bakenative <checkout>/,
  );

  // 4. Custom Rust view inside checkout => automatic source mode
  const plan4 = decideDesktopBuildMode({
    target: 'mac',
    hostDir: '/app/macos',
    hostDirHasCargo: true,
    customRequirements: {
      ...noCustom,
      needsSourceBuild: true,
      reasons: ['custom Rust desktop view(s): MapBox'],
      customViews: ['MapBox'],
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
    {
      name: 'selectors',
      version: '0.44.0',
      license: 'MPL-2.0',
      url: 'https://crates.io/crates/selectors/0.44.0',
      source: 'The source of this version, unchanged, is at https://example.com/selectors-0.44.0.crate',
      where: ['bin/bakenative-app'],
      texts: [{ title: 'LICENSE', text: 'Mozilla Public License 2.0 text' }],
    },
  ];

  const rendered = renderOutput({
    title: '@bake-native/toolchain-darwin-arm64 0.7.2',
    generator: 'test',
    components: sampleComponents,
  });
  assert.match(rendered, /\(The same text as LICENSE of Hermes JavaScript engine \(with JSI\) f7b0b8632a92 above\.\)/);

  const parsed = parseNoticesText(rendered);
  assert.equal(parsed.length, 5);
  assert.equal(
    parsed.find((c) => c.name === 'selectors')?.source,
    sampleComponents[4].source,
    'a packaged app must still say where the source is',
  );
  const rustStd = parsed.find((c) => c.name === 'Rust standard library');
  assert.equal(rustStd?.version, '1.85.0');
  assert.equal(rustStd?.texts[0].text, sharedMit, 'deduplicated license backreference must resolve to full text');

  const selected = selectDesktopRuntimeNotices(parsed, 'mac', ['Contents/MacOS/MyApp']);
  assert.deepEqual(
    selected.map((c) => c.name),
    ['BakeNative', 'Hermes JavaScript engine (with JSI)', 'Rust standard library', 'selectors'],
  );
  assert.deepEqual(selected[0].where, ['Contents/MacOS/MyApp']);

  const dir = tempDir('bake-tc-notices-');
  writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), rendered);
  const loaded = loadPrebuiltDesktopNotices({
    toolchainDir: dir,
    target: 'mac',
    packagedWhere: ['Contents/MacOS/MyApp'],
  });
  assert.equal(loaded?.length, 4);
  assert.equal(loaded?.[1].texts[0].text, sharedMit);
});
