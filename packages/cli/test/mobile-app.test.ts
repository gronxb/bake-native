import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { onTestFinished, test, vi } from 'vitest';
import { writeZip } from '../src/build-android-package.ts';
import { COMPAT } from '../src/compat.ts';
import { buildMobileApp, type MobileBuildTools } from '../src/mobile-app.ts';
import { checkMobileTools } from '../src/mobile-doctor.ts';
import { signingTeams } from '../src/mobile-signing.ts';
import * as paths from '../src/package-root.ts';

function put(file: string, contents: string | Buffer = 'fixture') {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, contents);
}

function fixture(target: 'ios' | 'android') {
  const root = mkdtempSync(join(tmpdir(), 'bake mobile test-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true }));
  const out = join(root, 'custom');
  put(join(root, 'dist', target, 'app.hbc'));
  if (target === 'ios') {
    put(join(root, 'ios/project.yml'), 'name: Sample\npackages:\n  BakeNative:\n    path: ../checkout\n');
    put(join(root, 'checkout/Package.swift'));
    put(join(root, 'dist/ios/native-app/settings.yml'));
  } else {
    put(join(root, 'android/settings.gradle.kts'), 'val bakenative = file("../checkout")');
  }
  return { root, target, out };
}

function fakeTools(exec: MobileBuildTools['exec'], env: NodeJS.ProcessEnv = {}): MobileBuildTools {
  return { platform: 'darwin', env, exec };
}

test('iOS simulator builds ship only bundle artifacts, use the configured Swift package and preserve the previous app on failure', () => {
  const opts = fixture('ios');
  const { root } = opts;
  const override = join(root, 'another checkout');
  put(join(override, 'Package.swift'));
  for (const f of [
    'chunks/page.hbc',
    'app.en.baked',
    'frames/root.baked',
    'assets/picture.png',
    'fonts/bold.ttf',
    'app.js',
    'THIRD_PARTY_NOTICES.txt',
  ])
    put(join(root, 'dist/ios', f));
  put(join(root, 'ios/App/Bundle/old.baked'));
  put(join(root, 'ios/App/BakeNativeBrand.xcassets/old.png'));
  const commands: string[] = [];
  const tools = fakeTools((file, args, options) => {
    commands.push(file);
    assert.equal(options?.cwd, join(root, 'ios'));
    if (file === 'xcodegen') {
      const spec = JSON.parse(readFileSync(args[args.indexOf('--spec') + 1], 'utf8'));
      assert.deepEqual(spec.targets.Sample.info.properties, { NSCameraUsageDescription: 'Photos' });
      assert.equal(spec.options.deploymentTarget.iOS, '17.1');
      assert.equal(spec.packages.BakeNative.path, override);
    } else {
      assert.ok(args.includes('platform=iOS Simulator,id=simulator-1'));
      assert.ok(!args.includes('-allowProvisioningUpdates'));
      assert.ok(args.includes('Debug'));
      const derived = args[args.indexOf('-derivedDataPath') + 1];
      put(join(derived, 'Build/Products/Debug-iphonesimulator/Sample.app/Sample'), 'working');
    }
    return '';
  });
  const options = {
    ...opts,
    deviceId: 'simulator-1',
    bakenative: override,
    iosMinimumOSVersion: '17.1',
    permissions: {
      declared: [],
      declaredOn: { ios: [], android: [] },
      androidUsesPermissions: [],
      androidUsesFeatures: [],
      iosInfoPlist: { NSCameraUsageDescription: 'Photos' },
    },
  };
  const { output } = buildMobileApp(options, tools);
  assert.deepEqual(commands, ['xcodegen', 'xcodebuild']);
  assert.equal(output, join(opts.out, 'standalone/ios-simulator/Sample.app'));
  assert.deepEqual(readdirSync(join(root, 'ios/App/Bundle')).sort(), [
    'THIRD_PARTY_NOTICES.txt',
    'app.en.baked',
    'app.hbc',
    'assets',
    'chunks',
    'fonts',
    'frames',
  ]);
  assert.equal(existsSync(join(root, 'ios/App/BakeNativeBrand.xcassets')), false);
  assert.match(readFileSync(join(root, 'ios/project.yml'), 'utf8'), /\.\.\/checkout/);
  assert.throws(
    () =>
      buildMobileApp(
        options,
        fakeTools(() => {
          throw new Error('Xcode failed');
        }),
      ),
    /Xcode failed/,
  );
  assert.equal(readFileSync(join(output, 'Sample'), 'utf8'), 'working');
  assert.deepEqual(readdirSync(dirname(output)), ['Sample.app']);
});

test('a standalone iOS app whose `intl` names an API stops before its Xcode project changes', () => {
  const opts = fixture('ios');
  const { root } = opts;
  const old = join(root, 'ios/App/Bundle/old.baked');
  put(old);
  const intl = { version: '2.3.3-bake.1', locales: ['ko'], apis: ['PluralRules'], uses: ['PluralRules'] };
  put(join(root, 'dist/ios/manifest.json'), JSON.stringify({ intl }));
  const tools = fakeTools((file) => assert.fail(`${file} ran`));
  const intlUses = [{ api: 'PluralRules', file: 'src/App.tsx', line: 12, column: 5 }];
  const why = /`intl` in bake\.config\.ts names Intl\.PluralRules \(src\/App\.tsx:12:5\), and a standalone iOS app/;
  assert.throws(
    () => buildMobileApp({ ...opts, intlUses }, tools),
    (error: Error) => {
      assert.match(error.message, /^bake package ios: /);
      assert.match(error.message, why);
      assert.match(error.message, /Intl\.PluralRules: choose the plural form/);
      return true;
    },
  );
  assert.throws(() => buildMobileApp({ ...opts, intlUses, run: true }, tools), /^Error: bake run ios: /);
  assert.ok(existsSync(old), 'the bundle of the last build is still there');
});

test('a signed iPhone build targets only the selected device, release IPA uses archive then export', () => {
  const opts = fixture('ios');
  const { root } = opts;
  const commands: string[] = [];
  const tools = fakeTools(
    (file, args) => {
      if (file === 'xcodegen') return '';
      if (args.includes('-exportArchive')) {
        commands.push('export');
        const plist = args[args.indexOf('-exportOptionsPlist') + 1];
        assert.match(readFileSync(plist, 'utf8'), /debugging/);
        put(join(args[args.indexOf('-exportPath') + 1], 'Sample.ipa'), 'signed');
        return '';
      }
      assert.ok(args.includes('DEVELOPMENT_TEAM=ABCDEFGHIJ'));
      assert.ok(args.includes('-allowProvisioningUpdates'));
      assert.equal(args.includes('-allowProvisioningDeviceRegistration'), !args.includes('archive'));
      if (args.includes('archive')) {
        commands.push('archive');
        assert.ok(args.includes('generic/platform=iOS'));
        assert.ok(args.includes('Release'));
      } else {
        commands.push('device');
        assert.ok(args.includes('platform=iOS,id=phone-1'));
        put(join(root, '.bake/ios/DerivedData/Build/Products/Debug-iphoneos/Sample.app/Sample'));
      }
      return '';
    },
    { DEVELOPMENT_TEAM: 'ABCDEFGHIJ' },
  );
  const device = buildMobileApp({ ...opts, run: true, device: true, deviceId: 'phone-1' }, tools);
  assert.equal(device.output, join(opts.out, 'standalone/ios-device/Sample.app'));
  const ipa = buildMobileApp({ ...opts, ipa: true }, tools);
  assert.equal(readFileSync(ipa.output, 'utf8'), 'signed');
  assert.deepEqual(commands, ['device', 'archive', 'export']);
});

test('signing matches available development identities by fingerprint and extracts team IDs from the OU', () => {
  const identities = `1) ${'A'.repeat(40)} "Apple Development: Jane (USER123456)"\n2) ${'B'.repeat(40)} "Apple Distribution: Company"`;
  const cert = { subject: 'CN=Jane\nOU=TEAM123456\nO=Example', fingerprint: Array(20).fill('AA').join(':') };
  assert.deepEqual(
    signingTeams(identities, [
      cert,
      cert,
      { ...cert, fingerprint: 'B'.repeat(40), subject: 'OU=UNUSED1234' },
      { ...cert, fingerprint: 'C'.repeat(40), subject: 'OU=NOTVALID12' },
    ]),
    [{ id: 'TEAM123456', name: 'Example' }],
  );
});

test('Android release run uses the device ABI and the APK recorded by Gradle, never a stale unsigned output', () => {
  const opts = fixture('android');
  const dir = join(opts.root, 'android/app/build/outputs/apk/release');
  put(join(dir, 'app-release-unsigned.apk'), 'stale');
  const tools = fakeTools(
    (file, args) => {
      assert.equal(file, 'sh');
      assert.deepEqual(args, [
        'gradlew',
        ':app:assembleRelease',
        '-Pbakenative.maven=https://repo.example/maven',
        '-Pbakenative.abis=x86_64',
        '-Pbakenative.run=true',
      ]);
      put(join(dir, 'app-release.apk'), writeZip({ 'lib/x86_64/libbakenative.so': 'native' }));
      put(join(dir, 'output-metadata.json'), JSON.stringify({ elements: [{ outputFile: 'app-release.apk' }] }));
      return '';
    },
    { BAKE_ANDROID_MAVEN: 'https://repo.example/maven' },
  );
  const { output } = buildMobileApp({ ...opts, run: true, release: true, abi: 'x86_64' }, tools);
  assert.deepEqual(readFileSync(output), readFileSync(join(dir, 'app-release.apk')));
  assert.throws(() => buildMobileApp({ ...opts, abi: 'x86' }, tools), /Unsupported Android ABI/);
});

test('an npm Android app runs with the bundled runtime without a checkout, Rust or NDK', () => {
  const opts = fixture('android');
  const cli = join(opts.root, 'node_modules/bake-native');
  const repo = join(cli, 'android');
  const version = COMPAT['@bake-native/core'];
  const root = vi.spyOn(paths, 'cliRoot', 'get').mockReturnValue(cli);
  vi.stubEnv('BAKE_ANDROID_MAVEN', undefined);
  onTestFinished(() => {
    root.mockRestore();
    vi.unstubAllEnvs();
  });
  const tools = fakeTools((file, args) => {
    assert.equal(file, 'sh');
    assert.deepEqual(args, [
      'gradlew',
      ':app:assembleDebug',
      '-Pbakenative.maven=' + repo,
      '-Pbakenative.abis=arm64-v8a',
      '-Pbakenative.version=' + version,
    ]);
    put(
      join(opts.root, 'android/app/build/outputs/apk/debug/app-debug.apk'),
      writeZip({ 'lib/arm64-v8a/libbakenative.so': 'native' }),
    );
    return '';
  });
  const run = { ...opts, run: true, abi: 'arm64-v8a' };
  put(join(repo, 'com/bakenative/bakenative/0.0.0/bakenative-0.0.0.aar'));
  assert.throws(() => buildMobileApp(run, tools), /Android runtime missing/);
  put(join(repo, 'com/bakenative/bakenative', version, `bakenative-${version}.aar`));
  assert.ok(existsSync(buildMobileApp(run, tools).output));
  assert.throws(
    () => buildMobileApp({ ...run, bakenative: join(opts.root, 'missing') }, tools),
    /Android runtime missing/,
  );
  const { checks } = checkMobileTools(opts.root, 'android', () => 'ok');
  assert.equal(checks.find((check) => check.name === 'Android runtime')?.detail, repo);
  assert.ok(!checks.some((check) => ['cargo-ndk', 'Android NDK'].includes(check.name)));
});

test('Android builds missing Hermes libraries with the compiler used to bake the app', () => {
  const opts = fixture('android');
  const hermesc = join(opts.root, 'tools/hermesc');
  put(join(opts.root, 'checkout/native/android/bakenative/build-rust.sh'));
  const tools = fakeTools(
    (tool, args, options) => {
      assert.equal(tool, 'bash');
      assert.equal(args[0], 'tools/build-hermes/android.sh');
      assert.equal(options?.env?.BAKE_HERMESC, hermesc);
      throw new Error('verified Hermes command');
    },
    { ANDROID_NDK_ROOT: join(opts.root, 'ndk') },
  );
  assert.throws(() => buildMobileApp({ ...opts, hermesc }, tools), /verified Hermes command/);
});

test('Android source build passes both ABIs to Rust and Gradle, AAB packaging never injects debug signing', () => {
  const opts = fixture('android');
  const checkout = join(opts.root, 'checkout');
  put(join(checkout, 'native/android/bakenative/build-rust.sh'));
  const commands: string[] = [];
  const tools = fakeTools(
    (file, args, options) => {
      commands.push(args[0]);
      assert.equal(file, 'sh');
      if (args[0] === 'gradlew') {
        assert.ok(args.includes(':app:bundleRelease'));
        assert.ok(args.includes('-Pbakenative.abis=arm64-v8a,x86_64'));
        assert.ok(args.includes('-Pbakenative.checkout=' + checkout));
        assert.ok(!args.includes('-Pbakenative.run=true'));
        put(
          join(opts.root, 'android/app/build/outputs/bundle/release/app-release.aab'),
          writeZip({ 'base/lib/arm64-v8a/libbakenative.so': 'native', 'base/lib/x86_64/libbakenative.so': 'native' }),
        );
      } else {
        assert.equal(options?.cwd, checkout);
        assert.equal(options?.env?.BAKE_ANDROID_ABIS, 'arm64-v8a,x86_64');
      }
      return '';
    },
    { ANDROID_NDK_ROOT: join(opts.root, 'ndk'), BAKE_HERMES_ARTIFACTS: join(opts.root, 'hermes') },
  );
  const product = buildMobileApp({ ...opts, aab: true }, tools);
  assert.deepEqual(commands, ['native/android/bakenative/build-rust.sh', 'gradlew']);
  assert.equal(product.output, join(opts.out, 'standalone/android/app-release.aab'));
});

test('Android rejects a prebuilt runtime missing the selected ABI and accepts a matching package ABI override', () => {
  const opts = fixture('android');
  const apk = join(opts.root, 'android/app/build/outputs/apk/debug/app-debug.apk');
  put(apk, writeZip({ 'lib/arm64-v8a/libbakenative.so': 'native' }));
  const tools = fakeTools(() => '', { BAKE_ANDROID_MAVEN: '/maven', BAKE_ANDROID_ABIS: 'arm64-v8a' });
  assert.throws(() => buildMobileApp({ ...opts, run: true, abi: 'x86_64' }, tools), /missing lib\/x86_64/);
  assert.deepEqual(readFileSync(buildMobileApp(opts, tools).output), readFileSync(apk));
});

test('Android builder rejects split APKs, malformed output paths and unsigned run artifacts', () => {
  const opts = fixture('android');
  const dir = join(opts.root, 'android/app/build/outputs/apk/debug');
  const tools = fakeTools(() => '', { BAKE_ANDROID_MAVEN: '/maven' });
  for (const names of [['one.apk', 'two.apk'], ['../wrong.apk'], ['app-debug-unsigned.apk']]) {
    put(join(dir, 'output-metadata.json'), JSON.stringify({ elements: names.map((outputFile) => ({ outputFile })) }));
    assert.throws(() => buildMobileApp({ ...opts, run: true }, tools), /single APK|unsigned APK/);
  }
});

test('Windows runs Gradle with Java directly, without passing paths through cmd.exe', () => {
  const opts = fixture('android');
  const apk = join(opts.root, 'android/app/build/outputs/apk/debug/app-debug.apk');
  const home = join(opts.root, 'JDK & SDK');
  const repo = join(opts.root, 'local & maven');
  const tools = fakeTools(
    (file, args, options) => {
      assert.equal(file, join(home, 'bin/java.exe'));
      assert.equal(options?.cwd, join(opts.root, 'android'));
      assert.deepEqual(args.slice(0, 4), [
        '-classpath',
        'gradle/wrapper/gradle-wrapper.jar',
        'org.gradle.wrapper.GradleWrapperMain',
        ':app:assembleDebug',
      ]);
      assert.ok(args.includes('-Pbakenative.maven=' + repo));
      put(apk, writeZip({ 'lib/x86_64/libbakenative.so': 'native' }));
      return '';
    },
    { BAKE_ANDROID_MAVEN: repo, JAVA_HOME: home },
  );
  tools.platform = 'win32';
  assert.ok(existsSync(buildMobileApp({ ...opts, run: true, abi: 'x86_64' }, tools).output));
});

test('a stale source runtime is rebuilt before invoking XcodeGen and reused once current', () => {
  const opts = fixture('ios');
  const checkout = join(opts.root, 'checkout');
  const framework = join(checkout, 'native/rust/artifacts/BakeNativeRust.xcframework');
  put(join(checkout, 'tools/build-rust-apple.sh'));
  put(join(checkout, 'native/rust/crates/bake-abi/src/lib.rs'));
  put(join(opts.root, 'dist/ios/frames/main.baked'));
  put(join(opts.root, 'dist/ios/frames/secondary.baked'));
  put(join(opts.root, 'dist/ios/fonts/font.ttf'));
  const commands: string[] = [];
  const tools = fakeTools((file) => {
    commands.push(file);
    if (file === 'sh') {
      put(join(framework, 'Info.plist'));
      put(join(framework, 'ios-arm64-simulator/libbake_abi.a'));
    }
    if (file === 'xcodebuild')
      put(join(opts.root, '.bake/ios/DerivedData/Build/Products/Debug-iphonesimulator/Sample.app/Sample'));
    return '';
  });
  const artifacts = Object.fromEntries(
    ['app.hbc', 'fonts/font.ttf', 'frames/main.baked', 'frames'].map((file) => [
      file,
      join(opts.root, 'dist/ios', file),
    ]),
  );
  buildMobileApp({ ...opts, artifacts }, tools);
  buildMobileApp({ ...opts, artifacts }, tools);
  assert.ok(existsSync(join(opts.root, 'ios/App/Bundle/frames/secondary.baked')));
  assert.ok(existsSync(join(opts.root, 'ios/App/Bundle/fonts/font.ttf')));
  assert.deepEqual(commands, ['sh', 'xcodegen', 'xcodebuild', 'xcodegen', 'xcodebuild']);
});

test('iOS greenfield build links module packages, binaryTargets, frameworks, ASC API key, upload export, and keeps archive on export failure', () => {
  const opts = fixture('ios');
  const xcfw = join(opts.root, 'native/client/Client.xcframework');
  put(join(xcfw, 'Info.plist'), '<plist><dict><key>LibraryPath</key><string>libclient.a</string></dict></plist>');
  put(
    join(opts.root, '.bake/native/ios/greenfield/deps.json'),
    JSON.stringify({
      packages: [
        { identity: 'revenuecat', url: 'https://example.com/rc.git', exact: '5.0.0', products: ['RevenueCat'] },
      ],
      binaryTargets: [{ name: 'Client', path: 'native/client/Client.xcframework' }],
      frameworks: ['SystemConfiguration'],
    }),
  );
  const uploadPlist = join(opts.root, 'ExportUpload.plist');
  put(
    uploadPlist,
    '<plist><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string></dict></plist>',
  );

  let specJson: any = null;
  const xcodeArgs: string[][] = [];
  const tools = fakeTools((file, args) => {
    if (file === 'xcodegen') {
      const specIdx = args.indexOf('--spec');
      specJson = JSON.parse(readFileSync(args[specIdx + 1]!, 'utf8'));
    }
    if (file === 'xcodebuild') {
      xcodeArgs.push(args);
      const archIdx = args.indexOf('-archivePath');
      if (args.includes('archive') && archIdx !== -1) put(join(args[archIdx + 1]!, 'Info.plist'), 'archive');
    }
    return '';
  });

  const uploaded = buildMobileApp(
    {
      ...opts,
      ipa: true,
      exportOptions: uploadPlist,
      authKeyPath: join(opts.root, 'AuthKey.p8'),
      authKeyId: 'KEY123',
      authKeyIssuerId: 'ISSUER456',
    },
    tools,
  );
  assert.equal(specJson.packages.revenuecat.exactVersion, '5.0.0');
  assert.deepEqual(specJson.targetTemplates.BakeNativeBranding.dependencies, [
    { package: 'revenuecat', product: 'RevenueCat' },
    { framework: xcfw, embed: false },
    { sdk: 'SystemConfiguration.framework' },
  ]);
  assert.ok(xcodeArgs[0]!.includes('-authenticationKeyID'));
  assert.ok(xcodeArgs[1]!.includes('-authenticationKeyIssuerID'));
  assert.ok(uploaded.output.endsWith('Sample.xcarchive'));
  assert.ok(existsSync(uploaded.output));

  // Export failure preserves .xcarchive in the output directory.
  const failTools = fakeTools((file, args) => {
    if (file === 'xcodebuild') {
      const archIdx = args.indexOf('-archivePath');
      if (args.includes('archive') && archIdx !== -1) put(join(args[archIdx + 1]!, 'Info.plist'), 'archive');
      if (args.includes('-exportArchive')) throw new Error('export failed');
    }
    return '';
  });
  assert.throws(() => buildMobileApp({ ...opts, ipa: true }, failTools), /Archive preserved at .*Sample\.xcarchive/);
  assert.ok(existsSync(join(opts.out, 'standalone/ios-device/Sample.xcarchive')));
});

test('iOS build avoids duplicating Info.plist keys from settings.yml and detects binary ExportOptions.plist upload', () => {
  const opts = fixture('ios');
  put(
    join(opts.root, 'dist/ios/native-app/settings.yml'),
    JSON.stringify({
      targetTemplates: {
        BakeNativeBranding: {
          info: {
            properties: { UILaunchScreen: {}, UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'] },
          },
          dependencies: [{ sdk: 'SystemConfiguration.framework' }],
        },
      },
    }),
  );
  const binPlist = join(opts.root, 'BinaryUpload.plist');
  put(binPlist, Buffer.concat([Buffer.from('bplist00'), Buffer.from('stub')]));

  let specJson: any = null;
  let plutilCalled = false;
  const tools = fakeTools((file, args) => {
    if (file === 'plutil') {
      plutilCalled = true;
      return '<plist><dict><key>destination</key><string>upload</string></dict></plist>';
    }
    if (file === 'xcodegen') {
      specJson = JSON.parse(readFileSync(args[args.indexOf('--spec') + 1]!, 'utf8'));
    }
    if (file === 'xcodebuild') {
      const archIdx = args.indexOf('-archivePath');
      if (args.includes('archive') && archIdx !== -1) put(join(args[archIdx + 1]!, 'Info.plist'), 'archive');
    }
    return '';
  });

  const res = buildMobileApp(
    {
      ...opts,
      ipa: true,
      exportOptions: binPlist,
      permissions: {
        declared: [],
        declaredOn: { ios: [], android: [] },
        androidUsesPermissions: [],
        androidUsesFeatures: [],
        iosInfoPlist: {
          UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'],
          ExtraKey: 'kept',
        },
      },
    },
    tools,
  );
  assert.equal(plutilCalled, true);
  assert.deepEqual(specJson.targets.Sample.info.properties, { ExtraKey: 'kept' });
  assert.equal(specJson.targetTemplates, undefined);
  assert.ok(res.output.endsWith('Sample.xcarchive'));
});
