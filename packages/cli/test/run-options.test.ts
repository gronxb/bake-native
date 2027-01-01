import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import {
  defaultRunViewport,
  normalizeRunTarget,
  resolveRunTarget,
  validateRunOptions,
} from '../src/run-options.ts';
import { mimeType, resolveStaticFile, startWebPreviewServer } from '../src/web-preview.ts';
import {
  desktopLaunchSpec,
  resolveDesktopExecutable,
  runDesktopCommand,
  runWebCommand,
} from '../cli/run-command.ts';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));

function tempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('normalizeRunTarget and resolveRunTarget accept all 5 targets plus macos alias', () => {
  assert.equal(normalizeRunTarget('macos'), 'mac');
  assert.equal(normalizeRunTarget('mac'), 'mac');
  assert.equal(normalizeRunTarget('windows'), 'windows');
  assert.equal(normalizeRunTarget('web'), 'web');
  assert.equal(normalizeRunTarget('ios'), 'ios');
  assert.equal(normalizeRunTarget('android'), 'android');
  assert.equal(normalizeRunTarget(undefined), undefined);

  assert.equal(resolveRunTarget({ platform: 'macos' }), 'mac');
  assert.equal(resolveRunTarget({ target: 'web' }), 'web');
  assert.throws(() => resolveRunTarget({}), /Choose a platform/);
  assert.throws(() => resolveRunTarget({ platform: 'mac', target: 'macos' }), /platform once/);
});

test('validateRunOptions rejects cross-platform and conflicting flags fail-closed', () => {
  assert.doesNotThrow(() => validateRunOptions('web', { port: 3000 }));
  assert.doesNotThrow(() => validateRunOptions('web', { port: 0 }));
  assert.doesNotThrow(() => validateRunOptions('mac', { host: '/tmp/App.app' }));
  assert.doesNotThrow(() => validateRunOptions('windows', { bakenative: '/tmp/bn', release: true }));
  assert.doesNotThrow(() => validateRunOptions('ios', { device: true, team: 'ABC123' }));
  assert.doesNotThrow(() => validateRunOptions('android', { emulator: 'Pixel_8' }));

  assert.doesNotThrow(() => validateRunOptions('mac', { openDevtools: false, devtoolsPort: 9100 }));
  assert.doesNotThrow(() => validateRunOptions('ios', { devtoolsServer: false }));
  // Opting out is a no-op on one-shot runs, so a script can pass it to every run.
  assert.doesNotThrow(() => validateRunOptions('mac', { openDevtools: false, release: true }));
  assert.doesNotThrow(() => validateRunOptions('ios', { devtoolsServer: false, session: 's1' }));
  assert.throws(() => validateRunOptions('mac', { openDevtools: true, release: true }), /--open-devtools.*--release/);
  assert.throws(() => validateRunOptions('web', { devtoolsPort: 9100, noDev: true }), /--devtools-port.*--no-dev/);
  assert.throws(() => validateRunOptions('android', { devtoolsServer: true, session: 's1' }), /--devtools.*--session/);

  assert.throws(() => validateRunOptions('web', { bakenative: '/tmp/bn' }), /--bakenative/);
  assert.throws(() => validateRunOptions('web', { hermesc: '/bin/hermesc' }), /--hermesc/);
  assert.throws(() => validateRunOptions('web', { hermescFlags: '-O' }), /--hermesc-flags/);
  assert.throws(() => validateRunOptions('web', { device: true }), /--device/);
  assert.throws(() => validateRunOptions('web', { host: '/tmp/host' }), /--host/);

  assert.throws(() => validateRunOptions('mac', { port: 5180 }), /--port/);
  assert.throws(() => validateRunOptions('mac', { device: true }), /--device/);
  assert.throws(() => validateRunOptions('mac', { session: 's1' }), /--session/);
  assert.throws(() => validateRunOptions('mac', { host: '/tmp/App.app', release: true }), /--host with --release/);

  assert.throws(() => validateRunOptions('ios', { port: 5180 }), /--port/);
  assert.throws(() => validateRunOptions('ios', { host: '/tmp/App.app' }), /--host/);
  assert.throws(() => validateRunOptions('ios', { emulator: 'Pixel' }), /--emulator/);
  assert.throws(() => validateRunOptions('ios', { team: 'TEAM' }), /--team requires/);
  assert.throws(() => validateRunOptions('android', { team: 'TEAM' }), /--team applies only to iOS/);
  assert.throws(() => validateRunOptions('android', { simulator: 'iPhone' }), /--simulator/);
});

