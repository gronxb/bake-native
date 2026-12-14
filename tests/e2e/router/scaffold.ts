#!/usr/bin/env node
// Scaffolded router regression E2E: scaffolds real React and Octane `--template router` apps
// via `create-bake-app`, builds them for web, Android, and/or iOS, and verifies native header,
// native back button, native bottom tab bar visibility, tab switching, and non-blank rendering.
//
// Usage:
//   node tests/e2e/router/scaffold.ts --targets web
//   E2E_ANDROID_SERIAL=emulator-5554 node tests/e2e/router/scaffold.ts --targets android --renderers react
//   E2E_IOS_DEVICE=<udid> node tests/e2e/router/scaffold.ts --targets ios --renderers react
//   ROUTER_SCAFFOLD_SKIP_BUILD=1 ... (reuse already scaffolded/built apps in tests/e2e/.out/)
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { agentDeviceCommand } from '../agent-device-runner.ts';
import {
  assertAnimatedTransition,
  assertBrandLogoColored,
  assertHeaderAnimatesWithPage,
  assertNonBlankBody,
  findAndroidClickableNode,
  findAndroidTextNode,
  inspectAndroidRouterState,
  inspectIosRouterState,
  parseAndroidUiDump,
  parseIosSnapshot,
  rectCenter,
  type AndroidUiNode,
  type IosSnapshotNode,
} from './scaffold-checks.ts';

type Renderer = 'react' | 'octane';
type Target = 'web' | 'android' | 'ios';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const outRoot = join(repo, 'tests/e2e/.out');
const createBin = join(repo, 'packages/create-bake-app/dist/bin.js');

function parseArgs(argv: string[]) {
  let targets: Target[] = ['web'];
  let renderers: Renderer[] = ['react', 'octane'];
  let skipBuild = process.env.ROUTER_SCAFFOLD_SKIP_BUILD === '1';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--targets' && argv[i + 1]) {
      targets = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean) as Target[];
    } else if (arg === '--renderers' && argv[i + 1]) {
      renderers = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean) as Renderer[];
    } else if (arg === '--skip-build') {
      skipBuild = true;
    }
  }
  return { targets, renderers, skipBuild };
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env) {
  const res = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')} in ${cwd}`);
  }
}

function withCargoPath(): NodeJS.ProcessEnv {
  const cargoBin = join(homedir(), '.cargo/bin');
  const pathVal = process.env.PATH ?? '';
  return {
    ...process.env,
    PATH: pathVal.includes(cargoBin) ? pathVal : `${cargoBin}:${pathVal}`,
  };
}

function appName(renderer: Renderer) {
  return `router-scaffold-${renderer}`;
}

function appTitle(renderer: Renderer) {
  return renderer === 'react' ? 'Router Scaffold React' : 'Router Scaffold Octane';
}

function appId(renderer: Renderer) {
  return `com.example.routerscaffold${renderer}`;
}

function swiftName(renderer: Renderer) {
  return renderer === 'react' ? 'RouterScaffoldReact' : 'RouterScaffoldOctane';
}

