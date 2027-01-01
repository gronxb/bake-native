import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { validateConfig } from '../cli/config/validate.ts';
import { resolveDesktopExecutable } from '../cli/run-command.ts';
import { desktopPackager } from '../cli/desktop-app.ts';
import { bundleRequires, releaseCheck } from '@bake-native/compiler';
import { COMPAT } from '../src/compat.js';
import { renderOutput, writeOutputNotices } from '../src/notices.ts';

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFakeBundle(dir: string, extraRequires: Record<string, unknown> = {}): Record<string, string> {
  mkdirSync(dir, { recursive: true });
  const appHbc = join(dir, 'app.hbc');
  const appCss = join(dir, 'app.css');
  const frameBaked = join(dir, 'frame.baked');
  const manifestJson = join(dir, 'manifest.json');
  writeFileSync(appHbc, 'fake-hbc');
  writeFileSync(appCss, 'body { color: #000; }');
  writeFileSync(frameBaked, 'baked');
  writeFileSync(
    manifestJson,
    JSON.stringify({
      hostProtocol: COMPAT.hostProtocol,
      batchDigest: COMPAT.batchDigest,
      hermesBytecode: COMPAT.hermes.bytecode,
      requires: {
        ...bundleRequires({ events: ['click'], style: ['color'], modules: ['Clipboard'] }),
        ...extraRequires,
      },
    }),
  );
  const { txt, json } = writeOutputNotices(dir, {
    title: 'Test Bundle',
    generator: 'test',
    components: [
      {
        name: 'react',
        version: '19.0.0',
        license: 'MIT',
        url: 'https://react.dev',
        where: ['app.hbc'],
        texts: [{ title: 'LICENSE', text: 'MIT License' }],
      },
    ],
  });
  return {
    'app.hbc': appHbc,
    'app.css': appCss,
    'frame.baked': frameBaked,
    'manifest.json': manifestJson,
    'THIRD_PARTY_NOTICES.txt': txt,
    'THIRD_PARTY_NOTICES.json': json,
  };
}

function writeFakeToolchain(dir: string, target: 'mac' | 'windows') {
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const exe = target === 'windows' ? 'bakenative-app.exe' : 'bakenative-app';
  writeFileSync(join(bin, exe), 'fake-gpui-binary');
  if (target === 'windows') {
    for (const dll of [
      'hermesvm.dll',
      'bakenative_hermes.dll',
      'msvcp140.dll',
      'vcruntime140.dll',
      'vcruntime140_1.dll',
    ]) {
      writeFileSync(join(bin, dll), `fake-${dll}`);
    }
  }
  const notices = renderOutput({
    title: `@bake-native/toolchain-${target === 'mac' ? 'darwin-arm64' : 'win32-x64'} ${COMPAT['@bake-native/core']}`,
    generator: 'test',
    components: [
      {
        name: 'BakeNative',
        version: COMPAT['@bake-native/core'],
        license: 'Apache-2.0',
        url: 'https://github.com/gronxb/bake-native',
        where: [`bin/${exe}`],
        texts: [{ title: 'LICENSE', text: 'Apache 2.0' }],
      },
      {
        name: 'Hermes JavaScript engine (with JSI)',
        version: COMPAT.hermes.commit.slice(0, 12),
        license: 'MIT',
        url: 'https://github.com/facebook/hermes',
        where: [`bin/${exe}`],
        texts: [{ title: 'LICENSE', text: 'MIT Hermes' }],
      },
    ],
  });
  writeFileSync(join(dir, 'THIRD_PARTY_NOTICES.txt'), notices);
}

function desktopWindow(root: string, target: 'mac' | 'windows', window: object) {
  const config = validateConfig(
    { app: { appId: 'com.example.receipts', desktop: { window } }, targets: [target] },
    join(root, 'bake.config.ts'),
  );
  return config.app!.resolveDesktop(target).window;
}

test('desktop title bars default to system and reject unknown modes', () => {
  const root = tempDir('bake-title-bar-');
  for (const target of ['mac', 'windows'] as const) {
    assert.equal(desktopWindow(root, target, {}).titleBar, 'system');
    for (const titleBar of ['system', 'hidden', 'overlay'])
      assert.equal(desktopWindow(root, target, { titleBar }).titleBar, titleBar);
    for (const titleBar of ['floating', true, null])
      assert.throws(() => desktopWindow(root, target, { titleBar }), /app\.desktop\.window\.titleBar/);
  }
});

test('macOS packaging respects shared microphone usage, opt-out and custom entitlements', async () => {
  const root = tempDir('mac-microphone-');
  const tc = join(root, 'toolchain');
  writeFakeToolchain(tc, 'mac');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'notes', version: '1.0.0' }));
  const custom = join(root, 'custom.plist');
  const original = '<plist version="1.0"><dict/></plist>';
  writeFileSync(custom, original);
  for (const mode of ['shared', 'disabled', 'custom']) {
    const out = join(root, mode);
    const signing = {
      identity: 'Developer ID Application: Example Studio (TEAM123456)',
      ...(mode === 'custom' && { entitlements: 'custom.plist' }),
    };
    const config = validateConfig(
      {
        app: { name: 'Notes', appId: 'com.example.notes' },
        targets: [{ target: 'mac', signing, ...(mode === 'disabled' && { microphoneUsageDescription: false }) }],
        permissions: { microphone: { usage: 'Record <notes>', ios: 'On my phone' } },
      },
      join(root, 'bake.config.ts'),
    );
    const signed: string[] = [];
    const run = desktopPackager(
      {
        root,
        out,
        target: 'mac',
        viewport: '800x600',
        app: config.app!.resolveDesktop('mac'),
        macPackage: config.desktopPackages.mac,
      },
      {
        platform: 'darwin',
        arch: 'arm64',
        env: {},
        toolchainDir: () => tc,
        repoCheckout: null,
        exec: ((cmd: string, args: string[]) => {
          if (cmd === 'codesign' && args.includes('--entitlements')) {
            const path = args[args.indexOf('--entitlements') + 1];
            if (mode === 'custom') assert.equal(path, custom);
            signed.push(readFileSync(path, 'utf8'));
          }
          return '';
        }) as any,
      },
    );
    const result = await run(writeFakeBundle(join(out, 'mac')));
    const plist = readFileSync(join(result.output, 'Contents/Info.plist'), 'utf8');
    assert.equal(signed.length, 1);
    assert.equal(signed[0].includes('com.apple.security.device.audio-input'), mode === 'shared');
    if (mode === 'custom') assert.equal(signed[0], original);
    if (mode === 'disabled') assert.doesNotMatch(plist, /NSMicrophoneUsageDescription/);
    else assert.ok(plist.includes('<key>NSMicrophoneUsageDescription</key><string>Record &lt;notes&gt;</string>'));
  }
});