test('defaultRunViewport follows mobile and desktop/web defaults', () => {
  assert.equal(defaultRunViewport('ios'), '393x852');
  assert.equal(defaultRunViewport('android'), '393x852');
  assert.equal(defaultRunViewport('mac'), '800x600');
  assert.equal(defaultRunViewport('windows'), '800x600');
  assert.equal(defaultRunViewport('web'), '800x600');
});

test('web preview resolves static files safely, serves release builds, and blocks path traversal', async () => {
  const dir = tempDir('bake-web-preview-');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<!doctype html><h1>Release</h1>');
  writeFileSync(join(dir, 'assets/app.js'), 'console.log("ok");');

  assert.equal(mimeType('index.html'), 'text/html; charset=utf-8');
  assert.equal(mimeType('assets/app.js'), 'text/javascript; charset=utf-8');
  assert.equal(mimeType('data.unknown'), 'application/octet-stream');

  assert.equal(resolveStaticFile(dir, '/'), join(dir, 'index.html'));
  assert.equal(resolveStaticFile(dir, '/assets/app.js'), join(dir, 'assets/app.js'));
  assert.equal(resolveStaticFile(dir, '/dashboard/settings'), join(dir, 'index.html'));
  assert.equal(resolveStaticFile(dir, '/assets/missing.js'), null);
  assert.equal(resolveStaticFile(dir, '/../package.json'), null);
  assert.equal(resolveStaticFile(dir, '/%2e%2e/package.json'), null);

  const server = await startWebPreviewServer({ dir, port: 0 });
  onTestFinished(() => server.close());

  const home = await fetch(server.url);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type') ?? '', /text\/html/);
  assert.equal(await home.text(), '<!doctype html><h1>Release</h1>');

  const script = await fetch(`${server.url}assets/app.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type') ?? '', /text\/javascript/);

  const missing = await fetch(`${server.url}assets/nope.js`);
  assert.equal(missing.status, 404);

  const methodNotAllowed = await fetch(server.url, { method: 'POST' });
  assert.equal(methodNotAllowed.status, 405);
});

test('runWebCommand delegates HMR dev mode and serves production output in release mode', async () => {
  const root = tempDir('bake-run-web-');
  const out = join(root, 'dist');
  mkdirSync(join(out, 'web'), { recursive: true });
  writeFileSync(join(out, 'web/index.html'), '<h1>Built Web</h1>');

  let devCalledWith: unknown;
  await runWebCommand(
    {
      command: 'run',
      root,
      out,
      targets: ['web'],
      release: false,
      noDev: false,
      port: 4321,
      json: false,
      styles: [],
      strictAot: true,
      openDevtools: false,
      devtoolsPort: 9100,
    } as any,
    (async (input: unknown) => {
      devCalledWith = input;
    }) as any,
  );
  assert.deepEqual(devCalledWith, {
    root,
    port: 4321,
    open: true,
    json: false,
    strictAot: true,
    styles: [],
    devtoolsServer: undefined,
    openDevtools: false,
    devtoolsPort: 9100,
  });

  const controller = new AbortController();
  let built = false;
  let openedUrl: string | undefined;
  await runWebCommand(
    {
      command: 'run',
      root,
      out,
      targets: ['web'],
      release: true,
      noDev: false,
      port: 0,
      json: false,
      styles: [],
      strictAot: true,
    } as any,
    (async () => {
      assert.fail('release mode must not start HMR dev server');
    }) as any,
    {
      build: (async () => {
        built = true;
        return { ok: true } as any;
      }) as any,
      open(url) {
        openedUrl = url;
        controller.abort();
      },
      signal: controller.signal,
    },
  );
  assert.equal(built, true);
  assert.match(openedUrl ?? '', /^http:\/\/localhost:\d+\/$/);
});

test('resolveDesktopExecutable and desktopLaunchSpec resolve macOS .app and Windows exe cleanly', () => {
  const root = tempDir('bake-desktop-exec-');

  const appBundle = join(root, 'DemoApp.app');
  mkdirSync(join(appBundle, 'Contents/MacOS'), { recursive: true });
  writeFileSync(
    join(appBundle, 'Contents/Info.plist'),
    '<plist><dict><key>CFBundleExecutable</key><string>CustomBin</string></dict></plist>',
  );
  const macExe = resolveDesktopExecutable('mac', appBundle);
  assert.equal(macExe, join(appBundle, 'Contents/MacOS/CustomBin'));
  assert.deepEqual(desktopLaunchSpec('mac', appBundle, macExe), {
    cmd: 'open',
    args: ['-n', appBundle],
    cwd: root,
  });

  const winStage = join(root, 'windows-out');
  mkdirSync(winStage, { recursive: true });
  mkdirSync(join(root, 'windows'), { recursive: true });
  writeFileSync(join(root, 'windows/Cargo.toml'), '[package]\nname = "demo"\n[[bin]]\nname = "DemoWin"\n');
  writeFileSync(join(winStage, 'uninstall.exe'), '');
  writeFileSync(join(winStage, 'DemoWin.exe'), '');
  const winExe = resolveDesktopExecutable('windows', winStage, root);
  assert.equal(winExe, join(winStage, 'DemoWin.exe'));
  assert.deepEqual(desktopLaunchSpec('windows', winStage, winExe), {
    cmd: winExe,
    args: [],
    cwd: winStage,
  });
});

test('Windows launch never substitutes a helper for an invalid or missing packaged executable', () => {
  const stage = tempDir('bake-win-missing-exe-');
  writeFileSync(join(stage, 'AHelper.exe'), '');
  const shell = join(stage, 'Shell.json');
  writeFileSync(shell, JSON.stringify({ executable: 'B3Code.exe' }));
  assert.throws(() => resolveDesktopExecutable('windows', stage), /not found at .*B3Code\.exe/);
  writeFileSync(shell, JSON.stringify({ executable: '../outside.exe' }));
  assert.throws(() => resolveDesktopExecutable('windows', stage), /Invalid Windows executable/);
});

test('runDesktopCommand builds debug host for HMR dev and release host for one-shot launch', async () => {
  const root = tempDir('bake-run-desktop-');
  const out = join(root, 'dist');
  mkdirSync(join(root, 'macos'), { recursive: true });
  writeFileSync(join(root, 'macos/Cargo.toml'), '[package]\nname = "demo"\n[[bin]]\nname = "Demo"\n');
  const appBundle = join(out, 'standalone/Demo.app');
  mkdirSync(join(appBundle, 'Contents/MacOS'), { recursive: true });
  writeFileSync(
    join(appBundle, 'Contents/Info.plist'),
    '<plist><dict><key>CFBundleExecutable</key><string>Demo</string></dict></plist>',
  );

  // Dev mode (default): builds debug host (`release: false`, `skipInstaller: true`) and hands it to HMR dev runner.
  let packagerInput: any;
  let devInput: any;
  await runDesktopCommand(
    {
      command: 'run',
      root,
      out,
      targets: ['mac'],
      release: false,
      noDev: false,
      json: true,
      styles: [],
      strictAot: true,
      viewport: '800x600',
      openDevtools: false,
      desktop: { app: { appId: 'com.example.demo' } },
    } as any,
    'mac',
    (async (input: unknown) => {
      devInput = input;
    }) as any,
    {
      platform: 'darwin',
      packager: ((input: unknown) => {
        packagerInput = input;
        return async () => ({ output: appBundle });
      }) as any,
      build: (async () => ({ ok: true, standalone: appBundle }) as any) as any,
    },
  );
  assert.equal(packagerInput.release, false);
  assert.equal(packagerInput.skipInstaller, true);
  assert.equal(devInput.target, 'mac');
  assert.equal(devInput.host, appBundle);
  assert.equal(devInput.openDevtools, false);

  // Release mode: builds release host (`release: true`), launches once, and never starts HMR dev.
  let launched: [string, string, string] | undefined;
  await runDesktopCommand(
    {
      command: 'run',
      root,
      out,
      targets: ['mac'],
      release: true,
      noDev: false,
      json: true,
      styles: [],
      strictAot: true,
      viewport: '800x600',
      desktop: { app: { appId: 'com.example.demo' } },
    } as any,
    'mac',
    (async () => {
      assert.fail('release mode must not start HMR dev');
    }) as any,
    {
      platform: 'darwin',
      packager: ((input: unknown) => {
        packagerInput = input;
        return async () => ({ output: appBundle });
      }) as any,
      build: (async () => ({ ok: true, standalone: appBundle }) as any) as any,
      launch(target, output, exe) {
        launched = [target, output, exe];
      },
    },
  );
  assert.equal(packagerInput.release, true);
  assert.equal(packagerInput.skipInstaller, true);
  assert.deepEqual(launched, ['mac', appBundle, join(appBundle, 'Contents/MacOS/Demo')]);

  // Windows dev mode: hands the resolved .exe path to HMR dev runner.
  mkdirSync(join(root, 'windows'), { recursive: true });
  writeFileSync(join(root, 'windows/Cargo.toml'), '[package]\nname = "demo"\n[[bin]]\nname = "native-host"\n');
  const winDir = join(out, 'standalone/windows');
  mkdirSync(winDir, { recursive: true });
  writeFileSync(join(winDir, 'AHelper.exe'), '');
  writeFileSync(join(winDir, 'B3Code Studio.exe'), '');
  writeFileSync(join(winDir, 'Shell.json'), JSON.stringify({ executable: 'B3Code Studio.exe' }));
  devInput = undefined;
  await runDesktopCommand(
    {
      command: 'run',
      root,
      out,
      targets: ['windows'],
      release: false,
      noDev: false,
      json: true,
      styles: [],
      strictAot: true,
      viewport: '800x600',
      desktop: { app: { appId: 'com.example.demo', name: 'B3Code Studio' } },
    } as any,
    'windows',
    (async (input: unknown) => {
      devInput = input;
    }) as any,
    {
      platform: 'win32',
      arch: 'x64',
      packager: ((input: unknown) => {
        packagerInput = input;
        return async () => ({ output: winDir });
      }) as any,
      build: (async () => ({ ok: true, standalone: winDir }) as any) as any,
    },
  );
  assert.equal(packagerInput.release, false);
  assert.equal(devInput.target, 'windows');
  assert.equal(devInput.host, join(winDir, 'B3Code Studio.exe'));
});

test('bake run CLI validates desktop and web targets and macos alias before building', () => {
  const root = tempDir('bake-run-cli-');
  writeFileSync(
    join(root, 'bake.config.ts'),
    "export default { targets: ['web', 'mac', 'windows'], app: { appId: 'com.example.demo' } };",
  );
  const cases = [
    ['run', /Choose a platform/],
    ['run web --bakenative /tmp/bn', /--bakenative/],
    ['run macos --port 5180', /--port/],
    ['run mac --host /tmp/App.app --release', /--host with --release/],
    ['run windows --device', /--device/],
    ['run macos -t mac', /platform once/],
    // bake run takes bake dev's DevTools flags: these parse, then fail on the unrelated --port.
    ['run macos --no-open-devtools --devtools-port 9100 --no-devtools --port 5180', /--port only applies/],
    ['run windows --open-devtools --devtools --port 5180', /--port only applies/],
    ['run mac --open-devtools --release', /--open-devtools only applies .*--release/],
    ['run web --devtools --no-dev', /--devtools only applies .*--no-dev/],
    ['run macos', process.platform === 'darwin' ? /Prebuilt macOS desktop host|bakenative-app|Missing the standalone GPUI host/ : /runs on macOS/],
    ['run windows', process.platform === 'win32' ? /Prebuilt Windows desktop host|bakenative-app|Missing the standalone GPUI host/ : /runs on Windows/],
  ] as const;
  for (const [args, pattern] of cases) {
    const result = spawnSync(process.execPath, [bake, ...args.split(' '), '--root', root, '--json'], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 2, `${args}: ${result.stderr}`);
    assert.match(result.stderr, pattern, `${args}: ${result.stderr}`);
    assert.equal(result.stdout, '');
  }
  assert.equal(existsSync(join(root, 'dist')), false);
}, 30_000);

test('desktop dev forwards the configured title bar and leaves an existing host alone when omitted', async () => {
  const { resolveDevOptions, runDevInput } = await import('../cli/dev.ts');
  for (const titleBar of [undefined, 'system', 'hidden', 'overlay']) {
    const root = tempDir('bake-dev-titlebar-');
    const app = { appId: 'com.example.receipts', desktop: { window: { titleBar } } };
    writeFileSync(
      join(root, 'bake.config.ts'),
      'export default ' + JSON.stringify({ targets: ['mac', 'windows'], app }),
    );
    for (const target of ['mac', 'windows'] as const) {
      const opts = await resolveDevOptions(runDevInput({ root, targets: [target], json: false }));
      assert.equal(opts.desktopTitleBar, titleBar);
    }
  }
});

test('bake run hands its DevTools flags to the dev runner, which resolves them as bake dev does', async () => {
  const { resolveDevOptions, runDevInput } = await import('../cli/dev.ts');
  const root = tempDir('bake-run-devtools-');
  writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['web', 'mac'] };");
  const base = { root, targets: ['mac'] as const, json: false };

  const quiet = await resolveDevOptions(runDevInput({ ...base, openDevtools: false, devtoolsPort: 9100 }));
  assert.equal(quiet.devtoolsEnabled, true);
  assert.equal(quiet.openDevtools, false);
  assert.equal(quiet.devtoolsPort, 9100);
  assert.equal(quiet.devtoolsPortExplicit, true);

  const off = await resolveDevOptions(runDevInput({ ...base, devtoolsServer: false }));
  assert.equal(off.devtoolsEnabled, false);
  assert.equal(off.openDevtools, false);

  // Calibration: without flags the defaults still open DevTools on 8097.
  const defaults = await resolveDevOptions(runDevInput(base));
  assert.equal(defaults.openDevtools, true);
  assert.equal(defaults.devtoolsPort, 8097);
  assert.equal(defaults.devtoolsPortExplicit, false);
});