function scaffoldApp(renderer: Renderer, targets: Target[], skipBuild: boolean): string {
  const name = appName(renderer);
  const dir = join(outRoot, `${name}-${targets.join('-')}`);
  if (skipBuild && existsSync(join(dir, 'package.json'))) {
    console.log(`reuse ${dir}`);
    return dir;
  }
  mkdirSync(outRoot, { recursive: true });
  rmSync(dir, { recursive: true, force: true });
  run(
    process.execPath,
    [
      createBin,
      name,
      '--dir',
      dir,
      '--renderer',
      renderer,
      '--template',
      'router',
      '--targets',
      targets.join(','),
      '--bakenative',
      repo,
    ],
    outRoot,
  );
  run('pnpm', ['install', '--prefer-offline'], dir);
  return dir;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

function startStaticServer(rootDir: string): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0];
      const filePath = join(rootDir, reqPath === '/' ? 'index.html' : reqPath);
      if (existsSync(filePath)) {
        const ext = extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
        res.end(readFileSync(filePath));
        return;
      }
      const fallback = join(rootDir, 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(readFileSync(fallback));
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Failed to bind static server'));
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

async function verifyWeb(renderer: Renderer, dir: string, skipBuild: boolean) {
  const distDir = join(dir, 'dist/web');
  if (!skipBuild || !existsSync(join(distDir, 'index.html'))) {
    run('pnpm', ['run', 'build:web'], dir, withCargoPath());
  }
  const server = await startStaticServer(distDir);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 402, height: 874 } });
    await page.goto(server.url, { waitUntil: 'networkidle' });

    // 1. First screen: Header ("Home"), TabBar ("Home" selected, "Inbox", "Settings"), Home content.
    await page.getByText('Hello World', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    assert.ok(await page.locator('header').getByText('Home', { exact: true }).isVisible(), 'web Home header visible');
    const tablist = page.getByRole('tablist');
    assert.ok(await tablist.isVisible(), 'web TabBar visible on first screen');
    assert.equal(await tablist.getByRole('tab', { name: 'Home' }).getAttribute('aria-selected'), 'true');
    assert.ok(await tablist.getByRole('tab', { name: 'Inbox' }).isVisible());
    assert.ok(await tablist.getByRole('tab', { name: 'Settings' }).isVisible());
    assertNonBlankBody(PNG.sync.read(await page.screenshot()), `web/${renderer} Home`);

    // 2. Tap "Go About": second screen visible, Header ("About"), TabBar hidden.
    await page.getByRole('button', { name: 'Go About' }).click();
    await page.getByText('This app was built with BakeNative.', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await page.getByText(appTitle(renderer), { exact: true }).isVisible());
    assert.ok(await page.locator('header').getByText('About', { exact: true }).isVisible(), 'web About header visible');
    assert.equal(await page.getByText('Hello World', { exact: true }).isVisible(), false, 'Home hidden on About');
    assert.equal(await tablist.count(), 0, 'web TabBar hidden on About');
    assertNonBlankBody(PNG.sync.read(await page.screenshot()), `web/${renderer} About`);

    // 3. Back returns to Home with TabBar restored.
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByText('Hello World', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await tablist.isVisible(), 'web TabBar visible after returning Home');
    assert.equal(await tablist.getByRole('tab', { name: 'Home' }).getAttribute('aria-selected'), 'true');
    assertNonBlankBody(PNG.sync.read(await page.screenshot()), `web/${renderer} Home after back`);

    // 4. Inbox -> Read -> Message (TabBar hidden) -> Inbox -> Settings.
    await tablist.getByRole('tab', { name: 'Inbox' }).click();
    await page.getByRole('button', { name: 'Read' }).waitFor({ state: 'visible' });
    assert.ok(await page.locator('header').getByText('Inbox', { exact: true }).isVisible());
    assert.equal(await tablist.getByRole('tab', { name: 'Inbox' }).getAttribute('aria-selected'), 'true');

    await page.getByRole('button', { name: 'Read' }).click();
    await page.getByText('Welcome to BakeNative', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await page.locator('header').getByText('Message', { exact: true }).isVisible());
    assert.equal(await tablist.count(), 0, 'web TabBar hidden on Message');

    await page.getByRole('button', { name: 'Inbox' }).click();
    await page.getByRole('button', { name: 'Read' }).waitFor({ state: 'visible' });
    assert.ok(await tablist.isVisible(), 'web TabBar restored on Inbox');

    await tablist.getByRole('tab', { name: 'Settings' }).click();
    await page.getByText('Choose a tab to resume where you left off.', { exact: true }).waitFor({ state: 'visible' });
    assert.ok(await page.locator('header').getByText('Settings', { exact: true }).isVisible());
    assert.equal(await tablist.getByRole('tab', { name: 'Settings' }).getAttribute('aria-selected'), 'true');
    console.log(`PASS web/${renderer}`);
  } finally {
    await browser.close();
    await server.close();
  }
}

function resolveAndroidSerial(): string {
  if (process.env.E2E_ANDROID_SERIAL?.trim()) return process.env.E2E_ANDROID_SERIAL.trim();
  const out = execFileSync('adb', ['devices'], { encoding: 'utf8' });
  const devices = out
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((parts) => parts.length >= 2 && parts[1] === 'device')
    .map((parts) => parts[0]);
  if (devices.length === 0) throw new Error('No Android device/emulator connected; set E2E_ANDROID_SERIAL');
  return devices[0];
}