test('desktopPackager packages a signed & notarized macOS .app + .dmg + update manifest using prebuilt host without Cargo or --bakenative', async () => {
  const root = tempDir('bake-mac-prebuilt-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-darwin-arm64');
  writeFakeToolchain(tc, 'mac');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'mobile', version: '1.2.3' }));
  const dataFile = join(root, 'assets/hello.txt');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(dataFile, 'hello');
  const artifacts = writeFakeBundle(join(root, 'dist/mac'));

  const calls: { cmd: string; args: string[] }[] = [];
  const run = desktopPackager(
    {
      root,
      out,
      target: 'mac',
      viewport: '800x600',
      app: {
        appId: 'com.example.receipts',
        name: 'B3Code',
        copyright: 'Copyright 2026 Example',
        window: desktopWindow(root, 'mac', { titleBar: 'overlay' }),
      },
      macPackage: {
        microphoneUsageDescription: 'Notes & messages',
        minimumSystemVersion: '14.0',
        resources: [{ dest: 'data/hello.txt', src: dataFile, isDir: false }],
        dmg: { styled: false, volumeName: 'B3Code' },
        signing: {
          identity: 'Developer ID Application: Example Studio (TEAM123456)',
          hardenedRuntime: true,
          timestamp: true,
        },
        notarize: { keychainProfile: 'example-notary', passwordEnv: 'BAKE_APPLE_PASSWORD' },
        updates: {
          url: 'https://releases.example.com/receipts',
          channel: 'stable',
          manifest: 'latest-mac.json',
        },
      },
    },
    {
      platform: 'darwin',
      arch: 'arm64',
      env: {},
      toolchainDir: () => tc,
      repoCheckout: null,
      now: () => '2026-12-15T00:00:00.000Z',
      exec: ((cmd: string, args: string[]) => {
        if (cmd === 'codesign' && args.includes('--entitlements')) {
          const file = args[args.indexOf('--entitlements') + 1];
          assert.match(readFileSync(file, 'utf8'), /com.apple.security.device.audio-input<\/key>\s*<true\/>/);
        }
        calls.push({ cmd, args });
        if (cmd === 'hdiutil' && args[0] === 'create') {
          writeFileSync(args.at(-1)!, 'fake-dmg-bytes');
        }
        return '';
      }) as any,
    },
  );

  const result = await run(artifacts);
  assert.equal(result.mode, 'prebuilt');
  assert.equal(result.output, join(out, 'standalone/B3Code.app'));
  assert.equal(result.installer, join(out, 'standalone/B3Code_1.2.3_aarch64.dmg'));
  assert.equal(result.updateManifest, join(out, 'standalone/latest-mac.json'));

  // No Cargo invoked!
  assert.ok(!calls.some((c) => c.cmd === 'cargo'));

  // Bundle layout, Shell.json, Info.plist, resources, notices, and BakeNativePackage.json all present.
  const plist = readFileSync(join(result.output, 'Contents/Info.plist'), 'utf8');
  assert.match(plist, /<key>NSMicrophoneUsageDescription<\/key><string>Notes &amp; messages<\/string>/);
  const resDir = join(result.output, 'Contents/Resources');
  const executable = resolveDesktopExecutable('mac', result.output, root);
  assert.equal(executable, join(result.output, 'Contents/MacOS/B3Code'));
  assert.equal(readFileSync(executable, 'utf8'), 'fake-gpui-binary');
  assert.ok(existsSync(join(resDir, 'Bundle/app.hbc')));
  assert.equal(readFileSync(join(resDir, 'data/hello.txt'), 'utf8'), 'hello');
  const shell = JSON.parse(readFileSync(join(resDir, 'Shell.json'), 'utf8'));
  assert.equal(shell.name, 'B3Code');
  assert.equal(shell.window.titleBar, 'overlay');
  assert.equal(shell.updates.url, 'https://releases.example.com/receipts');

  const pkgManifest = JSON.parse(readFileSync(join(resDir, 'BakeNativePackage.json'), 'utf8'));
  const bundleManifest = JSON.parse(readFileSync(artifacts['manifest.json'], 'utf8'));
  assert.equal(releaseCheck(bundleManifest, pkgManifest).ok, true);

  const noticesJson = JSON.parse(readFileSync(join(resDir, 'THIRD_PARTY_NOTICES.json'), 'utf8'));
  assert.ok(noticesJson.components.some((c: any) => c.name === 'BakeNative'));
  assert.ok(noticesJson.components.some((c: any) => c.name === 'react'));

  // Codesign (with hardened runtime + timestamp + entitlements), DMG signing, notarytool, and stapler all called in order.
  const codesigns = calls.filter((c) => c.cmd === 'codesign');
  assert.equal(codesigns.length, 2, 'app bundle + dmg signed');
  assert.ok(codesigns[0].args.includes('--options') && codesigns[0].args.includes('runtime'));
  assert.ok(codesigns[0].args.includes('--entitlements'));
  assert.ok(codesigns[0].args.at(-1)?.endsWith('B3Code.app'));
  assert.ok(codesigns[1].args.at(-1)?.endsWith('.dmg'));

  const xcruns = calls.filter((c) => c.cmd === 'xcrun');
  assert.deepEqual(
    xcruns.map((c) => `${c.args[0]} ${c.args[1]}`),
    ['notarytool submit', 'stapler staple', 'stapler validate'],
  );

  // Update feed manifest matches produced DMG.
  const feed = JSON.parse(readFileSync(result.updateManifest!, 'utf8'));
  assert.equal(feed.version, '1.2.3');
  assert.equal(feed.native.format, 'dmg');
  assert.equal(feed.native.fileName, 'B3Code_1.2.3_aarch64.dmg');
});

