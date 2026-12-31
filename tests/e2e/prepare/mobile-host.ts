// The app under test of the ios and android targets is the Brownfield host, and its own build
// scripts make it (they bundle the catalog themselves). This plans those commands as their
// READMEs give them; nothing of the builds is reimplemented here.
//   ios      examples/ios-brownfield/build-octane.sh (the catalog's bundles and the linked native
//            modules), tools/build-rust-apple.sh (BakeNativeRust.xcframework, which the app's
//            BakeNativeKit package links; cargo rebuilds only what changed), xcodegen generate
//            (project.yml is the source of truth: the project lists the module sources the
//            first step generated), then xcodebuild (Debug, or E2E_IOS_CONFIGURATION:
//            ../ios-configuration.ts) into tests/e2e/.out/ios-build
//            Hermes is not built here: Package.swift reads native/hermes/artifacts (pnpm hermes,
//            or a link to another checkout's artifacts).
//   android  node examples/android-brownfield/make.ts --e2e --no-run (bundles, bake native link,
//            libbakenative.so, the release APK)
import type { PlatformPath } from 'node:path';
import { iosAppPath, iosBuildArguments, iosConfiguration } from '../ios-configuration.ts';
import type { Job } from './run.ts';

export type MobilePlatform = 'ios' | 'android';

export interface MobileContext {
  repo: string;
  node: string;
  path: PlatformPath;
  hostOs: string;
  env: Record<string, string | undefined>;
}

export interface MobileOptions {
  skipHost: boolean;
  skipBundles: boolean;
  /** `--only`, as the catalog bundle names it selects. */
  onlyBundles: string[];
  abis?: string;
}

export interface MobileHostPlan {
  kind: 'mobile';
  platform: MobilePlatform;
  steps: Job[];
  /** What the steps leave to install: a path, or the directory whose one `suffix` file it is. */
  artifact?: { path: string; suffix?: string };
}

/**
 * The simulator xcodebuild builds for: the one in E2E_IOS_DEVICE, as the README builds it, or any
 * (the app is then installed on leased sessions, E2E_IOS_CLOUD_SESSIONS, or by hand).
 */
export function iosDestination(env: Record<string, string | undefined>): string {
  const udid = env.E2E_IOS_DEVICE?.trim();
  if (!udid || udid.includes(',') || env.E2E_IOS_CLOUD_SESSIONS?.trim()) return 'generic/platform=iOS Simulator';
  return `platform=iOS Simulator,id=${udid}`;
}

function iosPlan(options: MobileOptions, ctx: MobileContext): { plan: MobileHostPlan; problems: string[] } {
  const { repo, path } = ctx;
  const project = path.join(repo, 'examples', 'ios-brownfield');
  const derived = path.join(repo, 'tests', 'e2e', '.out', 'ios-build');
  const configuration = iosConfiguration(ctx.env);
  const problems: string[] = [];
  if (ctx.hostOs !== 'darwin')
    problems.push(`ios: the Brownfield host builds on macOS only (xcodebuild; this machine is ${ctx.hostOs})`);
  if (options.onlyBundles.length)
    problems.push(
      'ios: --only is not supported: build-octane.sh always builds every catalog bundle (--skip-bundles reuses the ones in examples/ios-brownfield/App)',
    );
  const steps: Job[] = [];
  if (!options.skipBundles)
    steps.push({ id: 'build-octane.sh', command: 'sh', args: [path.join(project, 'build-octane.sh')], cwd: repo });
  if (!options.skipHost) {
    steps.push({
      id: 'build-rust-apple.sh',
      command: 'sh',
      args: [path.join(repo, 'tools', 'build-rust-apple.sh')],
      cwd: repo,
    });
    steps.push({ id: 'xcodegen', command: 'xcodegen', args: ['generate'], cwd: project });
    steps.push({
      id: 'xcodebuild',
      command: 'xcodebuild',
      args: [
        '-quiet',
        '-project',
        path.join(project, 'iOSBrownfield.xcodeproj'),
        '-scheme',
        'iOSBrownfield',
        ...iosBuildArguments(derived, configuration),
        '-destination',
        iosDestination(ctx.env),
        'build',
      ],
      cwd: repo,
    });
  }
  return {
    plan: {
      kind: 'mobile',
      platform: 'ios',
      steps,
      ...(options.skipHost
        ? {}
        : {
            artifact: {
              path: iosAppPath(derived, configuration, path.join),
            },
          }),
    },
    problems,
  };
}

function androidPlan(options: MobileOptions, ctx: MobileContext): { plan: MobileHostPlan; problems: string[] } {
  const { repo, path } = ctx;
  const project = path.join(repo, 'examples', 'android-brownfield');
  const args = [
    path.join(project, 'make.ts'),
    // The rows of e2e builds too (the catalog's `e2e` entries), and no device: the caller installs.
    '--e2e',
    options.skipHost ? '--bundles-only' : '--no-run',
    ...(options.skipBundles ? ['--skip-bundles'] : []),
    ...(options.onlyBundles.length ? ['--only', options.onlyBundles.join(',')] : []),
    ...(options.abis ? ['--abis', options.abis] : []),
  ];
  return {
    plan: {
      kind: 'mobile',
      platform: 'android',
      steps: [{ id: 'make.ts', command: ctx.node, args, cwd: repo }],
      ...(options.skipHost
        ? {}
        : { artifact: { path: path.join(project, 'app', 'build', 'outputs', 'apk', 'release'), suffix: '.apk' } }),
    },
    problems: [],
  };
}

export function mobileHostPlan(
  platform: MobilePlatform,
  options: MobileOptions,
  ctx: MobileContext,
): { plan: MobileHostPlan; problems: string[] } {
  return platform === 'ios' ? iosPlan(options, ctx) : androidPlan(options, ctx);
}