function adb(serial: string, args: string[]): string {
  return execFileSync('adb', ['-s', serial, ...args], { encoding: 'utf8', timeout: 60000 });
}

function adbScreencap(serial: string): PNG {
  const buf = execFileSync('adb', ['-s', serial, 'exec-out', 'screencap', '-p'], { timeout: 30000 });
  return PNG.sync.read(buf);
}

/**
 * Records a short Android `screenrecord` window around `trigger()` and extracts raw PNG frames via
 * `ffmpeg` so `assertAnimatedTransition` can verify intermediate animation frames exist (catching
 * 0ms Fragment transition snaps after tab detach/re-attach).
 */
async function recordAndroidTransitionFrames(
  serial: string,
  tag: string,
  trigger: () => void,
): Promise<PNG[]> {
  const remotePath = `/sdcard/bake-e2e-${tag}.mp4`;
  const workDir = join(tmpdir(), `bake-e2e-frames-${tag}-${process.pid}-${Date.now()}`);
  mkdirSync(workDir, { recursive: true });
  const localMp4 = join(workDir, 'clip.mp4');
  const rec = spawn('adb', ['-s', serial, 'shell', 'screenrecord', '--time-limit', '3', remotePath], {
    stdio: 'ignore',
  });
  try {
    await new Promise((r) => setTimeout(r, 400));
    trigger();
    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        rec.kill();
        done();
      }, 5500);
      rec.once('close', () => {
        clearTimeout(timer);
        done();
      });
    });
    await new Promise((r) => setTimeout(r, 200));
    adb(serial, ['pull', remotePath, localMp4]);
    const ff = spawnSync(
      'ffmpeg',
      ['-y', '-i', localMp4, '-vf', 'fps=30,scale=270:-1', join(workDir, 'f-%03d.png')],
      { stdio: 'pipe' },
    );
    if (ff.error || ff.status !== 0) {
      const detail = ff.error
        ? `${ff.error.message} (ensure ffmpeg is installed on PATH)`
        : ff.stderr?.toString('utf8') ?? '';
      throw new Error(`ffmpeg frame extraction failed for ${tag}: ${detail}`);
    }
    return readdirSync(workDir)
      .filter((f) => f.endsWith('.png'))
      .sort()
      .map((f) => PNG.sync.read(readFileSync(join(workDir, f))));
  } finally {
    if (rec.exitCode === null && !rec.killed) {
      rec.kill();
    }
    rmSync(workDir, { recursive: true, force: true });
    try {
      adb(serial, ['shell', 'rm', '-f', remotePath]);
    } catch {
      // Best-effort cleanup on device.
    }
  }
}

function dumpAndroid(serial: string): AndroidUiNode[] {
  adb(serial, ['shell', 'uiautomator', 'dump', '/sdcard/bake-scaffold-ui.xml']);
  const xml = adb(serial, ['shell', 'cat', '/sdcard/bake-scaffold-ui.xml']);
  return parseAndroidUiDump(xml);
}