test('desktopPackager re-packages a macOS .app + .dmg + feed in place, and the feed hash always matches the published dmg', async () => {
  const root = tempDir('bake-mac-repackage-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-darwin-arm64');
  writeFakeToolchain(tc, 'mac');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'receipts-app', version: '1.2.3' }));
  const artifacts = writeFakeBundle(join(root, 'dist/mac'));
  let build = 0;
  let failConvert = false;
  const packageOnce = () =>
    desktopPackager(
      {
        root,
        out,
        target: 'mac',
        viewport: '800x600',
        app: {
          appId: 'com.example.receipts',
          name: 'Receipts & Bills',
          window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
        },
        skipSigning: true,
        macPackage: {
          minimumSystemVersion: '14.0',
          minimumSystemVersionExplicit: true,
          resources: [],
          dmg: { styled: false },
          updates: { url: 'https://releases.example.com/receipts', channel: 'stable', manifest: 'latest-mac.json' },
        },
      } as any,
      {
        platform: 'darwin',
        arch: 'arm64',
        env: {},
        toolchainDir: () => tc,
        repoCheckout: null,
        exec: ((cmd: string, args: string[]) => {
          if (cmd === 'hdiutil' && args[0] === 'create') {
            if (failConvert) throw new Error('hdiutil: create failed - simulated');
            writeFileSync(args.at(-1)!, `dmg-build-${++build}`);
          }
          return '';
        }) as any,
      },
    )(artifacts);
  const feedMatchesDmg = (result: { installer?: string; updateManifest?: string }) => {
    const feed = JSON.parse(readFileSync(result.updateManifest!, 'utf8'));
    const dmg = readFileSync(result.installer!);
    assert.equal(feed.native.sha256, createHash('sha256').update(dmg).digest('hex'));
    assert.equal(feed.native.size, dmg.length);
    return dmg.toString();
  };

  const first = await packageOnce();
  assert.equal(feedMatchesDmg(first), 'dmg-build-1');
  const second = await packageOnce();
  assert.equal(feedMatchesDmg(second), 'dmg-build-2');
  assert.ok(existsSync(resolveDesktopExecutable('mac', second.output, root)));

  // A failed run keeps the previous release whole.
  failConvert = true;
  await assert.rejects(packageOnce(), /simulated/);
  assert.equal(feedMatchesDmg(second), 'dmg-build-2');
  assert.ok(existsSync(resolveDesktopExecutable('mac', second.output, root)));
  assert.deepEqual(readdirSync(join(out, 'standalone')).sort(), [
    'Receipts & Bills.app',
    'Receipts & Bills_1.2.3_aarch64.dmg',
    'latest-mac.json',
  ]);
});

test('desktopPackager packages signed Windows prebuilt exe + NSIS + MSIX + update manifest without Cargo or --bakenative', async () => {
  const root = tempDir('bake-win-prebuilt-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-win32-x64');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'mobile', version: '2.0.1' }));
  mkdirSync(join(root, 'windows'));
  writeFileSync(join(root, 'windows/Cargo.toml'), '[package]\nname = "mobile"\n[[bin]]\nname = "native-host"\n');
  const helper = join(root, 'AHelper.exe');
  writeFileSync(helper, 'helper');
  const logoPng = join(root, 'assets/logo.png');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(logoPng, 'fake-png');
  const artifacts = writeFakeBundle(join(root, 'dist/windows'));

  const calls: { cmd: string; args: string[] }[] = [];
  const run = desktopPackager(
    {
      root,
      out,
      target: 'windows',
      viewport: '800x600',
      app: {
        appId: 'com.example.receipts',
        name: 'B3Code',
        publisher: 'Example Studio',
        window: desktopWindow(root, 'windows', { titleBar: 'overlay' }),
      },
      windowsPackage: {
        resources: [{ dest: 'AHelper.exe', src: helper, isDir: false }],
        nsis: { mode: 'generated', installMode: 'perUser' },
        msix: {
          publisher: 'CN=Example Studio',
          logo: logoPng,
          minVersion: '10.0.19041.0',
          maxVersionTested: '10.0.26100.0',
        },
        signing: {
          certificatePasswordEnv: 'BAKE_WINDOWS_CERT_PASSWORD',
          digestAlgorithm: 'sha256',
          signCommand: ['my-signer', 'sign', '--file', '{file}'],
        },
        updates: {
          url: 'https://releases.example.com/receipts',
          channel: 'stable',
          manifest: 'latest-windows.json',
        },
      },
    },
    {
      platform: 'win32',
      arch: 'x64',
      env: {},
      toolchainDir: () => tc,
      repoCheckout: null,
      now: () => '2026-12-15T00:00:00.000Z',
      exec: ((cmd: string, args: string[]) => {
        calls.push({ cmd, args });
        if (cmd === 'makensis' && args[0] === '/VERSION') return 'v3.10';
        if (cmd === 'makensis') {
          const nsiPath = args.at(-1)!;
          const defines = readFileSync(join(nsiPath, '..', 'defines.nsh'), 'utf8');
          assert.ok(defines.includes('!define MAINBINARYNAME "B3Code"'));
          const outFile = /!define OUT_FILE "([^"]+)"/.exec(defines)![1];
          writeFileSync(outFile, 'fake-nsis-setup');
        }
        if (cmd === 'makeappx' && args[0] === 'pack') {
          const stageDir = args[args.indexOf('/d') + 1];
          assert.match(readFileSync(join(stageDir, 'AppxManifest.xml'), 'utf8'), /Executable="B3Code\.exe"/);
          assert.ok(existsSync(join(stageDir, 'Assets/StoreLogo.png')));
          const outMsix = args[args.indexOf('/p') + 1];
          writeFileSync(outMsix, 'fake-msix-package');
        }
        return '';
      }) as any,
    },
  );

  const result = await run(artifacts);
  assert.equal(result.mode, 'prebuilt');
  assert.equal(result.output, join(out, 'standalone/windows'));
  assert.equal(result.installers?.length, 2);
  assert.equal(readFileSync(join(result.output, 'AHelper.exe'), 'utf8'), 'helper');
  const executable = resolveDesktopExecutable('windows', result.output, root);
  assert.equal(executable, join(result.output, 'B3Code.exe'));
  assert.equal(readFileSync(executable, 'utf8'), 'fake-gpui-binary');
  assert.ok(existsSync(join(result.output, 'hermesvm.dll')));
  assert.ok(existsSync(join(result.output, 'bakenative_hermes.dll')));
  assert.ok(existsSync(join(result.output, 'vcruntime140.dll')));
  assert.equal(JSON.parse(readFileSync(join(result.output, 'Shell.json'), 'utf8')).window.titleBar, 'overlay');
  assert.ok(existsSync(join(result.output, 'BakeNativePackage.json')));

  // Signed in exact order: staged .exe -> NSIS setup.exe -> MSIX package.
  const signCalls = calls.filter((c) => c.cmd === 'my-signer');
  assert.equal(signCalls.length, 3);
  assert.ok(signCalls[0].args.at(-1)?.endsWith('B3Code.exe'));
  assert.ok(signCalls[1].args.at(-1)?.endsWith('B3Code_2.0.1_x64-setup.exe'));
  assert.ok(signCalls[2].args.at(-1)?.endsWith('B3Code_2.0.1_x64.msix'));

  const feed = JSON.parse(readFileSync(result.updateManifest!, 'utf8'));
  assert.equal(feed.artifacts.length, 2);
  assert.equal(feed.artifacts[0].format, 'nsis');
  assert.equal(feed.artifacts[1].format, 'msix');
});

