#!/usr/bin/env node
/**
 * Fingerprint-cached benchmark builder & physical-device installer.
 *
 * Computes deterministic SHA-256 fingerprints (`benchmarks/fingerprint.ts`) for each
 * benchmark arm's sources, native host, and target platform:
 *   - Build cache hit:  reuses the existing `.app` in `benchmarks/.cache/apps/ios/`
 *   - Build cache miss: builds the missing/stale artifact and updates `fingerprints.json`
 *   - Install cache hit: skips `devicectl install` when that exact fingerprint
 *                        is already installed on the connected phone
 *   - Install cache miss: installs onto the connected phone and records the fingerprint
 *
 * Called automatically by `tests/e2e/bench/services.ts` (`defineService`) before `e2e` tests run,
 * or standalone via `node benchmarks/prepare.ts [--target ios] [--rebuild]`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidArms, androidWorkspace, checkAndroidApks } from './android-arms.ts';
import {
  generateLarge20BakeOctane,
  generateLarge20BakeReact,
  generateLarge20Nitro,
  generateLarge20ReactNative,
} from './apps/large20/generate.ts';
import {
  CACHE_DIR,
  computeFingerprint,
  isBuildUpToDate,
  isInstallUpToDate,
  loadFingerprintCache,
  recordBuild,
  recordInstall,
  REPO,
  saveFingerprintCache,
} from './fingerprint.ts';
import { NITRO_VERSION } from './nitro-version.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const IOS_APPS_CACHE = resolve(CACHE_DIR, 'apps/ios');
const COIN_DATA = resolve(CACHE_DIR, 'coins.json');

function prepareCoinData() {
  if (!existsSync(COIN_DATA)) {
    mkdirSync(CACHE_DIR, { recursive: true });
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', [
      resolve(REPO, 'benchmarks/apps/coins.py'),
      COIN_DATA,
    ]);
  }
  // Expo Exact bench/crypto-list/data.sha256. All four arms must bundle the same input.
  const digest = createHash('sha256').update(readFileSync(COIN_DATA)).digest('hex');
  if (digest !== 'd583ce23274bb64785250caa204e860701886243df18161d9d57fbf993618033') {
    throw new Error(`CoinList fixture mismatch at ${COIN_DATA}. Remove it and rerun prepare.`);
  }
}

/** Returns bundle IDs currently installed on a connected physical iOS device. */
export function listInstalledIosBundles(udid) {
  const out = new Set();
  const tmpFile = join(tmpdir(), `bn-ios-apps-${process.pid}-${Date.now()}.json`);
  try {
    execFileSync('xcrun', ['devicectl', 'device', 'info', 'apps', '--device', udid, '--json-output', tmpFile], {
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 15000,
    });
    const parsed = JSON.parse(readFileSync(tmpFile, 'utf8'));
    for (const app of parsed?.result?.apps ?? []) {
      if (app?.bundleIdentifier) out.add(app.bundleIdentifier);
    }
  } catch {
    // If listing fails, treat as empty so installer ensures fresh install.
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {}
  }
  return out;
}

const BAKE_CLI = resolve(REPO, 'packages/cli/dist/bake.js');

function copyBundleRuntimeFiles(srcDir, destDir) {
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  for (const name of ['app.hbc', 'frame.baked', 'app.css', 'manifest.json', 'assets', 'fonts', 'chunks', 'frames']) {
    const src = resolve(srcDir, name);
    if (existsSync(src)) {
      cpSync(src, resolve(destDir, name), { recursive: true });
    }
  }
  if (!existsSync(resolve(destDir, 'app.hbc')) && existsSync(resolve(srcDir, 'app.js'))) {
    cpSync(resolve(srcDir, 'app.js'), resolve(destDir, 'app.js'));
  }
}