async function waitForAndroid(
  serial: string,
  predicate: (nodes: AndroidUiNode[]) => boolean,
  desc: string,
  timeoutMs = 15000,
): Promise<AndroidUiNode[]> {
  const deadline = Date.now() + timeoutMs;
  let last: AndroidUiNode[] = [];
  while (Date.now() < deadline) {
    try {
      last = dumpAndroid(serial);
      if (predicate(last)) return last;
    } catch {
      // UIAutomator can briefly fail while an activity is transitioning.
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  const texts = last
    .map((n) => n.text || n.contentDesc)
    .filter(Boolean)
    .slice(0, 20);
  throw new Error(`Timed out waiting for Android state "${desc}". Visible labels: ${JSON.stringify(texts)}`);
}

async function verifyAndroid(renderer: Renderer, dir: string, skipBuild: boolean) {
  const serial = resolveAndroidSerial();
  const abi = adb(serial, ['shell', 'getprop', 'ro.product.cpu.abi']).trim() || 'arm64-v8a';
  const apk = join(dir, 'dist/standalone/android/app-debug.apk');
  if (!skipBuild || !existsSync(apk)) {
    run('pnpm', ['run', 'build:android'], dir, { ...withCargoPath(), BAKE_ANDROID_ABIS: abi });
  }
  const pkg = appId(renderer);
  adb(serial, ['install', '-r', apk]);
  adb(serial, ['shell', 'am', 'force-stop', pkg]);
  adb(serial, ['shell', 'am', 'start', '-n', `${pkg}/.MainActivity`]);

  // 1. First screen: native Header ("Home", no back button) + native TabBar + non-blank Home body.
  const homeNodes = await waitForAndroid(
    serial,
    (nodes) =>
      Boolean(findAndroidTextNode(nodes, 'Hello World')) && Boolean(findAndroidClickableNode(nodes, 'Go About')),
    `android/${renderer} Home`,
    25000,
  );
  const homeShot = adbScreencap(serial);
  const homeState = inspectAndroidRouterState(homeNodes, homeShot.height);
  assert.equal(homeState.headerTitle, 'Home', 'Android first screen header title must be Home');
  assert.equal(homeState.backButton, null, 'Android first screen must NOT show a header back button');
  assert.equal(homeState.tabBarVisible, true, 'Android first screen must show native bottom tab bar');
  assert.equal(homeState.selectedTab, 'Home', 'Android Home tab must be selected');
  assert.deepEqual(
    homeState.tabs.map((t) => t.contentDesc),
    ['Home', 'Inbox', 'Settings'],
  );
  assertNonBlankBody(homeShot, `android/${renderer} Home`);
  const brandLabel = findAndroidTextNode(homeNodes, 'BakeNative');
  assert.ok(brandLabel?.bounds, 'Android Home must expose BakeNative brand label');
  assertBrandLogoColored(homeShot, brandLabel.bounds, `android/${renderer} Home`);

  // 1b. Switch away from Home tab (`display: none` detaches the tab slot) and back BEFORE the
  // first push so any regression where `isLaidOut` stays false and skips Fragment transitions is caught.
  const preInboxTab = homeState.tabs.find((t) => t.contentDesc === 'Inbox')!;
  const preHomeTab = homeState.tabs.find((t) => t.contentDesc === 'Home')!;
  const preInboxCenter = rectCenter(preInboxTab.bounds!);
  const preHomeCenter = rectCenter(preHomeTab.bounds!);
  adb(serial, ['shell', 'input', 'tap', String(preInboxCenter.x), String(preInboxCenter.y)]);
  await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidClickableNode(nodes, 'Read')),
    `android/${renderer} pre-push Inbox tab switch`,
  );
  adb(serial, ['shell', 'input', 'tap', String(preHomeCenter.x), String(preHomeCenter.y)]);
  const homeAfterTabReturn = await waitForAndroid(
    serial,
    (nodes) =>
      Boolean(findAndroidTextNode(nodes, 'Hello World')) && Boolean(findAndroidClickableNode(nodes, 'Go About')),
    `android/${renderer} Home after Inbox round-trip`,
  );

  // 2. Tap "Go About": verify animated transition frames + second screen visible + non-blank +
  // Header ("About") WITH back button + TabBar HIDDEN.
  const goAbout = findAndroidClickableNode(homeAfterTabReturn, 'Go About')!;
  const goCenter = rectCenter(goAbout.bounds!);
  const pushFrames = await recordAndroidTransitionFrames(serial, `push-${renderer}`, () => {
    adb(serial, ['shell', 'input', 'tap', String(goCenter.x), String(goCenter.y)]);
  });
  assert.ok(pushFrames.length >= 2, 'Android push recording must capture before/after frames');
  assertAnimatedTransition(
    pushFrames[0],
    pushFrames[pushFrames.length - 1],
    pushFrames,
    `android/${renderer} Home->About push after tab switch`,
  );
  assertHeaderAnimatesWithPage(
    pushFrames[0],
    pushFrames[pushFrames.length - 1],
    pushFrames,
    `android/${renderer} Home->About header push after tab switch`,
  );

  await waitForAndroid(
    serial,
    (nodes) =>
      Boolean(findAndroidTextNode(nodes, 'This app was built with BakeNative.')) &&
      !findAndroidTextNode(nodes, 'Hello World'),
    `android/${renderer} About`,
  );
  await new Promise((r) => setTimeout(r, 200));
  const aboutNodes = dumpAndroid(serial);
  const aboutShot = adbScreencap(serial);
  const aboutState = inspectAndroidRouterState(aboutNodes, aboutShot.height);
  assert.equal(aboutState.headerTitle, 'About', 'Android About header title must be About');
  assert.ok(aboutState.backButton, 'Android About header must show a native back button');
  assert.equal(aboutState.tabBarVisible, false, 'Android native bottom tab bar must be hidden on About');
  assert.ok(findAndroidTextNode(aboutNodes, appTitle(renderer)), 'Android About must display route param title');
  assertNonBlankBody(aboutShot, `android/${renderer} About`);

  // 3. Tap native header back button -> verify animated pop transition + returns to Home with TabBar restored.
  const backCenter = rectCenter(aboutState.backButton!.bounds!);
  const popFrames = await recordAndroidTransitionFrames(serial, `pop-${renderer}`, () => {
    adb(serial, ['shell', 'input', 'tap', String(backCenter.x), String(backCenter.y)]);
  });
  assert.ok(popFrames.length >= 2, 'Android pop recording must capture before/after frames');
  assertAnimatedTransition(
    popFrames[0],
    popFrames[popFrames.length - 1],
    popFrames,
    `android/${renderer} About->Home pop after tab switch`,
  );
  assertHeaderAnimatesWithPage(
    popFrames[0],
    popFrames[popFrames.length - 1],
    popFrames,
    `android/${renderer} About->Home header pop after tab switch`,
  );
  await waitForAndroid(
    serial,
    (nodes) =>
      Boolean(findAndroidTextNode(nodes, 'Hello World')) &&
      !findAndroidTextNode(nodes, 'This app was built with BakeNative.'),
    `android/${renderer} Home after native header back`,
  );
  await new Promise((r) => setTimeout(r, 200));
  const backHomeNodes = dumpAndroid(serial);
  const backHomeShot = adbScreencap(serial);
  const backHomeState = inspectAndroidRouterState(backHomeNodes, backHomeShot.height);
  assert.equal(backHomeState.headerTitle, 'Home', 'Android header title returns to Home');
  assert.equal(backHomeState.backButton, null, 'Android Home header must hide back button after pop');
  assert.equal(backHomeState.tabBarVisible, true, 'Android native bottom tab bar must reappear on Home');
  assert.equal(backHomeState.selectedTab, 'Home');
  assertNonBlankBody(backHomeShot, `android/${renderer} Home after back`);

  // 4. Inbox -> Read -> Message (header back + TabBar hidden) -> native header back -> Inbox -> Settings.
  const inboxTab = backHomeState.tabs.find((t) => t.contentDesc === 'Inbox')!;
  const inboxCenter = rectCenter(inboxTab.bounds!);
  adb(serial, ['shell', 'input', 'tap', String(inboxCenter.x), String(inboxCenter.y)]);
  const inboxNodes = await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidClickableNode(nodes, 'Read')),
    `android/${renderer} Inbox`,
  );
  const inboxState = inspectAndroidRouterState(inboxNodes, backHomeShot.height);
  assert.equal(inboxState.headerTitle, 'Inbox');
  assert.equal(inboxState.backButton, null);
  assert.equal(inboxState.tabBarVisible, true);
  assert.equal(inboxState.selectedTab, 'Inbox');

  const readBtn = findAndroidClickableNode(inboxNodes, 'Read')!;
  const readCenter = rectCenter(readBtn.bounds!);
  adb(serial, ['shell', 'input', 'tap', String(readCenter.x), String(readCenter.y)]);
  await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidTextNode(nodes, 'Welcome to BakeNative')),
    `android/${renderer} Message`,
  );
  await new Promise((r) => setTimeout(r, 500));
  const msgNodes = dumpAndroid(serial);
  const msgShot = adbScreencap(serial);
  const msgState = inspectAndroidRouterState(msgNodes, msgShot.height);
  assert.equal(msgState.headerTitle, 'Message');
  assert.ok(msgState.backButton, 'Android Message header must show a native back button');
  assert.equal(msgState.tabBarVisible, false, 'Android native bottom tab bar must be hidden on Message');
  assertNonBlankBody(msgShot, `android/${renderer} Message`);

  const msgBackCenter = rectCenter(msgState.backButton!.bounds!);
  adb(serial, ['shell', 'input', 'tap', String(msgBackCenter.x), String(msgBackCenter.y)]);
  const inboxAfterBack = await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidClickableNode(nodes, 'Read')) && !findAndroidTextNode(nodes, 'Welcome to BakeNative'),
    `android/${renderer} Inbox after back`,
  );
  const inboxAfterBackState = inspectAndroidRouterState(inboxAfterBack, msgShot.height);
  assert.equal(inboxAfterBackState.tabBarVisible, true, 'Android native bottom tab bar must reappear on Inbox');

  const settingsTab = inboxAfterBackState.tabs.find((t) => t.contentDesc === 'Settings')!;
  const settingsCenter = rectCenter(settingsTab.bounds!);
  adb(serial, ['shell', 'input', 'tap', String(settingsCenter.x), String(settingsCenter.y)]);
  const settingsNodes = await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidTextNode(nodes, 'Choose a tab to resume where you left off.')),
    `android/${renderer} Settings`,
  );
  const settingsState = inspectAndroidRouterState(settingsNodes, msgShot.height);
  assert.equal(settingsState.headerTitle, 'Settings');
  assert.equal(settingsState.backButton, null);
  assert.equal(settingsState.tabBarVisible, true);
  assert.equal(settingsState.selectedTab, 'Settings');

  // 5. Android hardware Back on a secondary tab root returns to the initial tab (React Navigation parity).
  adb(serial, ['shell', 'input', 'keyevent', '4']);
  const homeFromSettings = await waitForAndroid(
    serial,
    (nodes) => Boolean(findAndroidTextNode(nodes, 'Hello World')),
    `android/${renderer} Home after system back from Settings`,
  );
  const homeFromSettingsState = inspectAndroidRouterState(homeFromSettings, msgShot.height);
  assert.equal(homeFromSettingsState.headerTitle, 'Home');
  assert.equal(homeFromSettingsState.backButton, null);
  assert.equal(homeFromSettingsState.tabBarVisible, true);
  assert.equal(homeFromSettingsState.selectedTab, 'Home');

  console.log(`PASS android/${renderer} (${serial})`);
}