test('desktopPackager re-packages Windows NSIS + MSIX + windows/ + feed in place, and the feed hashes always match the published installers', async () => {
  const root = tempDir('bake-win-repackage-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-win32-x64');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'receipts-app', version: '2.0.1' }));
  const artifacts = writeFakeBundle(join(root, 'dist/windows'));
  let build = 0;
  let failMsix = false;
  const packageOnce = () => {
    build++;
    return desktopPackager(
      {
        root,
        out,
        target: 'windows',
        viewport: '800x600',
        app: {
          appId: 'com.example.receipts',
          name: 'Receipts Studio',
          publisher: 'Example Studio',
          window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
        },
        skipSigning: true,
        windowsPackage: {
          resources: [],
          nsis: { mode: 'generated', installMode: 'perUser' },
          msix: { publisher: 'CN=Example Studio', minVersion: '10.0.19041.0', maxVersionTested: '10.0.26100.0' },
          updates: { url: 'https://releases.example.com/receipts', channel: 'stable', manifest: 'latest-windows.json' },
        },
      } as any,
      {
        platform: 'win32',
        arch: 'x64',
        env: {},
        toolchainDir: () => tc,
        repoCheckout: null,
        exec: ((cmd: string, args: string[]) => {
          if (cmd === 'makensis' && args[0] === '/VERSION') return 'v3.10';
          if (cmd === 'makensis') {
            const defines = readFileSync(join(args.at(-1)!, '..', 'defines.nsh'), 'utf8');
            writeFileSync(/!define OUT_FILE "([^"]+)"/.exec(defines)![1], `nsis-build-${build}`);
          }
          if (cmd === 'makeappx' && args[0] === 'pack') {
            if (failMsix) throw new Error('makeappx: simulated failure');
            writeFileSync(args[args.indexOf('/p') + 1], `msix-build-${build}`);
          }
          return '';
        }) as any,
      },
    )(artifacts);
  };
  const feedMatchesInstallers = (result: { updateManifest?: string }) => {
    const feed = JSON.parse(readFileSync(result.updateManifest!, 'utf8'));
    return feed.artifacts.map((artifact: { fileName: string; sha256: string; size: number }) => {
      const bytes = readFileSync(join(out, 'standalone', artifact.fileName));
      assert.equal(artifact.sha256, createHash('sha256').update(bytes).digest('hex'), artifact.fileName);
      assert.equal(artifact.size, bytes.length, artifact.fileName);
      return bytes.toString();
    });
  };

  assert.deepEqual(feedMatchesInstallers(await packageOnce()), ['nsis-build-1', 'msix-build-1']);
  const second = await packageOnce();
  assert.deepEqual(feedMatchesInstallers(second), ['nsis-build-2', 'msix-build-2']);
  assert.ok(existsSync(join(second.output, 'Receipts Studio.exe')));

  // A run that fails after the NSIS installer was built publishes nothing.
  failMsix = true;
  await assert.rejects(packageOnce(), /simulated failure/);
  assert.deepEqual(feedMatchesInstallers(second), ['nsis-build-2', 'msix-build-2']);
  assert.ok(existsSync(join(second.output, 'Receipts Studio.exe')));
  assert.deepEqual(readdirSync(join(out, 'standalone')).sort(), [
    'Receipts Studio_2.0.1_x64-setup.exe',
    'Receipts Studio_2.0.1_x64.msix',
    'latest-windows.json',
    'windows',
  ]);
});

/** The generated NSIS script of an app, with its defines filled in. */
async function nsisScript(appName: string, binary: string, resource?: string) {
  const root = tempDir('bake-nsis-upgrade-');
  const tc = join(root, 'toolchain');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'mobile', version: '1.1.0' }));
  mkdirSync(join(root, 'windows'));
  writeFileSync(join(root, 'windows/Cargo.toml'), `[package]\nname = "mobile"\n[[bin]]\nname = "${binary}"\n`);
  const src = join(root, 'resource.exe');
  writeFileSync(src, 'resource');
  let script = '';
  await desktopPackager(
    {
      root,
      out: join(root, 'dist'),
      target: 'windows',
      viewport: '800x600',
      app: {
        appId: 'com.example.b3code',
        name: appName,
        window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
      },
      windowsPackage: {
        resources: resource ? [{ dest: resource, src, isDir: false }] : [],
        nsis: { mode: 'generated', installMode: 'perUser' },
      },
    },
    {
      platform: 'win32',
      arch: 'x64',
      env: { MAKENSIS: 'makensis' },
      toolchainDir: () => tc,
      repoCheckout: null,
      runningExes: () => [],
      exec: ((_cmd: string, args: string[]) => {
        if (args.includes('/VERSION')) return 'v3.10';
        const nsi = args.at(-1)!;
        const defines = readFileSync(join(nsi, '../defines.nsh'), 'utf8');
        script = readFileSync(nsi, 'utf8').replace('!include "defines.nsh"', () => defines);
        writeFileSync(/!define OUT_FILE "([^"]+)"/.exec(defines)![1], 'setup');
        return '';
      }) as any,
    },
  )(writeFakeBundle(join(root, 'dist/windows')));
  return script;
}

interface WindowsPc {
  dir: string;
  registry: Map<string, string>;
  files: Set<string>;
  running: Set<string>;
  /** Files that Windows refuses to delete. */
  locked?: string[];
}