function buildBakeBundle(platform, projectRelDir, destDir, envOverrides = {}, extraCliArgs = []) {
  const projectDir = resolve(REPO, projectRelDir);
  execFileSync(process.execPath, [BAKE_CLI, 'build', '--target', platform, ...extraCliArgs], {
    cwd: projectDir,
    stdio: 'inherit',
    env: { ...process.env, ...envOverrides },
  });
  copyBundleRuntimeFiles(resolve(projectDir, 'dist', platform), destDir);
}

function ensureBakeCli() {
  if (!existsSync(BAKE_CLI)) {
    execFileSync(process.execPath, [process.env.npm_execpath, '--filter', '@bake-native/core', 'build'], {
      cwd: REPO,
      stdio: 'inherit',
    });
  }
}

function buildBakeNativeIosApp(destAppPath, teamId) {
  ensureBakeCli();
  const iosDir = resolve(REPO, 'benchmarks/ios-device');
  const assetsDir = resolve(iosDir, 'BenchAssets');
  const dd = resolve(CACHE_DIR, 'dd-bn-ios');

  // Stage BenchAssets from cached or prior built BenchAssets, then freshly build all benchmark bundles
  mkdirSync(assetsDir, { recursive: true });
  const priorAppAssets = resolve(destAppPath, 'BenchAssets');
  const fallbackAppAssets = '/tmp/dd_bn_bench_ios/Build/Products/Release-iphoneos/BakeBenchIOS.app/BenchAssets';
  if (existsSync(priorAppAssets)) {
    cpSync(priorAppAssets, assetsDir, { recursive: true, force: true });
  } else if (existsSync(fallbackAppAssets)) {
    cpSync(fallbackAppAssets, assetsDir, { recursive: true, force: true });
  }

  buildBakeBundle('ios', 'examples/norrow', resolve(assetsDir, 'octane-norrow'));
  buildBakeBundle('ios', 'examples/norrow/react', resolve(assetsDir, 'react-norrow'));
  buildBakeBundle('ios', 'benchmarks/apps/bake-native/coinlist-octane', resolve(assetsDir, 'octane-coinlist20hz'));
  buildBakeBundle('ios', 'benchmarks/apps/bake-native/coinlist-react', resolve(assetsDir, 'react-coinlist20hz'));

  const ballsEnv = { VITE_BAKE_VIEW_REF: '1', VITE_BAKE_BALLS_COUNT: '100' };
  buildBakeBundle('ios', 'examples/bouncing-balls', resolve(assetsDir, 'octane-balls-ref'), ballsEnv);
  buildBakeBundle('ios', 'examples/bouncing-balls/react', resolve(assetsDir, 'react-balls-ref'), ballsEnv);

  const large20OctaneDir = resolve(CACHE_DIR, 'large20/octane');
  const large20ReactDir = resolve(CACHE_DIR, 'large20/react');
  generateLarge20BakeOctane(large20OctaneDir, 20);
  generateLarge20BakeReact(large20ReactDir, 20);
  // resumable comes from each generated bake.config.ts (Octane waits for the first input, React wakes after the baked frame).
  buildBakeBundle('ios', large20OctaneDir, resolve(assetsDir, 'octane-large20-resumable'));
  buildBakeBundle('ios', large20ReactDir, resolve(assetsDir, 'react-large20-resumable'));

  execFileSync('xcodegen', ['generate'], { cwd: iosDir, stdio: 'inherit' });
  execFileSync(
    'xcodebuild',
    [
      '-project',
      'BakeBenchIOS.xcodeproj',
      '-scheme',
      'BakeBenchIOS',
      '-configuration',
      'Release',
      '-sdk',
      'iphoneos',
      '-destination',
      'generic/platform=iOS',
      '-derivedDataPath',
      dd,
      `DEVELOPMENT_TEAM=${teamId}`,
      '-allowProvisioningUpdates',
      'build',
    ],
    { cwd: iosDir, stdio: 'inherit' },
  );

  const builtApp = resolve(dd, 'Build/Products/Release-iphoneos/BakeBenchIOS.app');
  mkdirSync(dirname(destAppPath), { recursive: true });
  rmSync(destAppPath, { recursive: true, force: true });
  cpSync(builtApp, destAppPath, { recursive: true });
  // Keep repo directory clean (xcodegen & BenchAssets are gitignored, clean up staged copies)
  rmSync(assetsDir, { recursive: true, force: true });
  rmSync(resolve(iosDir, 'BakeBenchIOS.xcodeproj'), { recursive: true, force: true });
}