async function verifyIos(renderer: Renderer, dir: string, skipBuild: boolean) {
  const udid = process.env.E2E_IOS_DEVICE?.trim();
  const cloudSession = process.env.E2E_IOS_CLOUD_SESSIONS?.split(',')[0]?.trim();
  if (!udid && !cloudSession) {
    throw new Error('Set E2E_IOS_DEVICE=<booted-sim-udid> or E2E_IOS_CLOUD_SESSIONS=<session> for iOS scaffold E2E');
  }

  const appPath = join(dir, 'dist/standalone/ios-simulator', `${swiftName(renderer)}.app`);
  if (!skipBuild || !existsSync(appPath)) {
    run('pnpm', ['run', 'build:ios'], dir, withCargoPath());
  }

  const bundleId = appId(renderer);
  const session = cloudSession || `router-scaffold-${renderer}-${process.pid}`;
  const stateDir = cloudSession ? null : join(homedir(), `.agent-device-router-scaffold-${process.pid}`);
  if (stateDir) mkdirSync(stateDir, { recursive: true, mode: 0o700 });

  const [cmd, ...lead] = agentDeviceCommand();
  const baseArgs = cloudSession
    ? ['--session', session]
    : ['--state-dir', stateDir!, '--session', session, '--platform', 'ios', '--udid', udid!];
  const adEnv = { ...process.env, PATH: `/usr/bin:/bin:/opt/homebrew/bin:${process.env.PATH ?? ''}` };

  const ad = (args: string[]): string => {
    const res = spawnSync(cmd, [...lead, ...baseArgs, ...args], {
      encoding: 'utf8',
      timeout: 90000,
      env: adEnv,
    });
    if (res.status !== 0) {
      throw new Error(`agent-device ${args.join(' ')} failed:\n${res.stdout}\n${res.stderr}`);
    }
    return res.stdout;
  };

  const snap = (): IosSnapshotNode[] => parseIosSnapshot(ad(['snapshot', '--json']));

  const tapIosNode = (node: IosSnapshotNode) => {
    if (node.ref) {
      const refArg = node.ref.startsWith('@') ? node.ref : `@${node.ref}`;
      ad(['click', refArg]);
    } else if (node.rect) {
      const c = rectCenter(node.rect);
      ad(['press', String(c.x), String(c.y)]);
    } else {
      ad(['find', 'label', node.label, 'click']);
    }
  };

  const shot = (name: string): PNG => {
    const file = join(outRoot, `router-scaffold-ios-${renderer}-${name}.png`);
    if (udid) {
      execFileSync('xcrun', ['simctl', 'io', udid, 'screenshot', file], { stdio: 'ignore' });
    } else {
      ad(['screenshot', file]);
    }
    return PNG.sync.read(readFileSync(file));
  };

  const waitForIos = async (
    predicate: (nodes: IosSnapshotNode[]) => boolean,
    desc: string,
    timeoutMs = 15000,
  ): Promise<IosSnapshotNode[]> => {
    const deadline = Date.now() + timeoutMs;
    let last: IosSnapshotNode[] = [];
    while (Date.now() < deadline) {
      last = snap();
      if (predicate(last)) return last;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error(
      `Timed out waiting for iOS state "${desc}". Nodes: ${JSON.stringify(last.map((n) => `${n.type}:${n.label}`))}`,
    );
  };

  try {
    if (udid) {
      execFileSync('xcrun', ['simctl', 'install', udid, appPath], { stdio: 'inherit' });
      spawnSync('xcrun', ['simctl', 'terminate', udid, bundleId], { stdio: 'ignore' });
    } else {
      ad(['install', bundleId, appPath]);
    }
    ad(['open', bundleId]);

    // 1. First screen: native UINavigationBar ("Home", no back button) + native UITabBar + non-blank body.
    const homeNodes = await waitForIos(
      (nodes) => nodes.some((n) => n.label === 'Hello World') && nodes.some((n) => n.label === 'Go About'),
      `ios/${renderer} Home`,
      20000,
    );
    const homeState = inspectIosRouterState(homeNodes);
    assert.equal(homeState.headerTitle, 'Home', 'iOS first screen navigation bar must be Home');
    assert.equal(homeState.backButton, null, 'iOS first screen must NOT show a back button');
    assert.equal(homeState.tabBarVisible, true, 'iOS first screen must show native bottom tab bar');
    assert.equal(homeState.selectedTab, 'Home', 'iOS Home tab must be selected');
    assert.deepEqual(
      homeState.tabs.map((t) => t.label),
      ['Home', 'Inbox', 'Settings'],
    );
    assertNonBlankBody(shot('home'), `ios/${renderer} Home`);

    // 2. Tap "Go About": second screen visible + non-blank + Header ("About") WITH back button + TabBar HIDDEN.
    ad(['find', 'text', 'Go About', 'click']);
    await waitForIos(
      (nodes) =>
        nodes.some((n) => n.label === 'This app was built with BakeNative.') &&
        !nodes.some((n) => n.label === 'Hello World'),
      `ios/${renderer} About`,
    );
    await new Promise((r) => setTimeout(r, 500));
    const aboutNodes = snap();
    const aboutState = inspectIosRouterState(aboutNodes);
    assert.equal(aboutState.headerTitle, 'About', 'iOS About header title must be About');
    assert.ok(aboutState.backButton, 'iOS About header must show native back button');
    assert.equal(aboutState.tabBarVisible, false, 'iOS native bottom tab bar must be hidden on About');
    assert.ok(aboutNodes.some((n) => n.label === appTitle(renderer)));
    assertNonBlankBody(shot('about'), `ios/${renderer} About`);

    // 3. Tap native header back button -> returns to Home with TabBar restored and no back button.
    tapIosNode(aboutState.backButton!);
    await waitForIos(
      (nodes) =>
        nodes.some((n) => n.label === 'Hello World') &&
        !nodes.some((n) => n.label === 'This app was built with BakeNative.'),
      `ios/${renderer} Home after native header back`,
    );
    await new Promise((r) => setTimeout(r, 500));
    const backHomeNodes = snap();
    const backHomeState = inspectIosRouterState(backHomeNodes);
    assert.equal(backHomeState.headerTitle, 'Home');
    assert.equal(backHomeState.backButton, null, 'iOS Home must hide back button after popping About');
    assert.equal(backHomeState.tabBarVisible, true, 'iOS native bottom tab bar must reappear on Home');
    assert.equal(backHomeState.selectedTab, 'Home');
    assertNonBlankBody(shot('home-after-back'), `ios/${renderer} Home after back`);

    // 4. Inbox -> Read -> Message (TabBar hidden + back button) -> native back -> Settings.
    const inboxTab = backHomeState.tabs.find((t) => t.label === 'Inbox')!;
    tapIosNode(inboxTab);
    const inboxNodes = await waitForIos((nodes) => nodes.some((n) => n.label === 'Read'), `ios/${renderer} Inbox`);
    const inboxState = inspectIosRouterState(inboxNodes);
    assert.equal(inboxState.headerTitle, 'Inbox');
    assert.equal(inboxState.backButton, null);
    assert.equal(inboxState.tabBarVisible, true);
    assert.ok(inboxState.selectedTabs.includes('Inbox'), `expected Inbox tab selected, got ${inboxState.selectedTabs}`);

    ad(['find', 'text', 'Read', 'click']);
    await waitForIos((nodes) => nodes.some((n) => n.label === 'Welcome to BakeNative'), `ios/${renderer} Message`);
    await new Promise((r) => setTimeout(r, 500));
    const msgNodes = snap();
    const msgState = inspectIosRouterState(msgNodes);
    assert.equal(msgState.headerTitle, 'Message');
    assert.ok(msgState.backButton, 'iOS Message header must show native back button');
    assert.equal(msgState.tabBarVisible, false, 'iOS native bottom tab bar must be hidden on Message');
    assertNonBlankBody(shot('message'), `ios/${renderer} Message`);

    tapIosNode(msgState.backButton!);
    await waitForIos(
      (nodes) => nodes.some((n) => n.label === 'Read') && !nodes.some((n) => n.label === 'Welcome to BakeNative'),
      `ios/${renderer} Inbox after back`,
    );
    await new Promise((r) => setTimeout(r, 500));
    const inboxAfterBack = snap();
    const inboxAfterBackState = inspectIosRouterState(inboxAfterBack);
    assert.equal(inboxAfterBackState.tabBarVisible, true, 'iOS native bottom tab bar must reappear on Inbox');

    const settingsTab = inboxAfterBackState.tabs.find((t) => t.label === 'Settings')!;
    tapIosNode(settingsTab);
    const settingsNodes = await waitForIos(
      (nodes) => nodes.some((n) => n.label === 'Choose a tab to resume where you left off.'),
      `ios/${renderer} Settings`,
    );
    const settingsState = inspectIosRouterState(settingsNodes);
    assert.equal(settingsState.headerTitle, 'Settings');
    assert.equal(settingsState.backButton, null);
    assert.equal(settingsState.tabBarVisible, true);
    assert.ok(
      settingsState.selectedTabs.includes('Settings'),
      `expected Settings tab selected, got ${settingsState.selectedTabs}`,
    );

    console.log(`PASS ios/${renderer}`);
  } finally {
    if (!cloudSession && stateDir) {
      spawnSync(cmd, [...lead, ...baseArgs, 'close'], { stdio: 'ignore', env: adEnv });
      spawnSync(cmd, [...lead, 'daemon', 'stop', '--state-dir', stateDir], { stdio: 'ignore', env: adEnv });
      rmSync(stateDir, { recursive: true, force: true });
    }
  }
}

async function main() {
  const { targets, renderers, skipBuild } = parseArgs(process.argv.slice(2));
  for (const renderer of renderers) {
    const dir = scaffoldApp(renderer, targets, skipBuild);
    if (targets.includes('web')) await verifyWeb(renderer, dir, skipBuild);
    if (targets.includes('android')) await verifyAndroid(renderer, dir, skipBuild);
    if (targets.includes('ios')) await verifyIos(renderer, dir, skipBuild);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