/** Runs one section of a generated script on `pc` and returns what it did to programs and files. */
function runNsis(script: string, section: 'Install' | 'Uninstall', pc: WindowsPc, staged: string[] = []): string[] {
  const defines = new Map([...script.matchAll(/^!define (\w+) "(.*)"$/gm)].map((m) => [m[1], m[2]]));
  const body = new RegExp(`^Section "${section}"\\n([\\s\\S]*?)^SectionEnd`, 'm').exec(script)![1];
  const lines = body
    .replace(/^\s*!ifdef (\w+)\n([\s\S]*?)^\s*!endif$/gm, (_, name, block) => (defines.has(name) ? block : ''))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(';') && !line.startsWith('!'));
  const vars = new Map<string, string>([
    ['$INSTDIR', pc.dir],
    ['$SYSDIR', 'C:\\Windows\\System32'],
    ['$SMPROGRAMS', 'C:\\Start'],
    ['$WINDIR', 'C:\\Windows'],
  ]);
  // As makensis does: the defines are filled in first, then the line is split into arguments.
  const fill = (text: string): string => text.replace(/\$\{(\w+)\}/g, (_, name) => fill(defines.get(name)!));
  const expand = (text: string) => text.replace(/\$\w+/g, (name) => vars.get(name) ?? '');
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const find = (set: Set<string>, name: string) => [...set].find((entry) => same(entry, name));
  const log: string[] = [];
  let steps = 0;
  for (let i = 0; i < lines.length; i++) {
    assert.ok(++steps < 5000, 'the script does not end');
    if (/^\w+:$/.test(lines[i])) continue;
    const [op, ...raw] = fill(lines[i]).match(/"[^"]*"|'[^']*'|`[^`]*`|\S+/g)!;
    const args = raw.map((arg) => expand(/^["'`]/.test(arg) ? arg.slice(1, -1) : arg));
    const jump = (to: string | undefined) => {
      if (!to || to === '0') return;
      if (/^\+\d+$/.test(to)) i += Number(to) - 1;
      else i = lines.indexOf(`${to}:`);
      assert.ok(i >= 0, `no label ${to}`);
    };
    if (op === 'Exec' || op === 'nsExec::ExecToLog') assert.equal(args.length, 1, `${op} takes one argument`);
    switch (op) {
      case 'ReadRegStr':
        vars.set(raw[0], pc.registry.get(`${args[2]}|${args[3]}`) ?? '');
        break;
      case 'WriteRegStr':
      case 'WriteRegDWORD':
        pc.registry.set(`${args[1]}|${args[2]}`, args[3]);
        break;
      case 'DeleteRegKey':
        for (const key of pc.registry.keys()) if (key.startsWith(`${args[1]}|`)) pc.registry.delete(key);
        break;
      case 'StrLen':
        vars.set(raw[0], String(args[1].length));
        break;
      case 'StrCpy': {
        const from = args[1].slice(args[3] ? Number(args[3]) : 0);
        vars.set(raw[0], args[2] ? from.slice(0, Number(args[2])) : from);
        break;
      }
      case 'IntOp':
        assert.equal(args[2], '+');
        vars.set(raw[0], String(Number(args[1]) + Number(args[3])));
        break;
      case 'StrCmp':
        jump(same(args[0], args[1]) ? args[2] : args[3]);
        break;
      case 'IfSilent':
        jump(args[1]);
        break;
      case 'Goto':
        jump(args[0]);
        break;
      case 'nsExec::ExecToLog': {
        // The script is only read here: no process is stopped.
        const [program, options] = args[0].split(/(?<=^"[^"]*") /);
        assert.equal(program, '"C:\\Windows\\System32\\taskkill.exe"');
        const image = /^\/F \/IM "(.*)"$/.exec(options)![1];
        const running = find(pc.running, image);
        if (running) pc.running.delete(running);
        log.push(`stop ${image}`);
        break;
      }
      case 'File':
        for (const name of staged) {
          assert.ok(!find(pc.running, name), `${name} is replaced while it runs`);
          const old = find(pc.files, name);
          if (old) pc.files.delete(old);
          pc.files.add(name);
        }
        log.push('copy files');
        break;
      case 'WriteUninstaller':
        pc.files.add('uninstall.exe');
        break;
      case 'Delete': {
        const name = args[0].startsWith(`${pc.dir}\\`) ? args[0].slice(pc.dir.length + 1) : undefined;
        if (name === undefined) break;
        const file = find(pc.files, name);
        if (file && !pc.locked?.includes(file) && !find(pc.running, file)) pc.files.delete(file);
        log.push(`delete ${name}`);
        break;
      }
      case 'SetRegView':
      case 'SetShellVarContext':
      case 'ClearErrors':
      case 'Pop':
      case 'Sleep':
      case 'SetOutPath':
      case 'RMDir':
      case 'CreateDirectory':
      case 'CreateShortcut':
      case 'ReadEnvStr':
      case 'Exec':
        break;
      default:
        assert.fail(`the test does not know ${op}`);
    }
  }
  return log;
}

const UNINSTALL_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\B3Code';
const INSTALL_DIR = 'C:\\Users\\kim\\AppData\\Local\\B3Code';
const STAGED = ['B3Code.exe', 'Shell.json', 'hermesvm.dll'];
const pcWith = (old: string | undefined, icon = old && `${INSTALL_DIR}\\${old},0`): WindowsPc => ({
  dir: INSTALL_DIR,
  registry: new Map(icon ? [[`${UNINSTALL_KEY}|DisplayIcon`, icon]] : []),
  files: new Set(old ? [old, 'Shell.json', 'hermesvm.dll', 'uninstall.exe'] : []),
  running: new Set(old ? [old] : []),
});
const PLAIN_INSTALL = ['stop B3Code.exe', 'copy files'];

test('the Windows installer stops the old executable before the copy and deletes it after, through the uninstall', async () => {
  const script = await nsisScript('B3Code', 'Mobile');
  const pc = pcWith('Mobile.exe');
  assert.deepEqual(runNsis(script, 'Install', pc, STAGED), [
    'stop Mobile.exe',
    'stop B3Code.exe',
    'copy files',
    'delete Mobile.exe',
  ]);
  assert.equal(pc.running.size, 0);
  assert.deepEqual([...pc.files].sort(), ['B3Code.exe', 'Shell.json', 'hermesvm.dll', 'uninstall.exe']);
  assert.equal(pc.registry.get(`${UNINSTALL_KEY}|DisplayIcon`), `${INSTALL_DIR}\\B3Code.exe,0`);
  // The next install of the same name has nothing old left to handle.
  assert.deepEqual(runNsis(script, 'Install', pc, STAGED), PLAIN_INSTALL);
  runNsis(script, 'Uninstall', pc);
  assert.deepEqual([...pc.files], [], 'the folder is empty, so it is removed');
  assert.equal(pc.registry.size, 0);
});

test('the Windows installer takes an app name with an apostrophe', async () => {
  const script = await nsisScript("Dylan's App", 'Mobile');
  const pc: WindowsPc = { dir: 'C:\\Apps', registry: new Map(), files: new Set(), running: new Set(["Dylan's App.exe"]) };
  assert.deepEqual(runNsis(script, 'Install', pc, ["Dylan's App.exe"]), ["stop Dylan's App.exe", 'copy files']);
  runNsis(script, 'Uninstall', pc);
  assert.deepEqual([...pc.files], []);
});

test('the Windows installer keeps its steps without an old entry and with the same name in any letter case', async () => {
  const script = await nsisScript('B3Code', 'Mobile');
  for (const old of [undefined, 'B3Code.exe', 'b3code.EXE']) {
    const pc = pcWith(old);
    assert.deepEqual(runNsis(script, 'Install', pc, STAGED), PLAIN_INSTALL, old);
    assert.ok(pc.files.has('B3Code.exe'), old);
  }
});

test('the Windows installer leaves everything alone that is no plain executable name in its folder', async () => {
  const script = await nsisScript('B3Code', 'Mobile');
  for (const icon of [
    'C:\\Windows\\explorer.exe,0',
    // Another folder whose path is as long as this one.
    `${INSTALL_DIR.replace('B3Code', 'Others')}\\Mobile.exe,0`,
    `${INSTALL_DIR} Beta\\Mobile.exe,0`,
    `${INSTALL_DIR}\\..\\Other\\Mobile.exe,0`,
    `${INSTALL_DIR}\\tools\\Mobile.exe,0`,
    `${INSTALL_DIR}\\tools/Mobile.exe,0`,
    `${INSTALL_DIR}\\*.exe,0`,
    `${INSTALL_DIR}\\Mobil?.exe,0`,
    `${INSTALL_DIR}\\C:Mobile.exe,0`,
    `${INSTALL_DIR}\\x" /IM "Mobile.exe,0`,
    `${INSTALL_DIR}\\.exe,0`,
    `${INSTALL_DIR}\\UNINSTALL.exe,0`,
    `${INSTALL_DIR}\\Mobile.ico,0`,
    `${INSTALL_DIR}\\Mobile.exe`,
    `${INSTALL_DIR}\\`,
    'Mobile.exe,0',
  ]) {
    const pc = pcWith('Mobile.exe', icon);
    assert.deepEqual(runNsis(script, 'Install', pc, STAGED), PLAIN_INSTALL, icon);
    assert.ok(pc.files.has('Mobile.exe') && pc.running.has('Mobile.exe'), icon);
  }
});

test('the Windows installer finishes when the old executable cannot be deleted, and keeps a new file of that name', async () => {
  const locked = { ...pcWith('Mobile.exe'), locked: ['Mobile.exe'] };
  runNsis(await nsisScript('B3Code', 'Mobile'), 'Install', locked, STAGED);
  assert.equal(locked.registry.get(`${UNINSTALL_KEY}|DisplayVersion`), '1.1.0');

  const script = await nsisScript('B3Code', 'Mobile', 'mobile.exe');
  const pc = pcWith('Mobile.exe');
  const log = runNsis(script, 'Install', pc, [...STAGED, 'mobile.exe']);
  assert.deepEqual(log, ['stop Mobile.exe', 'stop B3Code.exe', 'delete mobile.exe', 'copy files']);
  assert.ok(pc.files.has('mobile.exe'));
});

test('desktopPackager refuses to replace windows/ while its exe still runs, naming the process, and changes nothing', async () => {
  const root = tempDir('bake-win-running-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-win32-x64');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'receipts-app', version: '2.0.1' }));
  const artifacts = writeFakeBundle(join(root, 'dist/windows'));
  const probed: string[] = [];
  let running: { exe: string; pids: number[] }[] = [];
  const packageOnce = () =>
    desktopPackager(
      {
        root,
        out,
        target: 'windows',
        viewport: '800x600',
        app: { appId: 'com.example.receipts', name: 'Receipts' },
        skipSigning: true,
        skipInstaller: true,
      } as any,
      {
        platform: 'win32',
        arch: 'x64',
        env: {},
        toolchainDir: () => tc,
        repoCheckout: null,
        exec: (() => '') as any,
        runningExes: (dir: string) => {
          probed.push(dir);
          return running;
        },
      } as any,
    )(artifacts);

  const first = await packageOnce();
  const exe = join(first.output, 'Receipts.exe');
  writeFileSync(exe, 'build-1');
  running = [{ exe, pids: [4242] }];
  await assert.rejects(packageOnce(), (error: Error) => {
    assert.match(error.message, /Receipts\.exe/);
    assert.match(error.message, /pid 4242/);
    assert.match(error.message, /[Cc]lose it/);
    return true;
  });
  assert.ok(probed.every((dir) => dir === first.output));
  assert.equal(readFileSync(exe, 'utf8'), 'build-1');
  assert.deepEqual(readdirSync(join(out, 'standalone')), ['windows']);

  running = [];
  await packageOnce();
  assert.equal(readFileSync(exe, 'utf8'), 'fake-gpui-binary');
});