/**
 * Defines all iOS benchmark artifacts with their SHA-256 fingerprint inputs and build callbacks.
 */
function iosArtifactSpecs(teamId) {
  const bnFp = computeFingerprint({
    files: [
      COIN_DATA,
      'benchmarks/ios-device/App/App.swift',
      'benchmarks/ios-device/project.yml',
      'benchmarks/apps/large20/generate.ts',
      'native/rust/artifacts/BakeNativeRust.xcframework/ios-arm64/libbake_abi.a',
    ],
    dirs: [
      'native/uikit/Sources',
      'packages/core',
      'packages/octane',
      'packages/react',
      'benchmarks/apps/bake-native',
      'examples/norrow/src',
      'examples/norrow/react/src',
      'examples/bouncing-balls/src',
      'examples/bouncing-balls/react/src',
    ],
    extra: { platform: 'ios', arm: 'bakenative', teamId },
  });

  const rnFp = computeFingerprint({
    files: [
      COIN_DATA,
      'benchmarks/apps/react-native/App.tsx',
      'benchmarks/apps/react-native/NorrowScreen.tsx',
      'examples/bouncing-balls/src/motion.js',
      'examples/norrow/src/data.js',
    ],
    extra: { platform: 'ios', arm: 'react-native', teamId, firstInteractionTrace: true },
  });

  const nitroNorrowFp = computeFingerprint({
    files: ['benchmarks/apps/nitro/norrow.tsx', 'examples/norrow/src/data.js'],
    extra: { platform: 'ios', arm: 'nitro-norrow', nitroVersion: NITRO_VERSION, teamId, firstInteractionTrace: true },
  });

  const nitroLarge20Fp = computeFingerprint({
    files: ['benchmarks/apps/large20/generate.ts'],
    extra: { platform: 'ios', arm: 'nitro-large20', nitroVersion: NITRO_VERSION, teamId },
  });

  const rnLarge20Fp = computeFingerprint({
    files: ['benchmarks/apps/large20/generate.ts'],
    extra: { platform: 'ios', arm: 'rn-large20', teamId },
  });

  const nitroCoinFp = computeFingerprint({
    files: [COIN_DATA, 'benchmarks/apps/nitro/coinlist.tsx'],
    extra: { platform: 'ios', arm: 'nitro-coinlist20hz', nitroVersion: NITRO_VERSION, teamId },
  });

  const specs = [
    {
      armKey: 'ios:bakenative',
      bundleId: 'com.bakenative.bench',
      artifactPath: resolve(IOS_APPS_CACHE, 'BakeBenchIOS.app'),
      fingerprint: bnFp,
      workloads: ['A', 'B', 'C', 'C1', 'D', 'D1', 'E', 'E1'],
      build: (dest) => buildBakeNativeIosApp(dest, teamId),
    },
    {
      armKey: 'ios:react-native',
      bundleId: 'dev.agentdevice.repro.edgeswipe',
      artifactPath: resolve(IOS_APPS_CACHE, 'rn-bench.app'),
      fingerprint: rnFp,
      workloads: ['A', 'B', 'C', 'C1', 'D', 'D1'],
      build: (dest) => {
        const rnWork = existsSync(resolve(CACHE_DIR, 'rn')) ? resolve(CACHE_DIR, 'rn') : '/tmp/bench4/rn';
        if (!existsSync(resolve(rnWork, 'ios/agentdevicerepro.xcworkspace'))) {
          throw new Error(
            `React Native workspace not found at ${rnWork}. Run initial RN setup or pass BENCH_APPS_DIR.`,
          );
        }
        cpSync(COIN_DATA, resolve(rnWork, 'coins.json'));
        cpSync(resolve(REPO, 'benchmarks/apps/react-native/App.tsx'), resolve(rnWork, 'App.tsx'));
        cpSync(resolve(REPO, 'benchmarks/apps/react-native/NorrowScreen.tsx'), resolve(rnWork, 'NorrowScreen.tsx'));
        execFileSync(
          'xcodebuild',
          [
            '-workspace',
            'agentdevicerepro.xcworkspace',
            '-scheme',
            'agentdevicerepro',
            '-configuration',
            'Release',
            '-sdk',
            'iphoneos',
            '-destination',
            'generic/platform=iOS',
            '-derivedDataPath',
            resolve(rnWork, 'ios/build'),
            `DEVELOPMENT_TEAM=${teamId}`,
            '-allowProvisioningUpdates',
            'build',
          ],
          { cwd: resolve(rnWork, 'ios'), stdio: 'inherit' },
        );
        mkdirSync(dirname(dest), { recursive: true });
        rmSync(dest, { recursive: true, force: true });
        cpSync(resolve(rnWork, 'ios/build/Build/Products/Release-iphoneos/agentdevicerepro.app'), dest, {
          recursive: true,
        });
      },
    },
    {
      armKey: 'ios:nitro-norrow',
      bundleId: 'com.bakenative.bench.nitro.norrow',
      artifactPath: resolve(IOS_APPS_CACHE, 'nitro-norrow.app'),
      fingerprint: nitroNorrowFp,
      workloads: ['C', 'C1', 'D', 'D1'],
      build: (dest) => buildNitroIosVariant('norrow', 'com.bakenative.bench.nitro.norrow', dest, teamId),
    },
    {
      armKey: 'ios:nitro-large20',
      bundleId: 'com.bakenative.bench.nitro.large20',
      artifactPath: resolve(IOS_APPS_CACHE, 'nitro-large20.app'),
      fingerprint: nitroLarge20Fp,
      workloads: ['E', 'E1'],
      build: (dest) => buildNitroIosVariant('large20', 'com.bakenative.bench.nitro.large20', dest, teamId),
    },
    {
      armKey: 'ios:rn-large20',
      bundleId: 'com.bakenative.bench.rn.large20',
      artifactPath: resolve(IOS_APPS_CACHE, 'rn-large20.app'),
      fingerprint: rnLarge20Fp,
      workloads: ['E', 'E1'],
      build: (dest) => {
        const rnWork = existsSync(resolve(CACHE_DIR, 'rn')) ? resolve(CACHE_DIR, 'rn') : '/tmp/bench4/rn';
        if (!existsSync(resolve(rnWork, 'ios/agentdevicerepro.xcworkspace'))) {
          throw new Error(`React Native workspace not found at ${rnWork}.`);
        }
        try {
          generateLarge20ReactNative(rnWork, 20);
          execFileSync(
            'xcodebuild',
            [
              '-workspace',
              'agentdevicerepro.xcworkspace',
              '-scheme',
              'agentdevicerepro',
              '-configuration',
              'Release',
              '-sdk',
              'iphoneos',
              '-destination',
              'generic/platform=iOS',
              '-derivedDataPath',
              resolve(rnWork, 'ios/build-large20'),
              `DEVELOPMENT_TEAM=${teamId}`,
              'PRODUCT_BUNDLE_IDENTIFIER=com.bakenative.bench.rn.large20',
              '-allowProvisioningUpdates',
              'build',
            ],
            { cwd: resolve(rnWork, 'ios'), stdio: 'inherit' },
          );
          mkdirSync(dirname(dest), { recursive: true });
          rmSync(dest, { recursive: true, force: true });
          cpSync(resolve(rnWork, 'ios/build-large20/Build/Products/Release-iphoneos/agentdevicerepro.app'), dest, {
            recursive: true,
          });
        } finally {
          // Restore standard A/B/C/D App.tsx so rn-bench stays unaffected
          cpSync(resolve(REPO, 'benchmarks/apps/react-native/App.tsx'), resolve(rnWork, 'App.tsx'));
          rmSync(resolve(rnWork, 'large20'), { recursive: true, force: true });
        }
      },
    },
    {
      armKey: 'ios:nitro-coinlist20hz',
      bundleId: 'com.bakenative.bench.nitro.coinlist20hz',
      artifactPath: resolve(IOS_APPS_CACHE, 'nitro-coinlist20hz.app'),
      fingerprint: nitroCoinFp,
      workloads: ['A'],
      build: (dest) => buildNitroIosVariant('coinlist', 'com.bakenative.bench.nitro.coinlist20hz', dest, teamId),
    },
  ];

  const nitroBallsFp = computeFingerprint({
    files: ['examples/bouncing-balls/nitro/App.tsx', 'examples/bouncing-balls/src/motion.js'],
    extra: {
      platform: 'ios',
      arm: 'nitro-balls',
      nitroVersion: NITRO_VERSION,
      dynamicBallsCount: true,
      safeArea: true,
      teamId,
    },
  });
  specs.push({
    armKey: 'ios:nitro-balls',
    bundleId: 'com.bakenative.bench.nitro.balls',
    artifactPath: resolve(IOS_APPS_CACHE, 'nitro-balls.app'),
    fingerprint: nitroBallsFp,
    workloads: ['B'],
    build: (dest) => buildNitroIosVariant('balls', 'com.bakenative.bench.nitro.balls', dest, teamId),
  });
  return specs;
}