test('desktopPackager copies the Cargo binary of a source build to the configured app name', async () => {
  for (const target of ['mac', 'windows'] as const) {
    const root = tempDir(`bake-desktop-source-${target}-`);
    const tc = join(root, 'toolchain');
    writeFakeToolchain(tc, target);
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'mobile', version: '1.0.0' }));
    const hostDir = join(root, target === 'mac' ? 'macos' : 'windows');
    const checkout = join(root, 'checkout');
    for (const dir of [hostDir, join(checkout, 'native/rust')]) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'Cargo.toml'), '[package]\nname = "mobile"\n[[bin]]\nname = "native-host"\n');
    }
    writeFileSync(join(checkout, 'Package.swift'), '');
    const run = desktopPackager(
      {
        root,
        out: join(root, 'dist'),
        target,
        viewport: '800x600',
        app: {
          appId: 'com.example.b3code',
          name: 'B3Code Studio',
          window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
        },
        bakenative: checkout,
        skipSigning: true,
        skipInstaller: true,
      },
      {
        platform: target === 'mac' ? 'darwin' : 'win32',
        arch: target === 'mac' ? 'arm64' : 'x64',
        env: { BAKE_HERMES_ARTIFACTS: join(tc, 'bin') },
        toolchainDir: () => tc,
        runningExes: () => [],
        exec: ((cmd: string, args: string[], opts?: { cwd?: string }) => {
          if (cmd === 'cargo') {
            assert.equal(opts?.cwd, hostDir);
            const triple = target === 'mac' ? '' : 'x86_64-pc-windows-msvc';
            const built = join(args[args.indexOf('--target-dir') + 1], triple, 'release');
            mkdirSync(built, { recursive: true });
            writeFileSync(join(built, target === 'mac' ? 'native-host' : 'native-host.exe'), 'cargo-binary');
          }
          return '';
        }) as any,
      },
    );
    const artifacts = writeFakeBundle(join(root, 'dist', target));
    const manifest = JSON.parse(readFileSync(artifacts['manifest.json']!, 'utf8'));
    writeFileSync(artifacts['manifest.json']!, JSON.stringify({ ...manifest, target }));
    const result = await run(artifacts);
    assert.equal(result.mode, 'source');
    const executable = resolveDesktopExecutable(target, result.output, root);
    assert.equal(
      executable,
      join(result.output, target === 'mac' ? 'Contents/MacOS/B3Code Studio' : 'B3Code Studio.exe'),
    );
    assert.equal(readFileSync(executable, 'utf8'), 'cargo-binary');
  }
});