function buildNitroIosVariant(variant, bundleId, dest, teamId) {
  const nitroWork = existsSync(resolve(CACHE_DIR, 'nitro')) ? resolve(CACHE_DIR, 'nitro') : '/tmp/bench4/nitro';
  const nitroDD = resolve(CACHE_DIR, 'nitro-xcode');
  if (!existsSync(resolve(nitroWork, 'ios/NitroUI.xcodeproj'))) {
    throw new Error(`Nitro UI workspace not found at ${nitroWork}.`);
  }
  const renderer = resolve(nitroWork, 'node_modules/nitro-ui-renderer/package.json');
  const { version } = JSON.parse(readFileSync(renderer, 'utf8'));
  if (version !== NITRO_VERSION) {
    throw new Error(`Expected nitro-ui-renderer@${NITRO_VERSION}, found ${version} at ${renderer}`);
  }
  if (variant === 'norrow') {
    cpSync(resolve(REPO, 'benchmarks/apps/nitro/norrow.tsx'), resolve(nitroWork, 'src/App.tsx'));
  } else if (variant === 'large20') {
    generateLarge20Nitro(resolve(nitroWork, 'src'), 20);
  } else if (variant === 'coinlist') {
    cpSync(COIN_DATA, resolve(nitroWork, 'src/coins.json'));
    cpSync(resolve(REPO, 'benchmarks/apps/nitro/coinlist.tsx'), resolve(nitroWork, 'src/App.tsx'));
  } else if (variant === 'balls') {
    cpSync(resolve(REPO, 'examples/bouncing-balls/src/motion.js'), resolve(nitroWork, 'src/motion.js'));
    const raw = readFileSync(resolve(REPO, 'examples/bouncing-balls/nitro/App.tsx'), 'utf8');
    const src =
      `import { BenchChart } from 'app-benchchart';\n` +
      raw.replace('Array.from({ length: 100 }', 'Array.from({ length: Math.round(new BenchChart().lineColor) || 100 }');
    writeFileSync(resolve(nitroWork, 'src/App.tsx'), src, 'utf8');
  }
  execFileSync(
    'xcodebuild',
    [
      '-project',
      'ios/NitroUI.xcodeproj',
      '-scheme',
      'NitroUI',
      '-configuration',
      'Release',
      '-sdk',
      'iphoneos',
      '-destination',
      'generic/platform=iOS',
      '-derivedDataPath',
      nitroDD,
      `DEVELOPMENT_TEAM=${teamId}`,
      `PRODUCT_BUNDLE_IDENTIFIER=${bundleId}`,
      '-allowProvisioningUpdates',
      'build',
    ],
    { cwd: nitroWork, stdio: 'inherit' },
  );
  mkdirSync(dirname(dest), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  cpSync(resolve(nitroDD, 'Build/Products/Release-iphoneos/NitroUI.app'), dest, { recursive: true });
}

const titles = {
  A: 'A: 5,000-Coin Virtualized List (20 Hz Live Quotes + Scroll) A1: 4-way 20 Hz CoinList scroll benchmark',
  B: 'B: Bouncing Balls Scaling (Direct Ref) B1: 4-way Bouncing Balls ball-count sweep',
  C: 'C: Cold Start — Realistic Storefront App (Norrow) C1: Realistic Norrow storefront app cold start (5 interleaved launches)',
  D: 'D: First Interaction — Early Tap Capture & Replay (Norrow) D1: First tap at 0/16/50/100/200ms after first content + warm second tap',
  E: 'E: 20-Screen Large App — Resumable QRL vs Static Hermes vs Fabric E1: 20-screen heavy catalog app cold start & first interaction',
};

function selectedWorkloads(grep) {
  const keys = Object.keys(titles);
  if (!grep) return keys;
  const pattern = new RegExp(grep, 'i');
  const matched = keys.filter((key) => pattern.test(titles[key]));
  return matched.length ? matched : keys;
}

// Build our arms from this checkout. The prepared Android project supplies
// the same telemetry host used by the reference APKs, not the engine sources.
export function prepareAndroidApps({ grep = '', rebuild = false } = {}) {
  const selected = selectedWorkloads(grep).filter((w) => w === 'A' || w === 'B' || w === 'C' || w === 'D' || w === 'E');
  if (!selected.length) return;
  const arms = selected.flatMap((section) => androidArms(section));
  const workspace = androidWorkspace();
  const gradleProject = workspace && resolve(workspace, 'bn-android');
  if (process.env.BENCH_ANDROID_APKS || !gradleProject || !existsSync(resolve(gradleProject, 'settings.gradle.kts'))) {
    if (rebuild)
      throw new Error('Android --rebuild requires the prepared Gradle workspace in BENCH_ANDROID_WORKSPACE.');
    checkAndroidApks(arms);
    return;
  }
  checkAndroidApks(arms.filter((arm) => !arm.isBakeNative));

  const modules = [
    ...(selected.some((workload) => workload === 'A' || workload === 'B') ? ['octane', 'react'] : []),
    ...(selected.some((workload) => workload === 'C' || workload === 'D') ? ['norrow-octane', 'norrow-react'] : []),
    ...(selected.includes('E') ? ['large20-octane', 'large20-react'] : []),
  ];
  const ballCounts = [
    ...new Set([
      100,
      200,
      300,
      500,
      1000,
      ...(process.env.BENCH_BALL_COUNTS ?? '')
        .split(',')
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0),
    ]),
  ];
  if (modules.includes('octane')) prepareCoinData();
  const native = resolve(REPO, 'native/android');
  const cache = loadFingerprintCache();
  const fingerprint = computeFingerprint({
    files: [
      ...(modules.includes('octane') ? [COIN_DATA] : []),
      'benchmarks/prepare.ts',
      'pnpm-lock.yaml',
      'native/rust/Cargo.lock',
      ...['settings.gradle.kts', 'build.gradle.kts', 'gradle.properties'].map((file) => resolve(gradleProject, file)),
    ],
    dirs: [
      'benchmarks/apps/bake-native',
      'examples/bouncing-balls/src',
      'examples/bouncing-balls/react/src',
      'examples/norrow/src',
      'examples/norrow/react/src',
      'benchmarks/apps/large20',
      'packages/core',
      'packages/octane',
      'packages/react',
      'native/jsi',
      'packages/cli/native/intl',
      'native/rust/crates',
      'native/android/bakenative/src',
      resolve(gradleProject, 'shared-src'),
      ...modules.map((module) => resolve(gradleProject, module)),
    ],
    extra: { platform: 'android', ballCounts, modules },
  });
  const bakeArms = [...new Map(arms.filter((arm) => arm.isBakeNative).map((arm) => [arm.bundleId, arm])).values()];
  if (
    !rebuild &&
    bakeArms.every((arm) => isBuildUpToDate(cache, `android:${arm.bundleId}`, fingerprint, arm.apkPath))
  ) {
    console.log('[bench:prepare] reuse Android Bake Native release APKs');
    return;
  }

  ensureBakeCli();
  const bundles = resolve(CACHE_DIR, 'android-bundles');
  for (const module of modules) {
    const out = resolve(bundles, module);
    rmSync(out, { recursive: true, force: true });
    const isReact = module.endsWith('react');
    if (module.startsWith('norrow-')) {
      buildBakeBundle('android', isReact ? 'examples/norrow/react' : 'examples/norrow', resolve(out, 'norrow'));
    } else if (module.startsWith('large20-')) {
      const genDir = resolve(CACHE_DIR, isReact ? 'large20-bake-react' : 'large20-bake-octane');
      if (isReact) generateLarge20BakeReact(genDir);
      else generateLarge20BakeOctane(genDir);
      execFileSync(
        process.execPath,
        [BAKE_CLI, 'build', '--target', 'android'],
        { cwd: genDir, stdio: 'inherit', env: { ...process.env } },
      );
      copyBundleRuntimeFiles(resolve(genDir, 'dist/android'), resolve(out, 'large20'));
    } else {
      buildBakeBundle('android', `benchmarks/apps/bake-native/coinlist-${module}`, resolve(out, 'coinlist'));
      buildBakeBundle(
        'android',
        isReact ? 'examples/bouncing-balls/react' : 'examples/bouncing-balls',
        resolve(out, 'balls'),
        { VITE_BAKE_VIEW_REF: '1', VITE_BAKE_BALLS_COUNT: '100' },
      );
    }
  }

  const gitBash =
    process.platform === 'win32' && process.env.ProgramFiles
      ? resolve(process.env.ProgramFiles, 'Git/bin/bash.exe')
      : '';
  let androidNdkRoot = process.env.ANDROID_NDK_ROOT || process.env.ANDROID_NDK_HOME || '';
  if (!androidNdkRoot) {
    const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
    const ndkParent = sdk ? resolve(sdk, 'ndk') : '';
    if (ndkParent && existsSync(ndkParent)) {
      const versions = readdirSync(ndkParent).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (versions.length) androidNdkRoot = resolve(ndkParent, versions[versions.length - 1]);
    }
  }
  execFileSync(gitBash && existsSync(gitBash) ? gitBash : 'sh', [resolve(native, 'bakenative/build-rust.sh')], {
    cwd: REPO,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...(androidNdkRoot ? { ANDROID_NDK_ROOT: androidNdkRoot } : {}),
      BAKE_HERMES_ARTIFACTS: process.env.BAKE_HERMES_ARTIFACTS || resolve(REPO, 'native/hermes/artifacts'),
      BAKE_ANDROID_ABIS: 'arm64-v8a',
    },
  });

  // Rebind the existing test host to the current engine and bundles without
  // editing that workspace's build files or relying on its absolute paths.
  const init = resolve(CACHE_DIR, 'android-benchmark.init.gradle');
  const literal = (path) => JSON.stringify(path.replaceAll('\\', '/'));
  writeFileSync(
    init,
    `settingsEvaluated { settings ->
    settings.project(':bakenative').projectDir = new File(${literal(resolve(native, 'bakenative'))})
  }
  gradle.projectsEvaluated {
    gradle.rootProject.subprojects.findAll { it.name in [${modules.map(literal).join(', ')}] }.each { project ->
      project.android.sourceSets.getByName('main').assets.setSrcDirs([new File(${literal(bundles)}, project.name)])
    }
  }
  `,
  );
  const java = process.env.JAVA_HOME
    ? resolve(process.env.JAVA_HOME, process.platform === 'win32' ? 'bin/java.exe' : 'bin/java')
    : 'java';
  execFileSync(
    java,
    [
      '-classpath',
      resolve(native, 'gradle/wrapper/gradle-wrapper.jar'),
      'org.gradle.wrapper.GradleWrapperMain',
      '-I',
      init,
      '--no-configuration-cache',
      '--console=plain',
      ...modules.map((module) => `:${module}:assembleRelease`),
    ],
    { cwd: gradleProject, stdio: 'inherit' },
  );

  const rebuilt = selected.flatMap((section) => androidArms(section)).filter((arm) => arm.isBakeNative);
  checkAndroidApks(rebuilt);
  for (const arm of rebuilt) {
    recordBuild(cache, `android:${arm.bundleId}`, { fingerprint, artifactPath: arm.apkPath, bundleId: arm.bundleId });
  }
  saveFingerprintCache(cache);
}

/**
 * Ensures every required benchmark binary is built (reusing SHA-256 fingerprint cache)
 * and installed on the connected physical device (skipping reinstall when fingerprint matches).
 */
export async function prepareIosDevice({
  udid,
  teamId = process.env.DEVELOPMENT_TEAM || '',
  grep = process.env.BENCH_GREP || '',
  rebuild = process.env.BENCH_REBUILD === '1',
  skipInstall = process.env.BENCH_SKIP_INSTALL === '1',
  log = console.log,
}) {
  const cache = loadFingerprintCache();
  const workloads = selectedWorkloads(grep);
  prepareCoinData();
  const specs = iosArtifactSpecs(teamId).filter((s) => s.workloads.some((w) => workloads.includes(w)));
  const installedSet = skipInstall ? new Set() : listInstalledIosBundles(udid);
  const summary = [];

  for (const spec of specs) {
    const shortFp = spec.fingerprint.slice(0, 8);
    let buildStatus = 'reused';
    if (rebuild || !isBuildUpToDate(cache, spec.armKey, spec.fingerprint, spec.artifactPath)) {
      log(`[bench:prepare] building ${spec.armKey} (fp ${shortFp})...`);
      spec.build(spec.artifactPath);
      recordBuild(cache, spec.armKey, {
        fingerprint: spec.fingerprint,
        artifactPath: spec.artifactPath,
        bundleId: spec.bundleId,
      });
      buildStatus = 'built';
    } else {
      log(`[bench:prepare] reuse build ${spec.armKey} (fp ${shortFp})`);
    }

    let installStatus = 'skipped';
    if (!skipInstall) {
      if (!rebuild && isInstallUpToDate(cache, udid, spec.bundleId, spec.fingerprint, installedSet)) {
        installStatus = 'reused';
        log(`[bench:prepare] reuse install ${spec.bundleId} on ${udid} (fp ${shortFp})`);
      } else {
        log(`[bench:prepare] installing ${spec.bundleId} -> ${udid}...`);
        execFileSync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', udid, spec.artifactPath], {
          stdio: 'inherit',
        });
        recordInstall(cache, udid, spec.bundleId, spec.fingerprint);
        installedSet.add(spec.bundleId);
        installStatus = 'installed';
      }
    }

    summary.push({
      armKey: spec.armKey,
      bundleId: spec.bundleId,
      fingerprint: shortFp,
      buildStatus,
      installStatus,
    });
  }

  saveFingerprintCache(cache);
  return summary;
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  const args = process.argv.slice(2);
  const rebuild = args.includes('--rebuild');
  const skipInstall = args.includes('--skip-install');
  const grepIdx = args.indexOf('--grep');
  const grep = grepIdx >= 0 ? args[grepIdx + 1] : '';
  const udid = process.env.BENCH_IOS_DEVICE || '';
  if (!skipInstall && !udid) {
    throw new Error('Set BENCH_IOS_DEVICE to the target iOS device UDID (or pass --skip-install).');
  }
  const summary = await prepareIosDevice({ udid, grep, rebuild, skipInstall });
  console.log(JSON.stringify(summary, null, 2));
}