test('desktopPackager fails closed with clear guidance when a custom native module requires Cargo without --bakenative', async () => {
  const root = tempDir('bake-mac-custom-fail-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-darwin-arm64');
  writeFakeToolchain(tc, 'mac');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'custom-app', version: '1.0.0' }));
  mkdirSync(join(root, 'macos'), { recursive: true });
  writeFileSync(join(root, 'macos/Cargo.toml'), '[package]\nname = "custom-app"\n');
  const artifacts = writeFakeBundle(join(root, 'dist/mac'), { nativeModules: ['CustomHardware'] });

  const run = desktopPackager(
    {
      root,
      out,
      target: 'mac',
      viewport: '800x600',
      app: {
        appId: 'com.example.custom',
        name: 'Custom',
        window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
      },
    },
    {
      platform: 'darwin',
      arch: 'arm64',
      env: {},
      toolchainDir: () => tc,
      repoCheckout: null,
      exec: (() => '') as any,
    },
  );

  await assert.rejects(() => run(artifacts), /CustomHardware[\s\S]*--bakenative/);
});

test('desktopPackager compiles and signs a macOS Swift native module plugin on prebuilt host without Cargo or --bakenative', async () => {
  const root = tempDir('bake-mac-plugin-pkg-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-darwin-arm64');
  writeFakeToolchain(tc, 'mac');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'plugin-mac-app', version: '1.0.0' }));
  mkdirSync(join(root, 'native/greeting'), { recursive: true });
  writeFileSync(
    join(root, 'native/greeting/Greeting.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Greeting extends NativeModule { hello(name: string): string; }
export const Greeting = NativeModuleRegistry.getEnforcing<Greeting>('Greeting');
`,
  );
  writeFileSync(
    join(root, 'native/greeting/Greeting.mac.swift'),
    'final class GreetingModule: GreetingSpec { func hello(name: String) -> String { "Hi \\(name)" } }\n',
  );
  const slice = join(root, 'native/greeting/Words.xcframework/mac');
  mkdirSync(join(slice, 'Headers'), { recursive: true });
  writeFileSync(join(slice, '../Info.plist'), 'bplist00');
  writeFileSync(join(slice, 'libWords.a'), '!<arch>\n');
  writeFileSync(join(slice, 'Headers/module.modulemap'), 'module Words { header "words.h" }');
  writeFileSync(join(slice, 'Headers/words.h'), 'void hello(void);');
  writeFileSync(
    join(root, 'native/greeting/Greeting.native.json'),
    JSON.stringify({ apple: { binaryTargets: [{ name: 'Words', path: 'Words.xcframework', license: 'MIT' }] } }),
  );
  const artifacts = writeFakeBundle(join(root, 'dist/mac'), { nativeModules: ['Greeting'] });

  const calls: { cmd: string; args: string[] }[] = [];
  const exec = (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    if (cmd === 'plutil') {
      return JSON.stringify({
        AvailableLibraries: [
          {
            LibraryIdentifier: 'mac',
            SupportedPlatform: 'macos',
            SupportedArchitectures: ['arm64'],
            LibraryPath: 'libWords.a',
            HeadersPath: 'Headers',
          },
        ],
      });
    }
    if (cmd === 'xcrun' && args.includes('swiftc')) {
      const outIdx = args.indexOf('-o');
      writeFileSync(args[outIdx + 1]!, 'fake-swift-plugin-dylib');
    }
    return '';
  };

  const run = desktopPackager(
    {
      root,
      out,
      target: 'mac',
      viewport: '800x600',
      app: {
        appId: 'com.example.pluginmac',
        name: 'PluginMac',
        window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
      },
      macPackage: {
        resources: [],
        signing: {
          identity: 'Developer ID Application: Acme (TEAM123)',
          hardenedRuntime: true,
          timestamp: true,
        },
      },
    },
    {
      platform: 'darwin',
      arch: 'arm64',
      env: {},
      toolchainDir: () => tc,
      repoCheckout: null,
      exec: exec as any,
    },
  );

  const result = await run(artifacts);
  assert.equal(result.mode, 'prebuilt');
  assert.ok(existsSync(join(result.output, 'Contents/Frameworks/libBakeAppModules.dylib')));
  assert.ok(calls.some((c) => c.cmd === 'xcrun' && c.args.includes('swiftc') && c.args.includes(join(slice, 'libWords.a'))));
  assert.ok(!existsSync(join(result.output, 'Contents/Frameworks/libWords.a')));
  assert.ok(!calls.some((c) => c.cmd === 'cargo'));
  // Nested plugin dylib is signed before the outer .app bundle.
  const signCalls = calls.filter((c) => c.cmd === 'codesign');
  assert.equal(signCalls.length, 2);
  assert.ok(signCalls[0]!.args.at(-1)?.endsWith(join('Contents', 'Frameworks', 'libBakeAppModules.dylib')));
  assert.ok(signCalls[1]!.args.at(-1)?.endsWith('PluginMac.app'));
});

test('desktopPackager compiles and signs a Windows Rust native module plugin on prebuilt host without --bakenative', async () => {
  const root = tempDir('bake-win-plugin-pkg-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-win32-x64');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'plugin-win-app', version: '1.0.0' }));
  mkdirSync(join(root, 'native/greeting'), { recursive: true });
  writeFileSync(
    join(root, 'native/greeting/Greeting.native.ts'),
    `import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';
export interface Greeting extends NativeModule { hello(name: string): string; }
export const Greeting = NativeModuleRegistry.getEnforcing<Greeting>('Greeting');
`,
  );
  writeFileSync(
    join(root, 'native/greeting/greeting.rs'),
    `use crate::greeting_spec::*;\nuse bake_runtime::modules::ModuleError;\n#[derive(Default)] pub struct GreetingModule;\nimpl GreetingSpec for GreetingModule { fn hello(&self, name: String) -> Result<String, ModuleError> { Ok(name) } }\n`,
  );
  const artifacts = writeFakeBundle(join(root, 'dist/windows'), { nativeModules: ['Greeting'] });

  const calls: { cmd: string; args: string[] }[] = [];
  let nsisScriptText = '';
  const exec = (cmd: string, args: string[]) => {
    calls.push({ cmd, args });
    if (cmd === 'cargo') {
      const targetIdx = args.indexOf('--target-dir');
      const rel = join(args[targetIdx + 1]!, 'release');
      mkdirSync(rel, { recursive: true });
      writeFileSync(join(rel, 'bake_app_modules.dll'), 'fake-win-plugin-dll');
    }
    if (cmd === 'makensis' || cmd.endsWith('makensis')) {
      const script = args.at(-1)!;
      if (args.includes('/VERSION')) return 'v3.10';
      nsisScriptText = readFileSync(script, 'utf8');
      const defines = readFileSync(join(script, '../defines.nsh'), 'utf8');
      const outFile = defines.match(/!define OUT_FILE "([^"]+)"/)?.[1];
      if (outFile) writeFileSync(outFile, 'fake-setup-exe');
    }
    return '';
  };

  const run = desktopPackager(
    {
      root,
      out,
      target: 'windows',
      viewport: '800x600',
      app: {
        appId: 'com.example.pluginwin',
        name: 'PluginWin',
        window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
      },
      windowsPackage: {
        resources: [],
        nsis: { mode: 'generated', installMode: 'currentUser' },
        signing: {
          certificateFile: 'cert.pfx',
          passwordEnv: 'BAKE_WIN_CERT_PASSWORD',
          timestampUrl: 'http://timestamp.digicert.com',
          digestAlgorithm: 'sha256',
        },
      },
    },
    {
      platform: 'win32',
      arch: 'x64',
      env: { BAKE_WIN_CERT_PASSWORD: 'secret', MAKENSIS: 'makensis' },
      toolchainDir: () => tc,
      repoCheckout: null,
      exec: exec as any,
    },
  );

  const result = await run(artifacts);
  assert.equal(result.mode, 'prebuilt');
  assert.ok(existsSync(join(result.output, 'bake_app_modules.dll')));
  // NSIS uninstaller includes bake_app_modules.dll so uninstall leaves no orphaned files.
  assert.match(nsisScriptText, /bake_app_modules\.dll/);
  // Cargo compiled only the lightweight plugin crate, not a GPUI host.
  const cargoCalls = calls.filter((c) => c.cmd === 'cargo');
  assert.equal(cargoCalls.length, 1);
  assert.ok(
    cargoCalls[0]!.args.some((a) => a.includes('plugin/crate/Cargo.toml') || a.includes('plugin\\crate\\Cargo.toml')),
  );
  // Plugin DLL, main exe, and NSIS setup installer are signed.
  const signCalls = calls.filter((c) => c.cmd === 'signtool');
  assert.equal(signCalls.length, 3);
  assert.ok(signCalls[0]!.args.at(-1)?.endsWith('bake_app_modules.dll'));
  assert.ok(signCalls[1]!.args.at(-1)?.endsWith('PluginWin.exe'));
  assert.ok(signCalls[2]!.args.at(-1)?.endsWith('PluginWin_1.0.0_x64-setup.exe'));
});

test('runDesktopCommand enables managedPlugins only when desktopPackager ran in prebuilt mode', async () => {
  const { runDesktopCommand } = await import('../cli/run-command.ts');
  const root = tempDir('bake-run-managed-plugins-');
  const appPath = join(root, 'dist/standalone/MyApp.app');
  mkdirSync(join(appPath, 'Contents/MacOS'), { recursive: true });
  writeFileSync(join(appPath, 'Contents/MacOS/MyApp'), 'bin');

  const seen: { managedPlugins?: boolean }[] = [];
  for (const standaloneMode of ['prebuilt', 'source'] as const) {
    await runDesktopCommand(
      {
        command: 'run',
        root,
        out: join(root, 'dist'),
        targets: ['mac'],
        styles: [],
        json: false,
        desktop: {
          app: {
            appId: 'com.example.myapp',
            name: 'MyApp',
            window: { startVisible: true, titleBar: 'system', showInTaskbar: true, alwaysOnTop: false },
          },
        },
      } as any,
      'mac',
      (async (input: any) => {
        seen.push({ managedPlugins: input.managedPlugins });
      }) as any,
      {
        platform: 'darwin',
        arch: 'arm64',
        packager: (() => async () => ({ output: appPath, mode: standaloneMode })) as any,
        build: (async () => ({ ok: true, standalone: appPath, standaloneMode })) as any,
      },
    );
  }
  assert.deepEqual(seen, [{ managedPlugins: true }, { managedPlugins: false }]);
});

test('desktopPackager ships each compiled .hbc without the .js it was compiled from, and keeps .js that has no .hbc', async () => {
  const root = tempDir('bake-win-hbc-only-');
  const out = join(root, 'dist');
  const tc = join(root, 'tc-win32-x64');
  writeFakeToolchain(tc, 'windows');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'receipts-app', version: '2.0.1' }));
  const bundleDir = join(root, 'dist/windows');
  const artifacts = writeFakeBundle(bundleDir);
  const chunks = join(bundleDir, 'chunks');
  mkdirSync(join(chunks, 'nested'), { recursive: true });
  for (const file of ['app-main-1234abcd', 'worker-hash_worker-03b3ba8e', 'nested/vendor-157920b5']) {
    writeFileSync(join(chunks, `${file}.hbc`), 'hbc');
    writeFileSync(join(chunks, `${file}.js`), 'js');
  }
  writeFileSync(join(chunks, 'plain-only.js'), 'js');
  writeFileSync(join(bundleDir, 'app.js'), 'js');
  const result = await desktopPackager(
    {
      root,
      out,
      target: 'windows',
      viewport: '800x600',
      app: { appId: 'com.example.receipts', name: 'Receipts' },
      skipSigning: true,
      skipInstaller: true,
    } as any,
    { platform: 'win32', arch: 'x64', env: {}, toolchainDir: () => tc, repoCheckout: null, exec: (() => '') as any },
  )({ ...artifacts, 'app.js': join(bundleDir, 'app.js'), chunks });
  const shipped = join(result.output, 'bundle');
  const list = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? list(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name],
    );
  assert.deepEqual(list(join(shipped, 'chunks')).sort(), [
    'app-main-1234abcd.hbc',
    'nested/vendor-157920b5.hbc',
    'plain-only.js',
    'worker-hash_worker-03b3ba8e.hbc',
  ]);
  assert.ok(existsSync(join(shipped, 'app.hbc')));
  assert.ok(!existsSync(join(shipped, 'app.js')));
});
